//! Read mailboxes and their messages the way IMAP serves them.

use haku_core::storage_quota::StorageLimits;
use haku_core::{
    email_address::EmailAddress,
    imap::{CachedImapMetadata, MailboxContents, MessageImapMetadata},
    message::{ImapMetadata, Uid},
};
use haku_id::{InstanceId, MailAccountId, MessageId};
use haku_storage::{
    DeliveryFingerprint, ExistingPassword, InstanceDatabases, MessageDelivery, NewMessage,
};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address() -> EmailAddress {
    "mail@example.test".parse().expect("test address is valid")
}

fn message(id: u128, size: u64) -> MessageDelivery {
    MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(id),
            message_object: format!("{id:064x}").parse().expect("test key is valid"),
            imap_metadata: haku_core::message::ImapMetadata::default(),
            size,
            received_at: 1_700_000_000 + i64::try_from(id).expect("small id"),
            subject: None,
            header_message_id: None,
            references: Vec::new(),
            headers: Vec::new(),
            sent_date: None,
        },
        fingerprint: DeliveryFingerprint::of(&id.to_be_bytes()),
    }
}

async fn seeded() -> Result<(tempfile::TempDir, InstanceDatabases), Box<dyn std::error::Error>> {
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
    for id in 1..=2 {
        databases
            .deliver_message(
                instance(1),
                &address(),
                &message(id, 10 * u64::try_from(id)?),
                StorageLimits::default(),
            )
            .await?;
    }
    Ok((directory, databases))
}

#[tokio::test]
async fn credential_identifies_the_mail_account() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let credential = databases
        .mail_account_credential(instance(1), &address())
        .await?
        .ok_or("mail account exists")?;
    assert_eq!(credential.password_hash, "hash");
    let stranger: EmailAddress = "nobody@example.test".parse()?;
    assert!(
        databases
            .mail_account_credential(instance(1), &stranger)
            .await?
            .is_none()
    );
    Ok(())
}

#[tokio::test]
async fn mailbox_contents_list_messages_by_uid() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let account = databases
        .mail_account_credential(instance(1), &address())
        .await?
        .ok_or("mail account exists")?
        .id;
    assert_eq!(
        databases.mailbox_names(instance(1), &account).await?,
        ["INBOX"]
    );
    let inbox = databases
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    assert_eq!(inbox.uid_next.get(), 3);
    assert!(inbox.uid_validity.get() > 0);
    let uids: Vec<u32> = inbox.messages.iter().map(|entry| entry.uid.get()).collect();
    assert_eq!(uids, [1, 2]);
    assert_eq!(inbox.messages[1].size, 20);
    assert_eq!(inbox.messages[1].received_at, 1_700_000_002);
    assert!(
        databases
            .mailbox_contents(instance(1), &account, "Archive")
            .await?
            .is_none()
    );

    let uid = Uid::new(2).ok_or("valid UID")?;
    let stored = databases
        .mailbox_message(instance(1), &account, inbox.id, uid)
        .await?
        .ok_or("message exists")?;
    assert_eq!(stored.as_str(), format!("{:064x}", 2));
    let missing = Uid::new(9).ok_or("valid UID")?;
    assert!(
        databases
            .mailbox_message(instance(1), &account, inbox.id, missing)
            .await?
            .is_none()
    );
    Ok(())
}

