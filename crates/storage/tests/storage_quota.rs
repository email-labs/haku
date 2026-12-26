//! Exercise Storage Quota decisions through guarded writes to real Instance Databases.

use haku_core::{
    email_address::EmailAddress,
    imap::{AppendOutcome, TransferOutcome},
    message::Uid,
    storage_quota::{
        StorageLimits,
        StorageQuotaScope::{self, Instance, MailAccount},
    },
};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId, SubmissionId};
use haku_storage::{
    AppendMessage, DeliveryFingerprint, EmailImportFailure, ImportEmailInput, InstanceDatabases,
    MessageDelivery, MessageTransfer, NewMessage, NewSubmission, NewUpload, RecordSubmissionError,
    SendingLimits, SubmissionStorageCheck, UPLOAD_RETENTION_SECONDS,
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

fn message(id: u128, object: u128) -> MessageDelivery {
    MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(id),
            message_object: format!("{object:064x}").parse().expect("valid object key"),
            imap_metadata: haku_core::message::ImapMetadata::default(),
            size: 100,
            received_at: NOW,
            subject: None,
            header_message_id: None,
            references: Vec::new(),
            headers: Vec::new(),
            sent_date: None,
        },
        fingerprint: DeliveryFingerprint::of(&id.to_be_bytes()),
    }
}

#[tokio::test]
async fn writes_obey_storage_quotas() -> Result<(), Box<dyn std::error::Error>> {
    // Expected refusals are in delivery, APPEND, COPY, upload, import, Submission order.
    let cases = [
        ("under", Some(201), Some(201), false, [None; 6]),
        ("exact", Some(200), Some(200), false, [None; 6]),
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
                Some(Instance),
            ],
        ),
        (
            "lowered instance",
            None,
            Some(99),
            false,
            [Some(Instance); 6],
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
                Some(MailAccount),
            ],
        ),
        (
            "lowered account",
            Some(99),
            None,
            false,
            [
                Some(MailAccount),
                Some(MailAccount),
                Some(MailAccount),
                None,
                Some(MailAccount),
                Some(MailAccount),
            ],
        ),
        ("expired upload", Some(200), Some(200), false, [None; 6]),
        ("unlimited", None, None, false, [None; 6]),
        ("shared object", Some(200), Some(100), true, [None; 6]),
    ];
    for (name, mail_account, instance_limit, shared, expected) in cases {
        let limits = StorageLimits {
            mail_account,
            instance: instance_limit,
        };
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
            assert_write(name, write, limits, shared, expected).await?;
        }
        for check_only in [true, false] {
            assert_submission(name, limits, shared, check_only, expected[5]).await?;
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
    let instance = InstanceId::from_u128(1);
    let address = "mail@example.test".parse()?;
    db.provision_mail_account(
        instance,
        None,
        &address,
        "hash",
        haku_storage::ExistingPassword::Keep,
    )
    .await?;
    let account = db
        .mail_account_credential(instance, &address)
        .await?
        .ok_or("account exists")?
        .id;
    let seed = db
        .deliver_message(instance, &address, &message(1, 1), StorageLimits::default())
        .await?
        .ok_or("seed delivered")?;
    seed_upload_for_case(name, &db, instance, &account).await?;
    let candidate = message(2, if shared { 1 } else { 2 });
    let outcome = match write {
        Write::Delivery => deliver_and_retry(&db, instance, &address, &candidate, limits).await?,
        Write::Append => append(&db, instance, &account, candidate, limits).await?,
        Write::Copy => {
            copy(
                &db,
                instance,
                &account,
                seed.uid,
                candidate.message.id,
                limits,
            )
            .await?
        }
        Write::Upload => upload(&db, instance, &account, &candidate, limits).await?,
        Write::Import => import_one(&db, instance, &account, candidate, limits).await?,
    };
    assert_eq!(outcome, expected, "{name}: {write:?}");
    assert_usage(
        &db,
        instance,
        &address,
        expected_usage(write, shared, expected),
    )
    .await
}

