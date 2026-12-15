//! Storage Quota admission through the guarded Submission write.

use haku_storage::{
    InstanceDatabases, InstanceId, MessageStorage, NewSubmission, RecordSubmissionError,
    SendingLimits, SubmissionStorageLimits,
};
use uuid::Uuid;

#[tokio::test]
async fn submission_storage_is_checked_atomically_and_a_retry_keeps_one_charge()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_path_buf());
    let instance = InstanceId::from(Uuid::from_u128(1));
    let sender = "sender@example.test".parse()?;
    databases
        .create_mail_account(instance, &sender, "test-password-hash")
        .await?;
    let account = databases
        .mail_account_credential(instance, &sender)
        .await?
        .expect("provisioned Mail Account");
    let recipients = ["recipient@example.net".parse()?];
    let storage = MessageStorage::new(directory.path().join("messages"));
    let key = storage.put(instance, b"synthetic\r\n").await?;
    let first = NewSubmission {
        id: Uuid::from_u128(1).into(),
        mail_account_id: &account.id,
        sender: &sender,
        recipients: &recipients,
        message_object: &key,
        message_size: 11,
        storage_limits: SubmissionStorageLimits {
            mail_account: Some(11),
            instance: Some(11),
        },
        sent_copy_size: 11,
        has_8bit_body: false,
        haku_dkim_signed: false,
        accepted_at: 1,
        original_message_id: None,
        original_subject: None,
    };
    let other_key = storage.put(instance, b"other mail\n").await?;
    let second = NewSubmission {
        id: Uuid::from_u128(2).into(),
        message_object: &other_key,
        ..first
    };
    let recipient_limits = SendingLimits {
        mail_account: 2,
        instance: 2,
    };
    databases
        .record_submission(instance, &first, 1, recipient_limits)
        .await?;
    assert!(matches!(
        databases
            .record_submission(instance, &second, 1, recipient_limits)
            .await,
        Err(RecordSubmissionError::InstanceStorageFull)
    ));
    assert!(
        !databases
            .submission_exists(instance, &account.id, second.id)
            .await?
    );

    let mail_account_full = NewSubmission {
        storage_limits: SubmissionStorageLimits {
            mail_account: Some(10),
            instance: None,
        },
        ..second
    };
    assert!(matches!(
        databases
            .record_submission(instance, &mail_account_full, 1, recipient_limits)
            .await,
        Err(RecordSubmissionError::MailAccountStorageFull)
    ));
    let relowered = NewSubmission {
        storage_limits: SubmissionStorageLimits {
            mail_account: Some(0),
            instance: Some(0),
        },
        ..first
    };
    databases
        .record_submission(instance, &relowered, 1, recipient_limits)
        .await?;
    assert_eq!(databases.instance_storage_usage(instance).await?, 11);
    let shared = NewSubmission {
        message_object: &key,
        ..second
    };
    databases
        .record_submission(instance, &shared, 1, recipient_limits)
        .await?;
    assert_eq!(databases.instance_storage_usage(instance).await?, 11);
    Ok(())
}