#[tokio::test]
async fn another_mail_account_cannot_read_the_mailbox() -> TestResult {
    let (_directory, databases) = seeded().await?;
    let other: EmailAddress = "other@example.test".parse()?;
    databases
        .provision_mail_account(
            instance(1),
            None,
            &other,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let owner = databases
        .mail_account_credential(instance(1), &address())
        .await?
        .ok_or("mail account exists")?
        .id;
    let intruder = databases
        .mail_account_credential(instance(1), &other)
        .await?
        .ok_or("mail account exists")?
        .id;
    let inbox = databases
        .mailbox_contents(instance(1), &owner, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    let uid = Uid::new(1).ok_or("valid UID")?;
    assert!(
        databases
            .mailbox_message(instance(1), &intruder, inbox.id, uid)
            .await?
            .is_none()
    );
    let own = databases
        .mailbox_contents(instance(1), &intruder, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    assert_eq!(own.messages, []);
    Ok(())
}

#[tokio::test]
async fn mailbox_contents_rejects_zero_uid_fields() -> TestResult {
    use sqlx::Connection;

    let (directory, databases) = seeded().await?;
    let account = databases
        .mail_account_credential(instance(1), &address())
        .await?
        .ok_or("mail account exists")?
        .id;
    let path = directory.path().join(format!("{}.sqlite3", instance(1)));
    let options = sqlx::sqlite::SqliteConnectOptions::new().filename(path);
    let mut connection = sqlx::SqliteConnection::connect_with(&options).await?;
    sqlx::query("PRAGMA ignore_check_constraints = ON")
        .execute(&mut connection)
        .await?;
    for (uid_validity, uid_next) in [(0, 3), (1, 0)] {
        sqlx::query("UPDATE mailboxes SET uid_validity = ?, uid_next = ? WHERE role = 'inbox'")
            .bind(uid_validity)
            .bind(uid_next)
            .execute(&mut connection)
            .await?;
        assert!(
            databases
                .mailbox_contents(instance(1), &account, "INBOX")
                .await
                .is_err(),
            "UIDVALIDITY {uid_validity} and UIDNEXT {uid_next} must both be non-zero"
        );
    }
    Ok(())
}

async fn seed_two_with_metadata() -> Result<
    (
        tempfile::TempDir,
        InstanceDatabases,
        MailAccountId,
        MailboxContents,
        MessageDelivery,
    ),
    Box<dyn std::error::Error>,
> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let owner = databases
        .provision_mail_account(
            instance(1),
            None,
            &address(),
            "hash",
            ExistingPassword::Keep,
        )
        .await?
        .id;
    let mut first = message(1, 10);
    first.message.imap_metadata = ImapMetadata {
        envelope: b"ENVELOPE (first)".to_vec(),
        body_structure: b"BODYSTRUCTURE (first)".to_vec(),
    };
    let mut second = message(2, 20);
    second.message.imap_metadata = ImapMetadata {
        envelope: b"ENVELOPE (second)".to_vec(),
        body_structure: b"BODYSTRUCTURE (second)".to_vec(),
    };
    for msg in [&first, &second] {
        databases
            .deliver_message(instance(1), &address(), msg, StorageLimits::default())
            .await?;
    }
    let inbox = databases
        .mailbox_contents(instance(1), &owner, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    Ok((directory, databases, owner, inbox, second))
}

#[tokio::test]
async fn mailbox_message_metadata_batches_and_chunks_uid_queries() -> TestResult {
    let (directory, databases, owner, inbox, second) = seed_two_with_metadata().await?;
    let uid1 = Uid::new(1).ok_or("valid UID")?;
    let uid2 = Uid::new(2).ok_or("valid UID")?;
    let missing = Uid::new(999).ok_or("valid UID")?;

    assert_eq!(
        databases
            .mailbox_message_metadata(instance(1), &owner, inbox.id, &[])
            .await?,
        []
    );
    let fetched = databases
        .mailbox_message_metadata(instance(1), &owner, inbox.id, &[uid2, missing, uid1, uid2])
        .await?;
    assert_eq!(
        fetched,
        [
            MessageImapMetadata {
                uid: uid1,
                metadata: CachedImapMetadata {
                    envelope: Some(b"ENVELOPE (first)".to_vec()),
                    body_structure: Some(b"BODYSTRUCTURE (first)".to_vec()),
                },
            },
            MessageImapMetadata {
                uid: uid2,
                metadata: CachedImapMetadata {
                    envelope: Some(b"ENVELOPE (second)".to_vec()),
                    body_structure: Some(b"BODYSTRUCTURE (second)".to_vec()),
                },
            },
        ]
    );

    // Clear metadata on message 2 to simulate a legacy row without cached IMAP metadata,
    // and move its UID into a later query chunk so chunked retrieval is verified.
    let uid_late = Uid::new(1_050).ok_or("valid UID")?;
    let db_path = directory.path().join(format!("{}.sqlite3", instance(1)));
    let mut conn =
        SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&db_path)).await?;
    sqlx::query(
        "UPDATE messages SET imap_envelope = NULL, imap_body_structure = NULL WHERE id = ?",
    )
    .bind(second.message.id.to_string())
    .execute(&mut conn)
    .await?;
    sqlx::query("UPDATE mailbox_messages SET uid = ? WHERE message_id = ?")
        .bind(i64::from(uid_late.get()))
        .bind(second.message.id.to_string())
        .execute(&mut conn)
        .await?;
    drop(conn);

    let mut large_batch: Vec<Uid> = (10..1_210).filter_map(Uid::new).collect();
    large_batch.push(uid1);
    let chunked = databases
        .mailbox_message_metadata(instance(1), &owner, inbox.id, &large_batch)
        .await?;
    assert_eq!(
        chunked,
        [
            MessageImapMetadata {
                uid: uid1,
                metadata: CachedImapMetadata {
                    envelope: Some(b"ENVELOPE (first)".to_vec()),
                    body_structure: Some(b"BODYSTRUCTURE (first)".to_vec()),
                },
            },
            MessageImapMetadata {
                uid: uid_late,
                metadata: CachedImapMetadata {
                    envelope: None,
                    body_structure: None,
                },
            },
        ]
    );
    Ok(())
}

#[tokio::test]
async fn mailbox_message_metadata_enforces_account_and_instance_isolation() -> TestResult {
    let (_directory, databases, owner, inbox, _second) = seed_two_with_metadata().await?;
    let uid1 = Uid::new(1).ok_or("valid UID")?;
    let uid2 = Uid::new(2).ok_or("valid UID")?;

    let other: EmailAddress = "other@example.test".parse()?;
    let intruder = databases
        .provision_mail_account(instance(1), None, &other, "hash", ExistingPassword::Keep)
        .await?
        .id;
    assert_eq!(
        databases
            .mailbox_message_metadata(instance(1), &intruder, inbox.id, &[uid1, uid2])
            .await?,
        []
    );

    databases
        .provision_mail_account(
            instance(2),
            None,
            &address(),
            "hash",
            ExistingPassword::Keep,
        )
        .await?;
    assert_eq!(
        databases
            .mailbox_message_metadata(instance(2), &owner, inbox.id, &[uid1, uid2])
            .await?,
        []
    );
    Ok(())
}
