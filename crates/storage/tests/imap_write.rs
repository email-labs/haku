//! Exercise IMAP write and search operations against real SQLite files.

mod support;

use haku_core::storage_quota::StorageLimits;
use haku_core::{
    email_address::EmailAddress,
    imap::{
        AppendOutcome, ExpungeOutcome, FlagUpdateMode, MailboxMutationOutcome, MailboxSearch,
        StoreFlagsOutcome, StoredMessageFlags, SubscribedMailbox, TransferOutcome,
    },
    message::Uid,
};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId, ThreadId};
use haku_storage::{
    AppendMessage, DataType, DeliveryFingerprint, FlagUpdate, InstanceDatabases, MessageDelivery,
    MessageTransfer, NewMessage,
};
use support::make_every_change_counter_guard_lose;

const NOW: i64 = 1_800_000_000;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address() -> EmailAddress {
    "mail@example.test".parse().expect("test address is valid")
}

fn uid(value: u32) -> Uid {
    Uid::new(value).expect("valid UID")
}

fn message(id: u128, subject: &str, received_at: i64) -> MessageDelivery {
    MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(id),
            message_object: format!("{id:064x}").parse().expect("test key is valid"),
            imap_metadata: haku_core::message::ImapMetadata::default(),
            size: u64::try_from(id).expect("small id") * 100,
            received_at,
            subject: Some(subject.to_owned()),
            header_message_id: Some(format!("{id}@example.test")),
            references: Vec::new(),
            headers: vec![
                ("from".into(), format!("Sender{id} <s{id}@outside.test>")),
                ("to".into(), "mail@example.test".into()),
                ("subject".into(), subject.to_owned()),
                ("x-tag".into(), format!("tag-{id}")),
            ],
            sent_date: Some(format!("2026-12-0{id}")),
        },
        fingerprint: DeliveryFingerprint::of(&id.to_be_bytes()),
    }
}

async fn setup()
-> Result<(tempfile::TempDir, InstanceDatabases, MailAccountId), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    databases
        .provision_mail_account(
            instance(1),
            None,
            &address(),
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let account = databases
        .mail_account_credential(instance(1), &address())
        .await?
        .ok_or("mail account exists")?
        .id;
    Ok((directory, databases, account))
}

#[tokio::test]
async fn create_and_rename_mailboxes_update_change_log() -> TestResult {
    let (_dir, db, account) = setup().await?;

    assert_eq!(
        db.create_mailbox(instance(1), &account, "INBOX").await?,
        MailboxMutationOutcome::CannotCreateInbox
    );
    assert_eq!(
        db.create_mailbox(instance(1), &account, "").await?,
        MailboxMutationOutcome::InvalidName
    );
    assert_eq!(
        db.create_mailbox(instance(1), &account, "Work/Projects/2026/")
            .await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        db.mailbox_names(instance(1), &account).await?,
        ["INBOX", "Work", "Work/Projects", "Work/Projects/2026"]
    );
    assert_eq!(
        db.create_mailbox(instance(1), &account, "Work/Projects")
            .await?,
        MailboxMutationOutcome::AlreadyExists
    );

    assert_eq!(
        db.rename_mailbox(instance(1), &account, "Work", "Work/Sub")
            .await?,
        MailboxMutationOutcome::InvalidName
    );
    assert_eq!(
        db.rename_mailbox(instance(1), &account, "Work", "INBOX")
            .await?,
        MailboxMutationOutcome::CannotRenameToInbox
    );
    assert_eq!(
        db.rename_mailbox(instance(1), &account, "Work", "Archive/Work")
            .await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        db.mailbox_names(instance(1), &account).await?,
        [
            "INBOX",
            "Archive",
            "Archive/Work",
            "Archive/Work/Projects",
            "Archive/Work/Projects/2026",
        ]
    );

    let changes = db
        .changes(instance(1), &account, DataType::Mailbox, 0)
        .await?;
    assert!(changes.change_counter > 0);
    assert_ne!(changes.entries, []);
    Ok(())
}

