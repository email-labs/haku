//! Exercise message delivery against real SQLite files and a real directory.

mod support;

use std::collections::BTreeSet;

use haku_core::email_address::EmailAddress;
use haku_core::storage_quota::StorageLimits;
use haku_id::{InstanceId, MessageId, ThreadId};
use haku_storage::{
    DeliveryFingerprint, InstanceDatabases, MessageDelivery, MessageStorage, NewMessage,
};
use support::{make_every_change_counter_guard_lose, open_instance_database};

const NOW: i64 = 1_800_000_000;

type TestResult = Result<(), Box<dyn std::error::Error>>;

const INSTANCE: u128 = 1;

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address() -> EmailAddress {
    "mail@example.test".parse().expect("test address is valid")
}

fn message(id: u128, subject: &str, message_id: &str, references: &[&str]) -> MessageDelivery {
    MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(id),
            message_object: "a".repeat(64).parse().expect("test key is valid"),
            imap_metadata: haku_core::message::ImapMetadata::default(),
            size: 100,
            received_at: 1_700_000_000,
            subject: Some(subject.to_owned()),
            header_message_id: Some(message_id.to_owned()),
            references: references.iter().map(|&id| id.to_owned()).collect(),
            headers: Vec::new(),
            sent_date: None,
        },
        fingerprint: DeliveryFingerprint::of(message_id.as_bytes()),
    }
}

async fn seeded() -> Result<(tempfile::TempDir, InstanceDatabases), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    databases
        .provision_mail_account(
            instance(INSTANCE),
            None,
            &address(),
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    Ok((directory, databases))
}

#[tokio::test]
async fn delivered_message_enters_the_inbox_with_increasing_uids() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let first = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &message(1, "a", "<1@x>", &[]),
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    let second = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &message(2, "b", "<2@x>", &[]),
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    assert_eq!(first.uid.get(), 1);
    assert_eq!(second.uid.get(), 2);
    assert_eq!(first.id, MessageId::from_u128(1));
    assert_eq!(first.change, 1);
    assert_eq!(second.change, 2);
    Ok(())
}

#[tokio::test]
async fn exhausted_uid_range_rejects_delivery_without_writing() -> TestResult {
    use sqlx::Connection;

    let (directory, databases) = seeded().await?;
    let path = directory
        .path()
        .join(format!("{}.sqlite3", instance(INSTANCE)));
    let options = sqlx::sqlite::SqliteConnectOptions::new().filename(path);
    let mut connection = sqlx::SqliteConnection::connect_with(&options).await?;
    sqlx::query("UPDATE mailboxes SET uid_next = ? WHERE role = 'inbox'")
        .bind(i64::from(u32::MAX) + 1)
        .execute(&mut connection)
        .await?;
    let error = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &message(1, "a", "<1@x>", &[]),
            StorageLimits::default(),
        )
        .await
        .err()
        .ok_or("the UID range is exhausted")?;
    assert!(!error.is_conflict(), "{error}");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM messages")
        .fetch_one(&mut connection)
        .await?;
    assert_eq!(count, 0);
    Ok(())
}

#[tokio::test]
async fn unknown_mail_account_is_not_delivered() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let stranger: EmailAddress = "nobody@example.test".parse()?;
    assert!(
        !databases
            .mail_account_exists(instance(INSTANCE), &stranger)
            .await?
    );
    assert!(
        databases
            .mail_account_exists(instance(INSTANCE), &address())
            .await?
    );
    assert!(
        databases
            .deliver_message(
                instance(INSTANCE),
                &stranger,
                &message(1, "a", "<1@x>", &[]),
                StorageLimits::default()
            )
            .await?
            .is_none()
    );
    Ok(())
}

#[tokio::test]
async fn another_instance_does_not_see_the_mail_account() -> TestResult {
    let (_directory, databases) = seeded().await?;
    assert!(
        !databases
            .mail_account_exists(instance(2), &address())
            .await?
    );
    Ok(())
}