async fn assert_usage(
    db: &InstanceDatabases,
    instance: InstanceId,
    address: &EmailAddress,
    expected: (u64, u64),
) -> Result<(), Box<dyn std::error::Error>> {
    assert_eq!(
        (
            db.mail_account_storage_usage(instance, address).await?,
            db.instance_storage_usage(instance, NOW).await?,
        ),
        (Some(expected.0), expected.1),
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
    candidate: &MessageDelivery,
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
                    &MessageDelivery {
                        message: NewMessage {
                            id: MessageId::from_u128(3),
                            ..candidate.message.clone()
                        },
                        fingerprint: candidate.fingerprint.clone(),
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
        Err(error) if error.storage_quota_scope().is_some() => Ok(error.storage_quota_scope()),
        other => panic!("unexpected delivery outcome: {other:?}"),
    }
}

async fn append(
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
    candidate: MessageDelivery,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    let append = AppendMessage {
        message: candidate.message,
        deleted: false,
        keywords: Vec::new(),
    };
    Ok(
        match db
            .append_message(instance, account, "INBOX", &append, limits, NOW)
            .await?
        {
            AppendOutcome::Appended { .. } => None,
            AppendOutcome::OverStorageQuota(scope) => Some(scope),
            AppendOutcome::MailboxNotFound => panic!("INBOX exists"),
            AppendOutcome::MessageTooLarge => panic!("test message fits"),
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
                MessageTransfer {
                    source_mailbox_id: inbox.id,
                    destination_name: "INBOX",
                    uids: &[uid],
                    fallback_message_ids: &[new_id],
                },
                limits,
                NOW,
            )
            .await?
        {
            TransferOutcome::OverStorageQuota(scope) => Some(scope),
            TransferOutcome::Completed { source_uids, .. } if !source_uids.is_empty() => None,
            other @ (TransferOutcome::Completed { .. }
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
    candidate: &MessageDelivery,
    limits: StorageLimits,
) -> Result<Option<StorageQuotaScope>, Box<dyn std::error::Error>> {
    match db
        .record_upload(
            instance,
            account,
            NewUpload {
                blob_id: &candidate.message.message_object,
                size: 100,
                media_type: "message/rfc822",
                uploaded_at: NOW,
            },
            limits,
        )
        .await
    {
        Ok(()) => Ok(None),
        Err(error) if error.storage_quota_scope().is_some() => Ok(error.storage_quota_scope()),
        Err(error) => Err(error.into()),
    }
}

async fn import_one(
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
    candidate: MessageDelivery,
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
            &[import_input("one", candidate, inbox.id)],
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
        let instance = InstanceId::from_u128(1);
        let address = "mail@example.test".parse()?;
        db.provision_mail_account(
            instance,
            None,
            &address,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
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
                    import_input("one", message(1, 1), inbox.id),
                    import_input("two", message(2, 1), inbox.id),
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
    shared: bool,
    check_only: bool,
    expected: Option<StorageQuotaScope>,
) -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let db = InstanceDatabases::new(dir.path().to_owned());
    let instance = InstanceId::from_u128(1);
    let address: EmailAddress = "mail@example.test".parse()?;
    db.provision_mail_account(
        instance,
        None,
        &address,
        "hash",
        haku_storage::ExistingPassword::Keep,
    )
    .await?;
    let account = db
        .mail_account_credential(instance, &address)
        .await?
        .ok_or("account exists")?
        .id;
    db.deliver_message(instance, &address, &message(1, 1), StorageLimits::default())
        .await?
        .ok_or("seed delivered")?;
    let recipients = ["recipient@example.net".parse()?];
    seed_upload_for_case(name, &db, instance, &account).await?;
    let object = message(2, if shared { 1 } else { 2 })
        .message
        .message_object;
    let submission = NewSubmission {
        id: SubmissionId::from_u128(2),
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
        SubmissionStorageCheck::new(instance, &account, limits, NOW)
            .check(
                &db,
                &object,
                submission.message_size,
                submission.sent_copy_size,
            )
            .await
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
        Err(RecordSubmissionError::OverStorageQuota(scope)) => Some(scope),
        Err(error) => return Err(error.into()),
    };
    assert_eq!(outcome, expected, "{name}: check only {check_only}");
    let recorded = !check_only && expected.is_none();
    assert_eq!(
        db.instance_storage_usage(instance, NOW).await?,
        if recorded && !shared { 200 } else { 100 },
        "{name}: check only {check_only}",
    );
    Ok(())
}

fn import_input(
    creation_id: &str,
    delivery: MessageDelivery,
    mailbox_id: MailboxId,
) -> ImportEmailInput {
    ImportEmailInput {
        message: delivery.message,
        creation_id: creation_id.to_owned(),
        mailbox_ids: vec![mailbox_id.to_string()],
        keywords: Vec::new(),
    }
}

async fn seed_upload_for_case(
    name: &str,
    db: &InstanceDatabases,
    instance: InstanceId,
    account: &MailAccountId,
) -> Result<(), Box<dyn std::error::Error>> {
    if name != "expired upload" {
        return Ok(());
    }
    db.record_upload(
        instance,
        account,
        NewUpload {
            blob_id: &message(3, 3).message.message_object,
            size: 100,
            media_type: "message/rfc822",
            uploaded_at: NOW - UPLOAD_RETENTION_SECONDS,
        },
        StorageLimits::default(),
    )
    .await?;
    Ok(())
}

#[tokio::test]
async fn submission_preflight_counts_only_admitted_additions()
-> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let db = InstanceDatabases::new(dir.path().to_owned());
    let instance = InstanceId::from_u128(1);
    let address = "mail@example.test".parse()?;
    db.provision_mail_account(
        instance,
        None,
        &address,
        "hash",
        haku_storage::ExistingPassword::Keep,
    )
    .await?;
    let account = db
        .mail_account_credential(instance, &address)
        .await?
        .ok_or("account exists")?
        .id;
    let mut batch = SubmissionStorageCheck::new(
        instance,
        &account,
        StorageLimits {
            mail_account: Some(200),
            instance: Some(100),
        },
        NOW,
    );
    let first = message(1, 1).message.message_object;
    let other = message(2, 2).message.message_object;

    batch.check(&db, &first, 100, 100).await?;
    assert!(matches!(
        batch.check(&db, &other, 100, 100).await,
        Err(RecordSubmissionError::OverStorageQuota(Instance))
    ));
    batch.check(&db, &first, 100, 100).await?;
    assert!(matches!(
        batch.check(&db, &other, 100, 1).await,
        Err(RecordSubmissionError::OverStorageQuota(MailAccount))
    ));
    Ok(())
}