#[tokio::test]
async fn delete_recreate_and_subscriptions_preserve_imap_rules() -> TestResult {
    let (_dir, db, account) = setup().await?;
    assert_eq!(
        db.create_mailbox(instance(1), &account, "Work/Projects")
            .await?,
        MailboxMutationOutcome::Ok
    );

    // Deleting a parent is refused while it has children, and subscriptions outlive deletion.
    assert_eq!(
        db.set_subscription(instance(1), &account, "Work", true)
            .await?,
        (MailboxMutationOutcome::Ok, true)
    );
    assert_eq!(
        db.set_subscription(instance(1), &account, "Work", true)
            .await?,
        (MailboxMutationOutcome::Ok, false)
    );
    assert_eq!(
        db.delete_mailbox(instance(1), &account, "INBOX").await?,
        MailboxMutationOutcome::CannotDeleteInbox
    );
    assert_eq!(
        db.delete_mailbox(instance(1), &account, "Work").await?,
        MailboxMutationOutcome::HasChildren
    );
    assert_eq!(
        db.mailbox_names(instance(1), &account).await?,
        ["INBOX", "Work", "Work/Projects"]
    );
    assert_eq!(
        db.delete_mailbox(instance(1), &account, "Work/Projects")
            .await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        db.delete_mailbox(instance(1), &account, "Work").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(db.mailbox_names(instance(1), &account).await?, ["INBOX"]);
    assert_eq!(
        db.subscribed_mailboxes(instance(1), &account).await?,
        [
            SubscribedMailbox {
                name: "INBOX".into(),
                selectable: true,
            },
            SubscribedMailbox {
                name: "Work".into(),
                selectable: false,
            },
        ]
    );

    // Recreating a deleted mailbox gets a strictly higher UIDVALIDITY.
    let before_recreate = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    assert_eq!(
        db.create_mailbox(instance(1), &account, "Work").await?,
        MailboxMutationOutcome::Ok
    );
    let recreated = db
        .mailbox_contents(instance(1), &account, "Work")
        .await?
        .ok_or("Work exists")?;
    assert!(recreated.uid_validity > before_recreate.uid_validity);
    Ok(())
}

#[tokio::test]
async fn rename_inbox_moves_messages_and_leaves_inbox_empty() -> TestResult {
    let (_dir, db, account) = setup().await?;
    db.deliver_message(
        instance(1),
        &address(),
        &message(1, "One", 100),
        StorageLimits::default(),
    )
    .await?;
    db.deliver_message(
        instance(1),
        &address(),
        &message(2, "Two", 200),
        StorageLimits::default(),
    )
    .await?;
    db.create_mailbox(instance(1), &account, "INBOX/Keep")
        .await?;

    assert_eq!(
        db.rename_mailbox(instance(1), &account, "inbox", "OldInbox")
            .await?,
        MailboxMutationOutcome::Ok
    );
    let inbox = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX stays")?;
    assert_eq!(inbox.messages, []);
    let old = db
        .mailbox_contents(instance(1), &account, "OldInbox")
        .await?
        .ok_or("OldInbox exists")?;
    assert_eq!(old.messages.len(), 2);
    assert_eq!(old.messages[0].uid, uid(1));
    assert_eq!(old.messages[1].uid, uid(2));
    assert!(
        db.mailbox_names(instance(1), &account)
            .await?
            .contains(&"INBOX/Keep".to_owned())
    );
    Ok(())
}

#[tokio::test]
async fn store_flags_and_copy_isolate_deleted_per_mailbox() -> TestResult {
    let (_dir, db, account) = setup().await?;
    let m1 = deliver(&db, &message(1, "Alpha", 100)).await?;
    let m2 = deliver(&db, &message(2, "Beta", 200)).await?;
    db.create_mailbox(instance(1), &account, "Archive").await?;
    let inbox = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;

    let (stored, changed) = db
        .store_flags(
            instance(1),
            &account,
            inbox.id,
            &[m1.uid],
            FlagUpdate {
                mode: FlagUpdateMode::Add,
                deleted: false,
                keywords: &["$seen".into(), "$Forwarded".into()],
            },
        )
        .await?;
    assert!(changed);
    assert_eq!(
        stored,
        StoreFlagsOutcome {
            found: true,
            change_counter: 4,
            messages: vec![StoredMessageFlags {
                uid: m1.uid,
                deleted: false,
                keywords: vec!["$Forwarded".into(), "$seen".into()],
            }],
        }
    );

    let copied = db
        .copy_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox.id,
                destination_name: "Archive",
                uids: &[m1.uid, m2.uid],
                fallback_message_ids: &[],
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;
    assert!(matches!(
        copied,
        TransferOutcome::Completed {
            ref source_uids,
            ref destination_uids,
            ..
        } if source_uids == &[m1.uid, m2.uid] && destination_uids == &[uid(1), uid(2)]
    ));

    db.store_flags(
        instance(1),
        &account,
        inbox.id,
        &[m1.uid],
        FlagUpdate {
            mode: FlagUpdateMode::Add,
            deleted: true,
            keywords: &[],
        },
    )
    .await?;
    let expunged = db
        .expunge_mailbox(instance(1), &account, inbox.id, None)
        .await?;
    assert_eq!(
        expunged,
        ExpungeOutcome {
            found: true,
            change_counter: 7,
            expunged_uids: vec![m1.uid],
        }
    );

    let archive = db
        .mailbox_contents(instance(1), &account, "Archive")
        .await?
        .ok_or("Archive exists")?;
    assert_eq!(archive.messages.len(), 2);
    assert_eq!(
        db.mail_account_storage_usage(instance(1), &address())
            .await?,
        Some(300)
    );
    assert!(!archive.messages[0].deleted);
    assert_eq!(archive.messages[0].keywords, ["$Forwarded", "$seen"]);
    Ok(())
}

#[tokio::test]
async fn move_and_delete_cleanup_orphaned_messages() -> TestResult {
    let (_dir, db, account) = setup().await?;
    let m1 = db
        .deliver_message(
            instance(1),
            &address(),
            &message(1, "Alpha", 100),
            StorageLimits::default(),
        )
        .await?
        .ok_or("delivered")?;
    let m2 = db
        .deliver_message(
            instance(1),
            &address(),
            &message(2, "Beta", 200),
            StorageLimits::default(),
        )
        .await?
        .ok_or("delivered")?;
    db.create_mailbox(instance(1), &account, "Archive").await?;
    db.create_mailbox(instance(1), &account, "Trash").await?;
    let inbox = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;

    let refused = db
        .deliver_message(
            instance(1),
            &address(),
            &message(3, "Gamma", 300),
            StorageLimits {
                mail_account: Some(200),
                instance: None,
            },
        )
        .await
        .expect_err("the account is already over the lowered limit");
    assert_eq!(
        refused.storage_quota_scope(),
        Some(haku_core::storage_quota::StorageQuotaScope::MailAccount)
    );

    let moved = db
        .move_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox.id,
                destination_name: "Trash",
                uids: &[m2.uid],
                fallback_message_ids: &[MessageId::from_u128(99)],
            },
        )
        .await?;
    assert!(matches!(
        moved,
        TransferOutcome::Completed {
            ref source_uids,
            ref destination_uids,
            ..
        } if source_uids == &[m2.uid] && destination_uids == &[uid(1)]
    ));
    let inbox_after = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    assert_eq!(inbox_after.messages.len(), 1);
    assert_eq!(inbox_after.messages[0].uid, m1.uid);
    assert_eq!(
        db.mail_account_storage_usage(instance(1), &address())
            .await?,
        Some(300)
    );

    db.delete_mailbox(instance(1), &account, "Archive").await?;
    db.store_flags(
        instance(1),
        &account,
        inbox.id,
        &[m1.uid],
        FlagUpdate {
            mode: FlagUpdateMode::Replace,
            deleted: true,
            keywords: &[],
        },
    )
    .await?;
    db.expunge_mailbox(instance(1), &account, inbox.id, Some(&[m1.uid]))
        .await?;
    let emails = db.emails(instance(1), &account, &[m1.id, m2.id]).await?;
    assert_eq!(emails.emails.len(), 1);
    assert_eq!(emails.emails[0].id, m2.id);
    assert_eq!(
        db.mail_account_storage_usage(instance(1), &address())
            .await?,
        Some(200)
    );
    assert_eq!(db.instance_storage_usage(instance(1), NOW).await?, 200);
    Ok(())
}