#[tokio::test]
async fn concurrent_deliveries_get_distinct_consecutive_uids_and_changes() -> TestResult {
    const DELIVERIES: u128 = 24;
    let (_directory, databases) = seeded().await?;
    let databases = std::sync::Arc::new(databases);
    let tasks: Vec<_> = (1..=DELIVERIES)
        .map(|id| {
            let databases = std::sync::Arc::clone(&databases);
            tokio::spawn(async move {
                databases
                    .deliver_message(
                        instance(INSTANCE),
                        &address(),
                        &message(id, &format!("s{id}"), &format!("<{id}@x>"), &[]),
                        StorageLimits::default(),
                    )
                    .await
            })
        })
        .collect();
    let mut uids = BTreeSet::new();
    let mut changes = BTreeSet::new();
    for task in tasks {
        let stored = task.await??.ok_or("mail account exists")?;
        uids.insert(stored.uid.get());
        changes.insert(stored.change);
    }
    let expected = 1..=u32::try_from(DELIVERIES)?;
    assert_eq!(uids, expected.clone().collect());
    assert_eq!(changes, expected.map(u64::from).collect());
    Ok(())
}

#[tokio::test]
async fn a_reply_joins_the_thread_of_the_message_it_references() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let deliver = |message: MessageDelivery| {
        let databases = &databases;
        async move {
            databases
                .deliver_message(
                    instance(INSTANCE),
                    &address(),
                    &message,
                    StorageLimits::default(),
                )
                .await
                .map(|stored| stored.map(|stored| stored.thread_id))
        }
    };
    let original = deliver(message(1, "Plan", "<1@x>", &[])).await?;
    assert_eq!(
        original,
        Some(ThreadId::for_first_message(MessageId::from_u128(1)))
    );
    let reply = deliver(message(2, "Re: plan", "<2@x>", &["<1@x>"])).await?;
    let late_reply = deliver(message(3, "RE: Plan", "<3@x>", &["<1@x>", "<2@x>"])).await?;
    let other_subject = deliver(message(4, "Something else", "<4@x>", &["<1@x>"])).await?;
    let unrelated = deliver(message(5, "Plan", "<5@x>", &[])).await?;
    assert_eq!(reply, original);
    assert_eq!(late_reply, original);
    assert_ne!(other_subject, original);
    assert_ne!(unrelated, original);
    Ok(())
}

#[tokio::test]
async fn message_object_is_stored_once_per_content() -> TestResult {
    let directory = tempfile::tempdir()?;
    let storage = MessageStorage::new(directory.path().to_owned());
    let first = storage
        .put(instance(INSTANCE), b"Subject: a\r\n\r\nx\r\n")
        .await?;
    let again = storage
        .put(instance(INSTANCE), b"Subject: a\r\n\r\nx\r\n")
        .await?;
    let other = storage
        .put(instance(INSTANCE), b"Subject: b\r\n\r\nx\r\n")
        .await?;
    assert_eq!(first, again);
    assert_ne!(first, other);
    assert_eq!(
        storage.get(instance(INSTANCE), &first).await?,
        b"Subject: a\r\n\r\nx\r\n"
    );
    assert!(storage.get(instance(2), &first).await.is_err());
    Ok(())
}

/// One day longer than any sender keeps retrying.
const AFTER_RETRY_WINDOW: i64 = 6 * 24 * 60 * 60;

fn attempt(id: u128, received_at: i64) -> MessageDelivery {
    let mut attempt = message(id, "Plan", "<retried@x>", &[]);
    attempt.message.received_at = received_at;
    attempt
}

#[tokio::test]
async fn retried_delivery_stores_one_copy_per_recipient() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let other: EmailAddress = "other@example.test".parse()?;
    let first = attempt(1, 1_700_000_000);
    let stored = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &first,
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    // Storing fails for the second recipient, so the sender retries both.
    assert!(
        databases
            .deliver_message(instance(INSTANCE), &other, &first, StorageLimits::default())
            .await?
            .is_none()
    );
    databases
        .provision_mail_account(
            instance(INSTANCE),
            None,
            &other,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let retry = attempt(2, 1_700_000_600);
    let again = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &retry,
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    let other_stored = databases
        .deliver_message(instance(INSTANCE), &other, &retry, StorageLimits::default())
        .await?
        .ok_or("mail account exists")?;
    assert_eq!(again, stored);
    assert_eq!(other_stored.uid.get(), 1);
    assert_eq!(other_stored.id, retry.message.id);
    let next = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &message(3, "b", "<3@x>", &[]),
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    assert_eq!(next.uid.get(), 2);
    assert_eq!(next.change, 2);
    Ok(())
}

