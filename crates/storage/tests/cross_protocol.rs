//! Exercise cross-protocol JMAP and IMAP state consistency against real SQLite files.

use haku_core::storage_quota::StorageLimits;
use haku_core::{
    email_address::EmailAddress,
    imap::{MailboxMutationOutcome, MailboxSearch, SubscribedMailbox},
    message::Uid,
};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId};
use haku_storage::{
    CreateMailboxInput, DeliveryFingerprint, EmailSetRequest, ImportEmailInput, InstanceDatabases,
    MailboxSetRequest, MessageDelivery, MessageObjectKey, NewMessage, NewUpload,
    UpdateMailboxInput,
};
use sqlx::SqlitePool;

const NOW: i64 = 1_800_000_000;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address() -> EmailAddress {
    "mail@example.test".parse().expect("test address is valid")
}

fn msg_id(id: u128) -> MessageId {
    MessageId::from_u128(id)
}

fn key(id: u128) -> MessageObjectKey {
    format!("{id:064x}").parse().expect("valid key")
}

fn uid(value: u32) -> Uid {
    Uid::new(value).expect("valid UID")
}

async fn setup() -> Result<
    (
        tempfile::TempDir,
        InstanceDatabases,
        MailAccountId,
        MailboxId,
    ),
    Box<dyn std::error::Error>,
> {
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
    let mailboxes = databases.mailboxes(instance(1), &account).await?;
    let inbox_id = mailboxes.mailboxes[0].id;
    Ok((directory, databases, account, inbox_id))
}

#[tokio::test]
async fn jmap_email_import_is_indexed_for_imap_search() -> TestResult {
    let (_dir, db, account, inbox_id) = setup().await?;
    let blob = key(77);
    let now = 1_700_000_000;
    db.record_upload(
        instance(1),
        &account,
        NewUpload {
            blob_id: &blob,
            size: 512,
            media_type: "message/rfc822",
            uploaded_at: now,
        },
        StorageLimits::default(),
    )
    .await?;

    let imported = db
        .import_emails(
            instance(1),
            &account,
            None,
            &[ImportEmailInput {
                message: NewMessage {
                    imap_metadata: haku_core::message::ImapMetadata::default(),
                    id: msg_id(1),
                    message_object: blob,
                    size: 512,
                    received_at: now,
                    subject: Some("Quarterly Budget Review".into()),
                    header_message_id: Some("1@import.test".into()),
                    references: Vec::new(),
                    headers: vec![
                        ("from".into(), "Ada <ada@outside.test>".into()),
                        ("subject".into(), "Quarterly Budget Review".into()),
                    ],
                    sent_date: Some("2026-12-05".into()),
                },
                creation_id: "e1".into(),
                mailbox_ids: vec![inbox_id.to_string()],
                keywords: vec!["$seen".into()],
            }],
            StorageLimits::default(),
            NOW,
        )
        .await?;
    assert_eq!(imported.created.len(), 1);

    for criteria in [
        MailboxSearch::Header {
            name: "From".into(),
            value: "ada@outside.test".into(),
        },
        MailboxSearch::Header {
            name: "Subject".into(),
            value: "Budget".into(),
        },
        MailboxSearch::SentOn("2026-12-05".into()),
    ] {
        assert_eq!(
            db.search_mailbox(instance(1), &account, inbox_id, &criteria)
                .await?
                .uids,
            [uid(1)]
        );
    }
    Ok(())
}