fn append_sample(id: u128) -> AppendMessage {
    AppendMessage {
        message: NewMessage {
            imap_metadata: haku_core::message::ImapMetadata::default(),
            id: MessageId::from_u128(id),
            message_object: format!("{id:064x}").parse().expect("test key is valid"),
            size: 512,
            received_at: 1_796_500_000,
            subject: Some("Re: Quarterly Plan".into()),
            header_message_id: Some(format!("{id}@example.test")),
            references: vec!["1@example.test".into()],
            headers: vec![
                ("from".into(), "Bob <bob@outside.test>".into()),
                ("to".into(), "mail@example.test".into()),
                ("subject".into(), "Re: Quarterly Plan".into()),
                ("x-empty".into(), String::new()),
            ],
            sent_date: Some("2026-12-06".into()),
        },
        deleted: false,
        keywords: vec!["$seen".into(), "Important".into()],
    }
}

#[tokio::test]
async fn append_threads_with_existing_conversation() -> TestResult {
    let (_dir, db, account) = setup().await?;
    let first = db
        .deliver_message(
            instance(1),
            &address(),
            &message(1, "Quarterly Plan", 1_796_400_000),
            StorageLimits::default(),
        )
        .await?
        .ok_or("delivered")?;
    let appended_sample = append_sample(20);
    let appended = db
        .append_message(
            instance(1),
            &account,
            "INBOX",
            &appended_sample,
            StorageLimits::default(),
            NOW,
        )
        .await?;
    assert!(matches!(appended, AppendOutcome::Appended { uid: u, .. } if u == uid(2)));
    let thread = db
        .threads(
            instance(1),
            &account,
            &[ThreadId::for_first_message(first.id)],
        )
        .await?;
    assert_eq!(thread.threads[0].1, [first.id, appended_sample.message.id]);
    Ok(())
}