#[tokio::test]
async fn same_message_after_the_retry_window_is_a_new_copy() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let first = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &attempt(1, 1_700_000_000),
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    let later = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &attempt(2, 1_700_000_000 + AFTER_RETRY_WINDOW),
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    assert_eq!(first.uid.get(), 1);
    assert_eq!(later.uid.get(), 2);
    Ok(())
}

async fn remove_address(
    databases: &InstanceDatabases,
    instance: InstanceId,
    address: &EmailAddress,
) -> Result<bool, Box<dyn std::error::Error>> {
    let id = databases
        .mail_account_credential(instance, address)
        .await?
        .ok_or("mail account exists")?
        .id;
    Ok(databases.remove_mail_account(instance, id).await?)
}

#[tokio::test]
async fn removing_one_mail_account_keeps_the_other_delivery_and_shared_object() -> TestResult {
    let (directory, databases) = seeded().await?;
    let instance_id = instance(INSTANCE);
    let removed = address();
    let remaining: EmailAddress = "remaining@example.test".parse()?;
    databases
        .provision_mail_account(
            instance_id,
            None,
            &remaining,
            "other hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let storage = MessageStorage::new(directory.path().join("messages"));
    let bytes = b"Subject: Shared message\r\n\r\nShared body\r\n";
    let key = storage.put(instance_id, bytes).await?;
    for (id, recipient) in [(1, &removed), (2, &remaining)] {
        let mut delivery = message(id, "Shared message", "<shared@example.test>", &[]);
        delivery.message.message_object = key.clone();
        assert!(
            databases
                .deliver_message(instance_id, recipient, &delivery, StorageLimits::default())
                .await?
                .is_some()
        );
    }

    let removed_id = databases
        .mail_account_credential(instance_id, &removed)
        .await?
        .ok_or("removed account exists before deletion")?
        .id;
    assert!(
        databases
            .remove_mail_account(instance_id, removed_id)
            .await?
    );
    assert!(
        !databases
            .remove_mail_account(instance_id, removed_id)
            .await?
    );
    assert!(
        databases
            .mail_account_credential(instance_id, &removed)
            .await?
            .is_none()
    );
    let credential = databases
        .mail_account_credential(instance_id, &remaining)
        .await?
        .ok_or("remaining account exists")?;
    let inbox = databases
        .mailbox_contents(instance_id, &credential.id, "INBOX")
        .await?
        .ok_or("remaining INBOX exists")?;
    assert_eq!(inbox.messages.len(), 1);
    assert!(
        databases
            .mailbox_contents(instance_id, &removed_id, "INBOX")
            .await?
            .is_none()
    );
    assert_eq!(
        databases
            .mailbox_message(instance_id, &credential.id, inbox.id, inbox.messages[0].uid)
            .await?,
        Some(key.clone())
    );
    assert_eq!(storage.get(instance_id, &key).await?, bytes);
    Ok(())
}

#[tokio::test]
async fn delivery_that_keeps_losing_to_other_writes_reports_a_conflict() -> TestResult {
    let (directory, databases) = seeded().await?;
    make_every_change_counter_guard_lose(directory.path(), instance(INSTANCE)).await?;

    let error = databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &message(1, "a", "<1@x>", &[]),
            StorageLimits::default(),
        )
        .await
        .err()
        .ok_or("delivery cannot win the change counter")?;

    assert!(error.is_conflict(), "{error}");
    let mut connection = open_instance_database(directory.path(), instance(INSTANCE)).await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM messages")
        .fetch_one(&mut connection)
        .await?;
    assert_eq!(count, 0);
    Ok(())
}

