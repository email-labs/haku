//! Verify indexed query behavior and bounded latency on a large Mail Account.

use std::{path::Path, time::Instant};

use haku_core::{email_address::EmailAddress, message::ImapMetadata, storage_quota::StorageLimits};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId, ThreadId};
use haku_storage::{
    CreateMailboxInput, DataType, DeliveryFingerprint, EmailFilter, EmailQuery, EmailSort,
    EmailSortProperty, ExistingPassword, InstanceDatabases, MailboxSetRequest, MessageDelivery,
    NewMessage,
};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions, types::Text};

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// Instance ID used by the large-account query test.
const INSTANCE: u128 = 1;

/// Number of Messages seeded into the large-account test to exercise multi-thousand-row queries.
const LARGE_ACCOUNT_MESSAGES: u64 = 2_000;

/// Base Unix timestamp for synthetic Messages in the large-account test.
const BASE_RECEIVED_AT: i64 = 1_700_000_000;

/// Generous upper bound for indexed queries on `LARGE_ACCOUNT_MESSAGES` in debug builds.
const MAX_INDEXED_QUERY_MILLIS: u128 = 1_000;

async fn open_instance_database(
    directory: &Path,
    id: InstanceId,
) -> Result<SqliteConnection, sqlx::Error> {
    let options = SqliteConnectOptions::new().filename(directory.join(format!("{id}.sqlite3")));
    SqliteConnection::connect_with(&options).await
}

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address() -> EmailAddress {
    "mail@example.test".parse().expect("test address is valid")
}

fn message_id(value: u128) -> MessageId {
    MessageId::from_u128(value)
}

fn new_delivery(value: u128, received_at: i64) -> MessageDelivery {
    MessageDelivery {
        message: NewMessage {
            id: message_id(value),
            message_object: format!("{value:064x}").parse().expect("test key is valid"),
            imap_metadata: ImapMetadata::default(),
            size: 128,
            received_at,
            subject: Some(format!("Message {value}")),
            header_message_id: Some(format!("{value}@example.test")),
            references: Vec::new(),
            headers: Vec::new(),
            sent_date: None,
        },
        fingerprint: DeliveryFingerprint::of(&value.to_be_bytes()),
    }
}

struct LargeAccountFixture {
    _directory: tempfile::TempDir,
    databases: InstanceDatabases,
    mail_account_id: MailAccountId,
    inbox_id: MailboxId,
    archive_id: MailboxId,
    seeded_change_counter: u64,
}

async fn seed_large_account() -> Result<LargeAccountFixture, Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let mail_account_id = databases
        .provision_mail_account(
            instance(INSTANCE),
            None,
            &address(),
            "hash",
            ExistingPassword::Keep,
        )
        .await?
        .id;
    let mailboxes = databases
        .mailboxes(instance(INSTANCE), &mail_account_id)
        .await?;
    let inbox_id = mailboxes.mailboxes.first().ok_or("INBOX exists")?.id;
    let archive_id = MailboxId::from_u128(10_000);
    let created = databases
        .set_mailboxes(
            instance(INSTANCE),
            &mail_account_id,
            &MailboxSetRequest {
                if_in_state: None,
                creates: vec![CreateMailboxInput {
                    creation_id: "archive".to_owned(),
                    assigned_id: archive_id,
                    name: "Archive".to_owned(),
                    parent_id: None,
                    role: None,
                    sort_order: 1,
                    is_subscribed: Some(true),
                }],
                updates: Vec::new(),
                destroys: Vec::new(),
                on_destroy_remove_emails: false,
            },
        )
        .await?;
    assert_eq!(created.created.len(), 1);
    assert_eq!(created.created[0].0, "archive");
    assert_eq!(created.created[0].1.id, archive_id);

    let seeded_change_counter =
        insert_bulk_messages(directory.path(), &mail_account_id, inbox_id, archive_id).await?;
    Ok(LargeAccountFixture {
        _directory: directory,
        databases,
        mail_account_id,
        inbox_id,
        archive_id,
        seeded_change_counter,
    })
}