#[tokio::test]
async fn plain_sql_search_covers_metadata_and_headers() -> TestResult {
    let (_dir, db, account) = setup().await?;
    db.deliver_message(
        instance(1),
        &address(),
        &message(1, "Quarterly Plan", 1_796_400_000),
        StorageLimits::default(),
    )
    .await?;
    db.append_message(
        instance(1),
        &account,
        "INBOX",
        &append_sample(20),
        StorageLimits::default(),
        NOW,
    )
    .await?;
    let inbox = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX")?;

    let search = |criteria: MailboxSearch| {
        let db = &db;
        let account = &account;
        let inbox_id = inbox.id;
        async move {
            db.search_mailbox(instance(1), account, inbox_id, &criteria)
                .await
        }
    };

    assert_eq!(search(MailboxSearch::All).await?.uids, [uid(1), uid(2)]);
    assert_eq!(
        search(MailboxSearch::Keyword {
            keyword: "$seen".into(),
            present: true,
        })
        .await?
        .uids,
        [uid(2)]
    );
    assert_eq!(
        search(MailboxSearch::Keyword {
            keyword: "important".into(),
            present: true,
        })
        .await?
        .uids,
        [uid(2)]
    );
    assert_eq!(
        search(MailboxSearch::Header {
            name: "From".into(),
            value: "bob".into(),
        })
        .await?
        .uids,
        [uid(2)]
    );
    assert_eq!(
        search(MailboxSearch::Header {
            name: "X-Empty".into(),
            value: String::new(),
        })
        .await?
        .uids,
        [uid(2)]
    );
    assert_eq!(
        search(MailboxSearch::SentOn("2026-12-06".into()))
            .await?
            .uids,
        [uid(2)]
    );
    assert_eq!(
        search(MailboxSearch::Not(Box::new(MailboxSearch::SentBefore(
            "2026-12-05".into()
        ))))
        .await?
        .uids,
        [uid(2)]
    );
    assert_eq!(
        search(MailboxSearch::And(vec![
            MailboxSearch::Larger(200),
            MailboxSearch::UidRanges(vec![(1, 2)]),
        ]))
        .await?
        .uids,
        [uid(2)]
    );
    Ok(())
}