#[tokio::test]
async fn delivery_charges_each_mail_account_and_refuses_a_new_message_over_its_limit() -> TestResult
{
    let (_directory, databases) = seeded().await?;
    let instance = instance(INSTANCE);
    let first = address();
    let second = "other@example.test".parse()?;
    databases
        .provision_mail_account(
            instance,
            None,
            &second,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let message = message(1, "a", "<1@x>", &[]);
    databases
        .deliver_message(
            instance,
            &first,
            &message,
            StorageLimits {
                mail_account: Some(100),
                instance: None,
            },
        )
        .await?;
    assert_eq!(
        databases
            .mail_account_storage_usage(instance, &first)
            .await?,
        Some(100)
    );
    assert_eq!(
        databases
            .mail_account_storage_usage(instance, &second)
            .await?,
        Some(0)
    );
    let refused = MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(2),
            ..message.message.clone()
        },
        fingerprint: DeliveryFingerprint::of(b"another delivery"),
    };
    let error = databases
        .deliver_message(
            instance,
            &first,
            &refused,
            StorageLimits {
                mail_account: Some(100),
                instance: None,
            },
        )
        .await
        .expect_err("the account has no remaining quota");
    assert_eq!(
        error.storage_quota_scope(),
        Some(haku_core::storage_quota::StorageQuotaScope::MailAccount)
    );
    databases
        .deliver_message(
            instance,
            &second,
            &refused,
            StorageLimits {
                mail_account: Some(100),
                instance: None,
            },
        )
        .await?;
    assert_eq!(
        databases
            .mail_account_storage_usage(instance, &second)
            .await?,
        Some(100)
    );
    assert_eq!(databases.instance_storage_usage(instance, NOW).await?, 100);
    assert!(remove_address(&databases, instance, &first).await?);
    assert_eq!(databases.instance_storage_usage(instance, NOW).await?, 100);
    assert!(remove_address(&databases, instance, &second).await?);
    assert_eq!(databases.instance_storage_usage(instance, NOW).await?, 0);
    Ok(())
}

#[tokio::test]
async fn concurrent_deliveries_race_for_the_last_storage_bytes() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let instance = instance(INSTANCE);
    let account = address();
    let first = message(1, "first", "<1@x>", &[]);
    let second = message(2, "second", "<2@x>", &[]);
    let (a, b) = tokio::join!(
        databases.deliver_message(
            instance,
            &account,
            &first,
            StorageLimits {
                mail_account: Some(100),
                instance: None
            }
        ),
        databases.deliver_message(
            instance,
            &account,
            &second,
            StorageLimits {
                mail_account: Some(100),
                instance: None
            }
        ),
    );
    let (winner, loser, winning_message) = if a.is_ok() {
        (a, b, &first)
    } else {
        (b, a, &second)
    };
    let stored = winner?.ok_or("the mail account exists")?;
    assert_eq!(
        loser
            .expect_err("only one message fits")
            .storage_quota_scope(),
        Some(haku_core::storage_quota::StorageQuotaScope::MailAccount),
    );
    let retry = databases
        .deliver_message(
            instance,
            &account,
            winning_message,
            StorageLimits {
                mail_account: Some(100),
                instance: None,
            },
        )
        .await?;
    assert_eq!(retry, Some(stored));
    assert_eq!(
        databases
            .mail_account_storage_usage(instance, &account)
            .await?,
        Some(100)
    );
    Ok(())
}