#[tokio::test]
async fn jmap_email_destroy_cleans_up_search_headers_and_sent_dates() -> TestResult {
    let (dir, db, account, inbox_id) = setup().await?;
    let message_id = msg_id(42);
    let message = MessageDelivery {
        message: NewMessage {
            id: message_id,
            message_object: key(42),
            imap_metadata: haku_core::message::ImapMetadata::default(),
            size: 256,
            received_at: 1_700_000_000,
            subject: Some("Ephemeral".into()),
            header_message_id: Some("42@example.test".into()),
            references: Vec::new(),
            headers: vec![
                ("from".into(), "Sender <sender@outside.test>".into()),
                ("subject".into(), "Ephemeral".into()),
            ],
            sent_date: Some("2026-12-05".into()),
        },
        fingerprint: DeliveryFingerprint::of(b"destroy-me"),
    };
    db.deliver_message(instance(1), &address(), &message, StorageLimits::default())
        .await?
        .ok_or("delivered")?;

    assert_eq!(
        db.search_mailbox(
            instance(1),
            &account,
            inbox_id,
            &MailboxSearch::SentOn("2026-12-05".into()),
        )
        .await?
        .uids,
        [uid(1)]
    );

    let destroyed = db
        .set_emails(
            instance(1),
            &account,
            &EmailSetRequest {
                creates: Vec::new(),
                if_in_state: None,
                updates: Vec::new(),
                destroys: vec![message_id.to_string()],
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;
    assert_eq!(destroyed.destroyed, [message_id.to_string()]);

    let db_path = dir.path().join(format!("{}.sqlite3", instance(1)));
    let url = format!("sqlite://{}", db_path.display());
    let pool = SqlitePool::connect(&url).await?;
    let header_rows =
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM message_headers WHERE message_id = ?")
            .bind(message_id.to_string())
            .fetch_one(&pool)
            .await?;
    let date_rows = sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM message_sent_dates WHERE message_id = ?",
    )
    .bind(message_id.to_string())
    .fetch_one(&pool)
    .await?;
    assert_eq!(header_rows, 0);
    assert_eq!(date_rows, 0);
    Ok(())
}

#[tokio::test]
async fn imap_subscriptions_update_jmap_is_subscribed() -> TestResult {
    let (_dir, db, account, _inbox_id) = setup().await?;

    assert_eq!(
        db.create_mailbox(instance(1), &account, "Work").await?,
        MailboxMutationOutcome::Ok
    );
    let mailboxes = db.mailboxes(instance(1), &account).await?;
    let work = mailboxes
        .mailboxes
        .iter()
        .find(|m| m.name == "Work")
        .ok_or("Work exists")?;
    assert!(!work.is_subscribed);

    assert_eq!(
        db.set_subscription(instance(1), &account, "Work", true)
            .await?,
        (MailboxMutationOutcome::Ok, true)
    );
    let mailboxes = db.mailboxes(instance(1), &account).await?;
    let work = mailboxes
        .mailboxes
        .iter()
        .find(|m| m.name == "Work")
        .ok_or("Work exists")?;
    assert!(work.is_subscribed);

    assert_eq!(
        db.set_subscription(instance(1), &account, "Work", false)
            .await?,
        (MailboxMutationOutcome::Ok, true)
    );
    let mailboxes = db.mailboxes(instance(1), &account).await?;
    let work = mailboxes
        .mailboxes
        .iter()
        .find(|m| m.name == "Work")
        .ok_or("Work exists")?;
    assert!(!work.is_subscribed);
    Ok(())
}

#[tokio::test]
async fn jmap_is_subscribed_syncs_with_imap_lsub() -> TestResult {
    let (_dir, db, account, _inbox_id) = setup().await?;
    let archive_id = MailboxId::from_u128(10);
    let child_id = MailboxId::from_u128(11);
    db.set_mailboxes(
        instance(1),
        &account,
        &MailboxSetRequest {
            if_in_state: None,
            creates: vec![
                CreateMailboxInput {
                    creation_id: "arch".into(),
                    assigned_id: archive_id,
                    name: "Archive".into(),
                    parent_id: None,
                    role: Some("archive".into()),
                    sort_order: 0,
                    is_subscribed: Some(true),
                },
                CreateMailboxInput {
                    creation_id: "child".into(),
                    assigned_id: child_id,
                    name: "Sub".into(),
                    parent_id: Some("#arch".into()),
                    role: None,
                    sort_order: 0,
                    is_subscribed: Some(true),
                },
            ],
            updates: Vec::new(),
            destroys: Vec::new(),
            on_destroy_remove_emails: false,
        },
    )
    .await?;

    assert_eq!(
        db.subscribed_mailboxes(instance(1), &account).await?,
        [
            SubscribedMailbox {
                name: "INBOX".into(),
                selectable: true,
            },
            SubscribedMailbox {
                name: "Archive".into(),
                selectable: true,
            },
            SubscribedMailbox {
                name: "Archive/Sub".into(),
                selectable: true,
            },
        ]
    );

    db.set_mailboxes(
        instance(1),
        &account,
        &MailboxSetRequest {
            if_in_state: None,
            creates: Vec::new(),
            updates: vec![UpdateMailboxInput {
                id: archive_id.to_string(),
                name: None,
                parent_id: None,
                role: None,
                sort_order: None,
                is_subscribed: Some(false),
            }],
            destroys: Vec::new(),
            on_destroy_remove_emails: false,
        },
    )
    .await?;
    assert_eq!(
        db.subscribed_mailboxes(instance(1), &account).await?,
        [
            SubscribedMailbox {
                name: "INBOX".into(),
                selectable: true,
            },
            SubscribedMailbox {
                name: "Archive/Sub".into(),
                selectable: true,
            },
        ]
    );
    Ok(())
}

#[tokio::test]
async fn jmap_mailbox_creates_allocate_monotonic_uid_validity() -> TestResult {
    let (_dir, db, account, _inbox_id) = setup().await?;
    let inbox = db
        .mailbox_contents(instance(1), &account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    let first_id = MailboxId::from_u128(12);
    let second_id = MailboxId::from_u128(13);
    db.set_mailboxes(
        instance(1),
        &account,
        &MailboxSetRequest {
            if_in_state: None,
            creates: vec![
                CreateMailboxInput {
                    creation_id: "a".into(),
                    assigned_id: first_id,
                    name: "Alpha".into(),
                    parent_id: None,
                    role: None,
                    sort_order: 0,
                    is_subscribed: Some(false),
                },
                CreateMailboxInput {
                    creation_id: "b".into(),
                    assigned_id: second_id,
                    name: "Beta".into(),
                    parent_id: None,
                    role: None,
                    sort_order: 0,
                    is_subscribed: Some(false),
                },
            ],
            updates: Vec::new(),
            destroys: Vec::new(),
            on_destroy_remove_emails: false,
        },
    )
    .await?;
    let alpha = db
        .mailbox_contents(instance(1), &account, "Alpha")
        .await?
        .ok_or("Alpha exists")?;
    let beta = db
        .mailbox_contents(instance(1), &account, "Beta")
        .await?
        .ok_or("Beta exists")?;
    assert!(alpha.uid_validity > inbox.uid_validity);
    assert!(beta.uid_validity > alpha.uid_validity);
    Ok(())
}