#[tokio::test]
async fn another_mail_account_cannot_mutate_or_search_mailbox() -> TestResult {
    let (_dir, db, owner) = setup().await?;
    db.deliver_message(
        instance(1),
        &address(),
        &message(1, "Secret", 100),
        StorageLimits::default(),
    )
    .await?;
    let other: EmailAddress = "other@example.test".parse()?;
    db.provision_mail_account(
        instance(1),
        None,
        &other,
        "hash",
        haku_storage::ExistingPassword::Keep,
    )
    .await?;
    let intruder = db
        .mail_account_credential(instance(1), &other)
        .await?
        .ok_or("other exists")?
        .id;
    let owner_inbox = db
        .mailbox_contents(instance(1), &owner, "INBOX")
        .await?
        .ok_or("INBOX")?;

    assert!(
        !db.store_flags(
            instance(1),
            &intruder,
            owner_inbox.id,
            &[uid(1)],
            FlagUpdate {
                mode: FlagUpdateMode::Add,
                deleted: false,
                keywords: &["$seen".into()],
            },
        )
        .await?
        .0
        .found
    );
    assert!(
        !db.search_mailbox(instance(1), &intruder, owner_inbox.id, &MailboxSearch::All)
            .await?
            .found
    );
    assert_eq!(
        db.copy_messages(
            instance(1),
            &intruder,
            MessageTransfer {
                source_mailbox_id: owner_inbox.id,
                destination_name: "INBOX",
                uids: &[uid(1)],
                fallback_message_ids: &[],
            },
            StorageLimits::default(),
            NOW,
        )
        .await?,
        TransferOutcome::SourceNotFound
    );
    Ok(())
}

#[tokio::test]
async fn mailbox_write_that_keeps_losing_to_other_writes_reports_a_conflict() -> TestResult {
    let (directory, db, mail_account_id) = setup().await?;
    make_every_change_counter_guard_lose(directory.path(), instance(1)).await?;

    let error = db
        .create_mailbox(instance(1), &mail_account_id, "Work")
        .await
        .err()
        .ok_or("the write cannot win the change counter")?;

    assert!(error.is_conflict(), "{error}");
    assert_eq!(
        db.mailbox_names(instance(1), &mail_account_id).await?,
        ["INBOX"]
    );
    Ok(())
}

#[tokio::test]
async fn append_refusals_leave_usage_and_next_uid_available() -> TestResult {
    use haku_core::storage_quota::StorageQuotaScope;

    let (_dir, db, account) = setup().await?;
    let instance = instance(1);
    let sample = append_sample(20);
    for (limits, scope) in [
        (
            StorageLimits {
                mail_account: Some(511),
                instance: None,
            },
            StorageQuotaScope::MailAccount,
        ),
        (
            StorageLimits {
                mail_account: None,
                instance: Some(511),
            },
            StorageQuotaScope::Instance,
        ),
    ] {
        let outcome = db
            .append_message(instance, &account, "INBOX", &sample, limits, NOW)
            .await?;
        assert_eq!(outcome, AppendOutcome::OverStorageQuota(scope));
    }
    assert_eq!(db.instance_storage_usage(instance, NOW).await?, 0);
    assert_eq!(
        db.mail_account_storage_usage(instance, &address()).await?,
        Some(0)
    );

    let outcome = db
        .append_message(
            instance,
            &account,
            "INBOX",
            &sample,
            StorageLimits {
                mail_account: Some(512),
                instance: Some(512),
            },
            NOW,
        )
        .await?;
    assert!(matches!(outcome, AppendOutcome::Appended { uid: u, .. } if u == uid(1)));
    assert_eq!(db.instance_storage_usage(instance, NOW).await?, 512);
    assert_eq!(
        db.mail_account_storage_usage(instance, &address()).await?,
        Some(512)
    );
    Ok(())
}

/// Delivers to the test Mail Account's INBOX, with no Storage Quota.
async fn deliver(
    db: &InstanceDatabases,
    message: &MessageDelivery,
) -> Result<haku_storage::StoredMessage, Box<dyn std::error::Error>> {
    Ok(db
        .deliver_message(instance(1), &address(), message, StorageLimits::default())
        .await?
        .ok_or("delivered")?)
}

