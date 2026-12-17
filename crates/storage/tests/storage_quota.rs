//! Exercise Storage Quota decisions through guarded writes to real Instance Databases.

use haku_core::{
    email_address::EmailAddress,
    message::{MessageId, Uid},
    storage_quota::StorageLimits,
};
use haku_storage::{
    AppendMessage, AppendResult, DeliveryFingerprint, EmailImportFailure, ImportEmailInput,
    InstanceDatabases, InstanceId, MailAccountId, NewMessage, NewSubmission, RecordSubmissionError,
    SendingLimits,
    StorageQuotaScope::{self, Instance, MailAccount},
    TransferOutcome,
};

const NOW: i64 = 1_800_000_000;

#[derive(Clone, Copy, Debug)]
enum Write {
    Delivery,
    Append,
    Copy,
    Upload,
    Import,
}

fn message(id: u128, object: u128) -> NewMessage {
    NewMessage {
        id: MessageId::from(uuid::Uuid::from_u128(id)),
        message_object: format!("{object:064x}").parse().expect("valid object key"),
        fingerprint: DeliveryFingerprint::of(&id.to_be_bytes()),
        imap_metadata: haku_core::message::ImapMetadata::default(),
        size: 100,
        received_at: NOW,
        subject: None,
        header_message_id: None,
        references: Vec::new(),
        headers: Vec::new(),
        sent_date: None,
    }
}

#[tokio::test]
async fn writes_obey_storage_quotas() -> Result<(), Box<dyn std::error::Error>> {
    // Expected refusals are in delivery, APPEND, COPY, upload, import order.
    let cases = [
        ("under", Some(201), Some(201), false, [None; 5]),
        ("exact", Some(200), Some(200), false, [None; 5]),
        (
            "account",
            Some(199),
            None,
            false,
            [
                Some(MailAccount),
                Some(MailAccount),
                Some(MailAccount),
                None,
                Some(MailAccount),
            ],
        ),
        (
            "instance",
            None,
            Some(199),
            false,
            [
                Some(Instance),
                Some(Instance),
                None,
                Some(Instance),
                Some(Instance),
            ],
        ),
        (
            "lowered instance",
            None,
            Some(99),
            false,
            [Some(Instance); 5],
        ),
        (
            "both",
            Some(199),
            Some(99),
            false,
            [
                Some(MailAccount),
                Some(MailAccount),
                Some(MailAccount),
                Some(Instance),
                Some(MailAccount),
            ],
        ),
        ("unlimited", None, None, false, [None; 5]),
        ("shared object", Some(200), Some(100), true, [None; 5]),
    ];
    for (name, mail_account, instance_limit, shared, expected) in cases {
        for (write, expected) in [
            Write::Delivery,
            Write::Append,
            Write::Copy,
            Write::Upload,
            Write::Import,
        ]
        .into_iter()
        .zip(expected)
        {
            assert_write(
                name,
                write,
                StorageLimits {
                    mail_account,
                    instance: instance_limit,
                },
                shared,
                expected,
            )
            .await?;
        }
    }
    Ok(())
}

async fn assert_write(
    name: &str,
    write: Write,
    limits: StorageLimits,
    shared: bool,
    expected: Option<StorageQuotaScope>,
) -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let db = InstanceDatabases::new(dir.path().to_owned());
    let instance = InstanceId::from(uuid::Uuid::from_u128(1));
    let address = "mail@example.test".parse()?;
    db.create_mail_account(instance, &address, "hash").await?;
    let account = db
        .mail_account_credential(instance, &address)
        .await?
        .ok_or("account exists")?
        .id;
    let seed = db
        .deliver_message(instance, &address, &message(1, 1), StorageLimits::default())
        .await?
        .ok_or("seed delivered")?;
    let candidate = message(2, if shared { 1 } else { 2 });
    let outcome = match write {
        Write::Delivery => deliver_and_retry(&db, instance, &address, &candidate, limits).await?,
        Write::Append => append(&db, instance, &account, candidate, limits).await?,
        Write::Copy => copy(&db, instance, &account, seed.uid, candidate.id, limits).await?,
        Write::Upload => upload(&db, instance, &account, &candidate, limits).await?,
        Write::Import => import_one(&db, instance, &account, candidate, limits).await?,
    };
    assert_eq!(outcome, expected, "{name}: {write:?}");
    let account_usage = db.mail_account_storage_usage(instance, &address).await?;
    let instance_usage = db.instance_storage_usage(instance, NOW).await?;
    let (expected_account, expected_instance) = expected_usage(write, shared, expected);
    assert_eq!(
        (account_usage, instance_usage),
        (Some(expected_account), expected_instance),
        "{name}: {write:?}",
    );
    Ok(())
}