async fn insert_bulk_messages(
    directory: &Path,
    mail_account_id: &MailAccountId,
    inbox_id: MailboxId,
    archive_id: MailboxId,
) -> Result<u64, sqlx::Error> {
    let mut connection = open_instance_database(directory, instance(INSTANCE)).await?;
    let mut transaction = connection.begin().await?;
    let mut change: i64 =
        sqlx::query_scalar("SELECT change_counter FROM mail_accounts WHERE id = ?")
            .bind(Text(mail_account_id))
            .fetch_one(&mut *transaction)
            .await?;

    let mut next_archive_uid: i64 = 1;
    for index in 1..=LARGE_ACCOUNT_MESSAGES {
        insert_seeded_message(
            &mut transaction,
            mail_account_id,
            inbox_id,
            archive_id,
            index,
            &mut change,
            &mut next_archive_uid,
        )
        .await?;
    }

    let next_inbox_uid =
        i64::try_from(LARGE_ACCOUNT_MESSAGES + 1).expect("seeded message count is well within i64");
    sqlx::query("UPDATE mailboxes SET uid_next = ? WHERE id = ?")
        .bind(next_inbox_uid)
        .bind(Text(inbox_id))
        .execute(&mut *transaction)
        .await?;
    sqlx::query("UPDATE mailboxes SET uid_next = ? WHERE id = ?")
        .bind(next_archive_uid)
        .bind(Text(archive_id))
        .execute(&mut *transaction)
        .await?;
    sqlx::query("UPDATE mail_accounts SET change_counter = ? WHERE id = ?")
        .bind(change)
        .bind(Text(mail_account_id))
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    sqlx::query("ANALYZE").execute(&mut connection).await?;
    Ok(u64::try_from(change).expect("change counter is non-negative"))
}