/// Two delivered Messages, 100 and 200 octets, in the INBOX of a Mail Account that holds 300.
async fn inbox_holding_300_octets() -> Result<
    (
        tempfile::TempDir,
        InstanceDatabases,
        MailAccountId,
        MailboxId,
        Vec<Uid>,
    ),
    Box<dyn std::error::Error>,
> {
    let (directory, db, account) = setup().await?;
    let mut uids = Vec::new();
    for (id, subject, received_at) in [(1, "Alpha", 100), (2, "Beta", 200)] {
        let stored = db
            .deliver_message(
                instance(1),
                &address(),
                &message(id, subject, received_at),
                StorageLimits::default(),
            )
            .await?
            .ok_or("delivered")?;
        uids.push(stored.uid);
    }
    let inbox = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    Ok((directory, db, account, inbox.id, uids))
}

fn spare_message_id() -> Vec<MessageId> {
    vec![MessageId::from_u128(99)]
}

#[tokio::test]
async fn a_copy_that_adds_a_message_over_a_storage_quota_is_refused_and_changes_nothing()
-> TestResult {
    use haku_core::storage_quota::StorageQuotaScope;

    let (_dir, db, account, inbox, uids) = inbox_holding_300_octets().await?;
    for (limits, scope) in [
        (
            StorageLimits {
                mail_account: Some(399),
                instance: None,
            },
            StorageQuotaScope::MailAccount,
        ),
        (
            StorageLimits {
                mail_account: None,
                instance: Some(299),
            },
            StorageQuotaScope::Instance,
        ),
    ] {
        // Copying into the same mailbox duplicates the 100-octet Message.
        let outcome = db
            .copy_messages(
                instance(1),
                &account,
                MessageTransfer {
                    source_mailbox_id: inbox,
                    destination_name: "INBOX",
                    uids: &uids[..1],
                    fallback_message_ids: &spare_message_id(),
                },
                limits,
                NOW,
            )
            .await?;
        assert_eq!(outcome, TransferOutcome::OverStorageQuota(scope));
    }
    let contents = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    assert_eq!(contents.messages.len(), 2);
    assert_eq!(
        db.mail_account_storage_usage(instance(1), &address())
            .await?,
        Some(300)
    );

    let fits = db
        .copy_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox,
                destination_name: "INBOX",
                uids: &uids[..1],
                fallback_message_ids: &spare_message_id(),
            },
            StorageLimits {
                mail_account: Some(400),
                instance: Some(300),
            },
            NOW,
        )
        .await?;
    assert!(
        matches!(
            fits,
            TransferOutcome::Completed { ref destination_uids, .. } if destination_uids == &[uid(3)]
        ),
        "a refused copy leaves the next UID available: {fits:?}"
    );
    assert_eq!(
        db.mail_account_storage_usage(instance(1), &address())
            .await?,
        Some(400)
    );
    assert_eq!(db.instance_storage_usage(instance(1), NOW).await?, 300);
    Ok(())
}

#[tokio::test]
async fn a_copy_into_another_mailbox_shares_the_message_so_a_full_mail_account_allows_it()
-> TestResult {
    let (_dir, db, account, inbox, uids) = inbox_holding_300_octets().await?;
    db.create_mailbox(instance(1), &account, "Archive").await?;

    let outcome = db
        .copy_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox,
                destination_name: "Archive",
                uids: &uids,
                fallback_message_ids: &[],
            },
            StorageLimits {
                mail_account: Some(300),
                instance: Some(300),
            },
            NOW,
        )
        .await?;

    assert!(matches!(
        outcome,
        TransferOutcome::Completed { source_uids, .. } if !source_uids.is_empty()
    ));
    assert_eq!(
        db.mail_account_storage_usage(instance(1), &address())
            .await?,
        Some(300)
    );
    Ok(())
}