fn expected_usage(write: Write, shared: bool, refusal: Option<StorageQuotaScope>) -> (u64, u64) {
    match (refusal, write, shared) {
        (Some(_), _, _) | (None, Write::Upload, true) => (100, 100),
        (None, Write::Upload, false) => (100, 200),
        (None, Write::Copy, _) | (None, Write::Delivery | Write::Append | Write::Import, true) => {
            (200, 100)
        }
        (None, Write::Delivery | Write::Append | Write::Import, false) => (200, 200),
    }
}

async fn deliver_and_retry(
    db: &InstanceDatabases,
    instance: InstanceId,
    address: &EmailAddress,
    candidate: &NewMessage,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    match db
        .deliver_message(instance, address, candidate, limits)
        .await
    {
        Ok(Some(stored)) => {
            let retry = db
                .deliver_message(
                    instance,
                    address,
                    &NewMessage {
                        id: MessageId::from(uuid::Uuid::from_u128(3)),
                        ..candidate.clone()
                    },
                    StorageLimits {
                        mail_account: Some(0),
                        instance: Some(0),
                    },
                )
                .await?
                .ok_or("retry delivered")?;
            assert_eq!(retry.id, stored.id);
            Ok(None)
        }
        Err(error) if error.is_mail_account_over_storage_quota() => Ok(Some(MailAccount)),
        Err(error) if error.is_instance_over_storage_quota() => Ok(Some(Instance)),
        other => panic!("unexpected delivery outcome: {other:?}"),
    }
}

async fn append(
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
    candidate: NewMessage,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    let append = AppendMessage {
        id: candidate.id,
        message_object: candidate.message_object,
        size: candidate.size,
        imap_metadata: candidate.imap_metadata,
        received_at: candidate.received_at,
        subject: candidate.subject,
        header_message_id: candidate.header_message_id,
        references: candidate.references,
        headers: candidate.headers,
        sent_date: candidate.sent_date,
        deleted: false,
        keywords: Vec::new(),
    };
    Ok(
        match db
            .append_message(instance, account, "INBOX", &append, limits, NOW)
            .await?
        {
            AppendResult::Appended { .. } => None,
            AppendResult::OverStorageQuota(scope) => Some(scope),
            AppendResult::MailboxNotFound => panic!("INBOX exists"),
        },
    )
}