async fn insert_seeded_message(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    inbox_id: MailboxId,
    archive_id: MailboxId,
    index: u64,
    change: &mut i64,
    next_archive_uid: &mut i64,
) -> Result<(), sqlx::Error> {
    let id = message_id(u128::from(index)).to_string();
    let thread_id = ThreadId::from_u128(u128::from(index)).to_string();
    let object = format!("{index:064x}");
    let index_i64 = i64::try_from(index).expect("small test index fits in i64");
    // Pair adjacent Messages onto the same timestamp to verify delivery-order tie-breaking.
    let received_at = BASE_RECEIVED_AT + (index_i64 - 1) / 2;
    *change += 1;
    let created_change = *change;
    sqlx::query(
        "INSERT INTO messages (id, mail_account_id, thread_id, message_object, size,
                               received_at, subject, base_subject, header_message_id,
                               delivery_fingerprint, imap_envelope, imap_body_structure)
         VALUES (?, ?, ?, ?, 128, ?, ?, ?, ?, ?, '', '')",
    )
    .bind(&id)
    .bind(Text(mail_account_id))
    .bind(&thread_id)
    .bind(&object)
    .bind(received_at)
    .bind(format!("Message {index}"))
    .bind(format!("message {index}"))
    .bind(format!("{index}@example.test"))
    .bind(DeliveryFingerprint::of(&u128::from(index).to_be_bytes()).as_str())
    .execute(&mut **transaction)
    .await?;
    sqlx::query(
        "INSERT INTO mailbox_messages (mailbox_id, message_id, uid, change)
         VALUES (?, ?, ?, ?)",
    )
    .bind(Text(inbox_id))
    .bind(&id)
    .bind(index_i64)
    .bind(created_change)
    .execute(&mut **transaction)
    .await?;
    sqlx::query(
        "INSERT INTO changes (mail_account_id, change, data_type, entity_id, kind)
         VALUES (?, ?, 'Email', ?, 'created')",
    )
    .bind(Text(mail_account_id))
    .bind(created_change)
    .bind(&id)
    .execute(&mut **transaction)
    .await?;
    if index.is_multiple_of(100) {
        *change += 1;
        sqlx::query(
            "INSERT INTO mailbox_messages (mailbox_id, message_id, uid, change)
             VALUES (?, ?, ?, ?)",
        )
        .bind(Text(archive_id))
        .bind(&id)
        .bind(*next_archive_uid)
        .bind(*change)
        .execute(&mut **transaction)
        .await?;
        *next_archive_uid += 1;
        sqlx::query(
            "INSERT INTO changes (mail_account_id, change, data_type, entity_id, kind)
             VALUES (?, ?, 'Email', ?, 'updated')",
        )
        .bind(Text(mail_account_id))
        .bind(*change)
        .bind(&id)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

#[tokio::test]
async fn large_mail_account_preserves_behavior_and_bounded_latency() -> TestResult {
    let fixture = seed_large_account().await?;
    let latest_id = LARGE_ACCOUNT_MESSAGES + 1;
    let latest = new_delivery(u128::from(latest_id), BASE_RECEIVED_AT + 10_000);

    // Real delivery + retry deduplication on top of a 2,000-Message Mail Account.
    let stored = fixture
        .databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &latest,
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    let retried = fixture
        .databases
        .deliver_message(
            instance(INSTANCE),
            &address(),
            &latest,
            StorageLimits::default(),
        )
        .await?
        .ok_or("mail account exists")?;
    assert_eq!(retried, stored);
    assert_eq!(stored.change, fixture.seeded_change_counter + 1);

    verify_large_account_changes(&fixture, latest.message.id, stored.change).await?;
    verify_large_account_email_queries(&fixture, latest.message.id).await?;
    Ok(())
}

async fn verify_large_account_changes(
    fixture: &LargeAccountFixture,
    latest_id: MessageId,
    latest_change: u64,
) -> TestResult {
    let start = Instant::now();
    let log = fixture
        .databases
        .changes(
            instance(INSTANCE),
            &fixture.mail_account_id,
            DataType::Email,
            fixture.seeded_change_counter - 10,
        )
        .await?;
    assert!(start.elapsed().as_millis() < MAX_INDEXED_QUERY_MILLIS);
    assert_eq!(log.change_counter, latest_change);
    let last_entry = log.entries.last().ok_or("tail change exists")?;
    assert_eq!(last_entry.entity_id, latest_id.to_string());
    assert_eq!(last_entry.created_at, Some(latest_change));
    let updated_last = log
        .entries
        .iter()
        .find(|entry| {
            entry.entity_id == message_id(u128::from(LARGE_ACCOUNT_MESSAGES)).to_string()
                && entry.change == fixture.seeded_change_counter
        })
        .ok_or("update entry for final seeded Message present")?;
    assert_eq!(
        updated_last.created_at,
        Some(fixture.seeded_change_counter - 1)
    );
    Ok(())
}

async fn verify_large_account_email_queries(
    fixture: &LargeAccountFixture,
    latest_id: MessageId,
) -> TestResult {
    let start = Instant::now();
    let ordered = fixture
        .databases
        .query_emails(
            instance(INSTANCE),
            &fixture.mail_account_id,
            &EmailQuery {
                filter: None,
                sort: vec![EmailSort {
                    property: EmailSortProperty::ReceivedAt,
                    is_ascending: false,
                }],
                collapse_threads: false,
            },
        )
        .await?;
    assert!(start.elapsed().as_millis() < MAX_INDEXED_QUERY_MILLIS);
    assert_eq!(
        ordered.emails.len(),
        usize::try_from(LARGE_ACCOUNT_MESSAGES + 1)?
    );
    assert_eq!(ordered.emails[0].0, latest_id);
    // Messages 1999 and 2000 share the same received_at, so 1999 precedes 2000 by id.
    assert_eq!(
        ordered.emails[1].0,
        message_id(u128::from(LARGE_ACCOUNT_MESSAGES - 1))
    );
    assert_eq!(
        ordered.emails[2].0,
        message_id(u128::from(LARGE_ACCOUNT_MESSAGES))
    );

    let archived = fixture
        .databases
        .query_emails(
            instance(INSTANCE),
            &fixture.mail_account_id,
            &EmailQuery {
                filter: Some(EmailFilter::InMailboxOtherThan(vec![
                    fixture.inbox_id.to_string(),
                ])),
                sort: vec![EmailSort {
                    property: EmailSortProperty::ReceivedAt,
                    is_ascending: false,
                }],
                collapse_threads: false,
            },
        )
        .await?;
    assert_eq!(archived.emails.len(), 20);
    assert_eq!(
        archived.emails[0].0,
        message_id(u128::from(LARGE_ACCOUNT_MESSAGES))
    );

    let snapshot = fixture
        .databases
        .emails(
            instance(INSTANCE),
            &fixture.mail_account_id,
            &[message_id(u128::from(LARGE_ACCOUNT_MESSAGES))],
        )
        .await?;
    let [email] = snapshot.emails.as_slice() else {
        return Err("expected one email".into());
    };
    let mut expected_mailboxes = vec![fixture.inbox_id, fixture.archive_id];
    expected_mailboxes.sort_by_key(ToString::to_string);
    assert_eq!(email.mailbox_ids, expected_mailboxes);
    Ok(())
}