#[tokio::test]
async fn concurrent_mail_accounts_share_one_instance_storage_limit() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let instance = instance(INSTANCE);
    let alice = address();
    let bob = "bob@example.test".parse()?;
    databases
        .provision_mail_account(
            instance,
            None,
            &bob,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let first = message(1, "first", "<1@x>", &[]);
    let second = {
        let mut second = message(2, "second", "<2@x>", &[]);
        second.message.message_object = "b".repeat(64).parse()?;
        second
    };

    let (a, b) = tokio::join!(
        databases.deliver_message(
            instance,
            &alice,
            &first,
            StorageLimits {
                mail_account: Some(100),
                instance: Some(100)
            }
        ),
        databases.deliver_message(
            instance,
            &bob,
            &second,
            StorageLimits {
                mail_account: Some(100),
                instance: Some(100)
            }
        ),
    );
    let (winner, loser, winning_account, losing_account, winning_message) = if a.is_ok() {
        (a, b, &alice, &bob, &first)
    } else {
        (b, a, &bob, &alice, &second)
    };
    let stored = winner?.ok_or("the mail account exists")?;
    assert_eq!(
        loser
            .expect_err("only one object fits")
            .storage_quota_scope(),
        Some(haku_core::storage_quota::StorageQuotaScope::Instance),
    );
    assert_eq!(
        databases
            .deliver_message(
                instance,
                winning_account,
                winning_message,
                StorageLimits {
                    mail_account: Some(0),
                    instance: Some(0)
                }
            )
            .await?,
        Some(stored)
    );

    let shared = MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(3),
            ..winning_message.message.clone()
        },
        fingerprint: winning_message.fingerprint.clone(),
    };
    assert!(
        databases
            .deliver_message(
                instance,
                losing_account,
                &shared,
                StorageLimits {
                    mail_account: Some(100),
                    instance: Some(100)
                }
            )
            .await?
            .is_some()
    );
    assert_eq!(databases.instance_storage_usage(instance, NOW).await?, 100);
    assert_eq!(
        databases
            .mail_account_storage_usage(instance, losing_account)
            .await?,
        Some(100)
    );
    Ok(())
}

#[tokio::test]
async fn a_delivery_that_does_not_fit_is_found_before_its_message_object_is_written() -> TestResult
{
    use haku_core::storage_quota::StorageQuotaScope;

    let (_directory, databases) = seeded().await?;
    let instance = instance(INSTANCE);
    let message = message(1, "a", "<1@x>", &[]);
    for (limits, scope) in [
        (
            StorageLimits {
                mail_account: Some(99),
                instance: None,
            },
            Some(StorageQuotaScope::MailAccount),
        ),
        (
            StorageLimits {
                mail_account: None,
                instance: Some(99),
            },
            Some(StorageQuotaScope::Instance),
        ),
        (
            StorageLimits {
                mail_account: Some(100),
                instance: Some(100),
            },
            None,
        ),
        (StorageLimits::default(), None),
    ] {
        assert_eq!(
            databases
                .check_delivery_storage(instance, &address(), &message, limits)
                .await?,
            scope,
            "{limits:?}"
        );
    }
    assert_eq!(
        databases
            .mail_account_storage_usage(instance, &address())
            .await?,
        Some(0),
        "the check charges nothing"
    );
    Ok(())
}

#[tokio::test]
async fn a_retry_of_a_stored_delivery_passes_the_check_even_when_it_filled_the_mail_account()
-> TestResult {
    let (_directory, databases) = seeded().await?;
    let instance = instance(INSTANCE);
    let message = message(1, "a", "<1@x>", &[]);
    let limits = StorageLimits {
        mail_account: Some(100),
        instance: Some(100),
    };
    databases
        .deliver_message(instance, &address(), &message, limits)
        .await?;

    let retry = MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(2),
            ..message.message.clone()
        },
        fingerprint: message.fingerprint.clone(),
    };
    assert_eq!(
        databases
            .check_delivery_storage(instance, &address(), &retry, limits)
            .await?,
        None,
        "the sender's retry is recognised by its fingerprint, as the guarded write recognises it"
    );
    let different = MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(3),
            ..message.message
        },
        fingerprint: DeliveryFingerprint::of(b"another delivery"),
    };
    assert!(
        databases
            .check_delivery_storage(instance, &address(), &different, limits)
            .await?
            .is_some()
    );
    Ok(())
}

#[tokio::test]
async fn a_delivery_to_an_unknown_mail_account_passes_the_check_for_the_write_to_report()
-> TestResult {
    let (_directory, databases) = seeded().await?;
    let unknown = "nobody@example.test".parse()?;

    let scope = databases
        .check_delivery_storage(
            instance(INSTANCE),
            &unknown,
            &message(1, "a", "<1@x>", &[]),
            StorageLimits {
                mail_account: Some(0),
                instance: Some(0),
            },
        )
        .await?;

    assert_eq!(scope, None);
    Ok(())
}