async fn copy(
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
    uid: Uid,
    new_id: MessageId,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    let inbox = db
        .mailbox_contents(instance, account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    Ok(
        match db
            .copy_messages(
                instance,
                account,
                &inbox.id,
                "INBOX",
                &[uid],
                &[new_id],
                limits,
                NOW,
            )
            .await?
        {
            TransferOutcome::OverStorageQuota(scope) => Some(scope),
            TransferOutcome::Completed { changed: true, .. } => None,
            other @ (TransferOutcome::Completed { changed: false, .. }
            | TransferOutcome::SourceNotFound
            | TransferOutcome::DestinationNotFound) => {
                panic!("unexpected COPY outcome: {other:?}")
            }
        },
    )
}

async fn upload(
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
    candidate: &NewMessage,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    match db
        .record_upload(
            instance,
            account,
            &candidate.message_object,
            100,
            "message/rfc822",
            NOW,
            limits,
        )
        .await
    {
        Ok(()) => Ok(None),
        Err(error) if error.storage_quota_scope().is_some() => Ok(error.storage_quota_scope()),
        Err(error) => Err(error.into()),
    }
}

#[tokio::test]
async fn submissions_obey_storage_quotas() -> Result<(), Box<dyn std::error::Error>> {
    // A 100-byte Submission with a 100-byte Sent copy, beside a 100-byte Message.
    let cases = [
        ("under", Some(201), Some(201), None),
        ("exact", Some(200), Some(200), None),
        ("account over", Some(199), None, Some(MailAccount)),
        ("instance over", None, Some(199), Some(Instance)),
        ("both over", Some(199), Some(199), Some(MailAccount)),
        ("unlimited", None, None, None),
    ];
    for (name, mail_account, instance_limit, expected) in cases {
        let limits = StorageLimits {
            mail_account,
            instance: instance_limit,
        };
        for check_only in [true, false] {
            assert_submission(name, limits, check_only, expected).await?;
        }
    }
    Ok(())
}

async fn import_one(
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
    candidate: NewMessage,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    let inbox = db
        .mailbox_contents(instance, account, "INBOX")
        .await?
        .ok_or("INBOX exists")?;
    let result = db
        .import_emails(
            instance,
            account,
            None,
            &[import_input("one", candidate, &inbox.id)],
            limits,
            NOW,
        )
        .await?;
    Ok(match result.not_created.as_slice() {
        [] if result.created.len() == 1 => None,
        [(_, EmailImportFailure::OverStorageQuota(scope))] if result.created.is_empty() => {
            Some(*scope)
        }
        other => panic!("unexpected import failures: {other:?}"),
    })
}

#[tokio::test]
async fn import_charges_shared_objects_once_and_each_message_in_full()
-> Result<(), Box<dyn std::error::Error>> {
    for (account_limit, expected_created, expected_refusal, expected_usage) in [
        (200, 2, Vec::new(), 200),
        (
            199,
            1,
            vec![(
                "two".to_owned(),
                EmailImportFailure::OverStorageQuota(MailAccount),
            )],
            100,
        ),
    ] {
        let dir = tempfile::tempdir()?;
        let db = InstanceDatabases::new(dir.path().to_owned());
        let instance = InstanceId::from(uuid::Uuid::from_u128(1));
        let address = "mail@example.test".parse()?;
        db.create_mail_account(instance, &address, "hash").await?;
        let account = db
            .mail_account_credential(instance, &address)
            .await?
            .ok_or("account exists")?
            .id;
        let inbox = db
            .mailbox_contents(instance, &account, "INBOX")
            .await?
            .ok_or("INBOX exists")?;

        let result = db
            .import_emails(
                instance,
                &account,
                None,
                &[
                    import_input("one", message(1, 1), &inbox.id),
                    import_input("two", message(2, 1), &inbox.id),
                ],
                StorageLimits {
                    mail_account: Some(account_limit),
                    instance: Some(100),
                },
                NOW,
            )
            .await?;

        assert_eq!(result.created.len(), expected_created);
        assert_eq!(result.created[0].0, "one");
        assert_eq!(result.not_created, expected_refusal);
        assert_eq!(
            db.mail_account_storage_usage(instance, &address).await?,
            Some(expected_usage)
        );
        assert_eq!(db.instance_storage_usage(instance, NOW).await?, 100);
    }
    Ok(())
}

async fn assert_submission(
    name: &str,
    limits: StorageLimits,
    check_only: bool,
    expected: Option<StorageQuotaScope>,
) -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let db = InstanceDatabases::new(dir.path().to_owned());
    let instance = InstanceId::from(uuid::Uuid::from_u128(1));
    let address: EmailAddress = "mail@example.test".parse()?;
    db.create_mail_account(instance, &address, "hash").await?;
    let account = db
        .mail_account_credential(instance, &address)
        .await?
        .ok_or("account exists")?
        .id;
    db.deliver_message(instance, &address, &message(1, 1), StorageLimits::default())
        .await?
        .ok_or("seed delivered")?;
    let recipients = ["recipient@example.net".parse()?];
    let object = message(2, 2).message_object;
    let submission = NewSubmission {
        id: uuid::Uuid::from_u128(2).into(),
        mail_account_id: &account,
        sender: &address,
        recipients: &recipients,
        message_object: &object,
        message_size: 100,
        storage_limits: limits,
        sent_copy_size: 100,
        has_8bit_body: false,
        haku_dkim_signed: false,
        accepted_at: NOW,
        original_message_id: None,
        original_subject: None,
    };
    let result = if check_only {
        db.check_submission_storage(instance, &submission, 0, false)
            .await
            .map(drop)
    } else {
        let sending = SendingLimits {
            mail_account: 10,
            instance: 10,
        };
        db.record_submission(instance, &submission, 1, sending)
            .await
    };
    let outcome = match result {
        Ok(()) => None,
        Err(RecordSubmissionError::MailAccountStorageFull) => Some(MailAccount),
        Err(RecordSubmissionError::InstanceStorageFull) => Some(Instance),
        Err(error) => return Err(error.into()),
    };
    assert_eq!(outcome, expected, "{name}: check only {check_only}");
    let recorded = !check_only && expected.is_none();
    assert_eq!(
        db.instance_storage_usage(instance, NOW).await?,
        if recorded { 200 } else { 100 },
        "{name}: check only {check_only}",
    );
    Ok(())
}

fn import_input(creation_id: &str, message: NewMessage, mailbox_id: &str) -> ImportEmailInput {
    ImportEmailInput {
        creation_id: creation_id.to_owned(),
        assigned_id: message.id,
        blob_id: message.message_object,
        mailbox_ids: vec![mailbox_id.to_owned()],
        keywords: Vec::new(),
        size: message.size,
        received_at: message.received_at,
        subject: message.subject,
        header_message_id: message.header_message_id,
        references: message.references,
        headers: message.headers,
        imap_metadata: message.imap_metadata,
        sent_date: message.sent_date,
    }
}