#[tokio::test]
async fn a_copy_into_a_mailbox_that_already_holds_the_message_is_refused_when_full() -> TestResult {
    use haku_core::storage_quota::StorageQuotaScope;

    let (_dir, db, account, inbox, uids) = inbox_holding_300_octets().await?;
    db.create_mailbox(instance(1), &account, "Archive").await?;
    let unlimited = StorageLimits::default();
    db.copy_messages(
        instance(1),
        &account,
        MessageTransfer {
            source_mailbox_id: inbox,
            destination_name: "Archive",
            uids: &uids[..1],
            fallback_message_ids: &[],
        },
        unlimited,
        NOW,
    )
    .await?;

    let outcome = db
        .copy_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox,
                destination_name: "Archive",
                uids: &uids[..1],
                fallback_message_ids: &spare_message_id(),
            },
            StorageLimits {
                mail_account: Some(300),
                instance: None,
            },
            NOW,
        )
        .await?;

    assert_eq!(
        outcome,
        TransferOutcome::OverStorageQuota(StorageQuotaScope::MailAccount)
    );
    Ok(())
}

#[tokio::test]
async fn a_move_is_never_refused_for_storage() -> TestResult {
    let (_dir, db, account, inbox, uids) = inbox_holding_300_octets().await?;
    db.create_mailbox(instance(1), &account, "Archive").await?;

    let outcome = db
        .move_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox,
                destination_name: "Archive",
                uids: &uids,
                fallback_message_ids: &[],
            },
        )
        .await?;

    assert!(matches!(
        outcome,
        TransferOutcome::Completed { source_uids, .. } if !source_uids.is_empty()
    ));
    Ok(())
}

/// Reads one text column per row, so a test can compare what two Messages store.
async fn stored_values(
    connection: &mut sqlx::SqliteConnection,
    sql: &'static str,
    id: MessageId,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(sql)
        .bind(id.to_string())
        .fetch_all(connection)
        .await
}

#[tokio::test]
async fn a_copied_message_stores_what_its_source_stores() -> TestResult {
    for metadata_stored in [true, false] {
        let (dir, db, account) = setup().await?;
        let mut source = append_sample(1);
        source.message.imap_metadata = haku_core::message::ImapMetadata {
            envelope: b"envelope".to_vec(),
            body_structure: b"body structure".to_vec(),
        };
        db.append_message(
            instance(1),
            &account,
            "INBOX",
            &source,
            StorageLimits::default(),
            NOW,
        )
        .await?;
        let mut connection = support::open_instance_database(dir.path(), instance(1)).await?;
        if !metadata_stored {
            // Messages stored before IMAP metadata existed have none.
            sqlx::query("UPDATE messages SET imap_envelope = NULL, imap_body_structure = NULL")
                .execute(&mut connection)
                .await?;
        }
        let inbox = db
            .mailbox_contents(instance(1), &account, "INBOX")
            .await?
            .ok_or("INBOX exists")?;
        let copy = MessageId::from_u128(2);
        db.copy_messages(
            instance(1),
            &account,
            MessageTransfer {
                source_mailbox_id: inbox.id,
                destination_name: "INBOX",
                uids: &[uid(1)],
                fallback_message_ids: &[copy],
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;

        for (sql, rows) in [
            (
                "SELECT json_array(mail_account_id, thread_id, message_object, size, received_at,
                                   subject, base_subject, header_message_id, delivery_fingerprint,
                                   hex(imap_envelope), imap_envelope IS NULL,
                                   hex(imap_body_structure), imap_body_structure IS NULL)
                 FROM messages WHERE id = ?",
                1,
            ),
            (
                "SELECT json_array(position, name, value) FROM message_headers
                 WHERE message_id = ? ORDER BY position",
                4,
            ),
            (
                "SELECT sent_date FROM message_sent_dates WHERE message_id = ?",
                1,
            ),
            (
                "SELECT header_message_id FROM message_thread_keys
                 WHERE message_id = ? ORDER BY header_message_id",
                1,
            ),
            (
                "SELECT keyword FROM message_keywords WHERE message_id = ? ORDER BY keyword",
                2,
            ),
        ] {
            let expected = stored_values(&mut connection, sql, source.message.id).await?;
            assert_eq!(expected.len(), rows, "{sql}");
            assert_eq!(
                stored_values(&mut connection, sql, copy).await?,
                expected,
                "IMAP metadata stored {metadata_stored}: {sql}"
            );
        }
    }
    Ok(())
}
