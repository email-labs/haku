//! Storage Quota admission through the guarded Submission write.

use haku_core::{
    delivery::{Outcome, RecipientDelivery},
    storage_quota::StorageLimits,
};
use haku_id::{InstanceId, SubmissionId};
use haku_storage::{
    InstanceDatabases, MessageStorage, NewSubmission, RecordSubmissionError, SendingLimits,
    StatusChange,
};

const NOW: i64 = 1_800_000_000;

#[tokio::test]
async fn submission_storage_is_checked_atomically_and_a_retry_keeps_one_charge()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_path_buf());
    let instance = InstanceId::from_u128(1);
    let sender = "sender@example.test".parse()?;
    databases
        .provision_mail_account(
            instance,
            None,
            &sender,
            "test-password-hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let account = databases
        .mail_account_credential(instance, &sender)
        .await?
        .expect("provisioned Mail Account");
    let recipients = ["recipient@example.net".parse()?];
    let storage = MessageStorage::new(directory.path().join("messages"));
    let key = storage.put(instance, b"synthetic\r\n").await?;
    let first = NewSubmission {
        id: SubmissionId::from_u128(1),
        mail_account_id: &account.id,
        sender: &sender,
        recipients: &recipients,
        message_object: &key,
        message_size: 11,
        storage_limits: StorageLimits {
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
        id: SubmissionId::from_u128(2),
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
        Err(RecordSubmissionError::OverStorageQuota(
            haku_core::storage_quota::StorageQuotaScope::Instance
        ))
    ));
    assert!(
        !databases
            .submission_exists(instance, &account.id, second.id)
            .await?
    );

    let mail_account_full = NewSubmission {
        storage_limits: StorageLimits {
            mail_account: Some(10),
            instance: None,
        },
        ..second
    };
    assert!(matches!(
        databases
            .record_submission(instance, &mail_account_full, 1, recipient_limits)
            .await,
        Err(RecordSubmissionError::OverStorageQuota(
            haku_core::storage_quota::StorageQuotaScope::MailAccount
        ))
    ));
    let relowered = NewSubmission {
        storage_limits: StorageLimits {
            mail_account: Some(0),
            instance: Some(0),
        },
        ..first
    };
    databases
        .record_submission(instance, &relowered, 1, recipient_limits)
        .await?;
    assert_eq!(databases.instance_storage_usage(instance, NOW).await?, 11);
    let shared = NewSubmission {
        message_object: &key,
        ..second
    };
    databases
        .record_submission(instance, &shared, 1, recipient_limits)
        .await?;
    assert_eq!(databases.instance_storage_usage(instance, NOW).await?, 11);
    Ok(())
}

/// One accepted Submission whose prepared Message Object has `SIZE` bytes.
struct Accepted {
    _directory: tempfile::TempDir,
    databases: InstanceDatabases,
    instance: InstanceId,
    submission_id: SubmissionId,
}

const SIZE: u64 = 11;

async fn accepted_submission() -> Result<Accepted, Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_path_buf());
    let instance = InstanceId::from_u128(1);
    let sender = "sender@example.test".parse()?;
    databases
        .provision_mail_account(
            instance,
            None,
            &sender,
            "test-password-hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let account = databases
        .mail_account_credential(instance, &sender)
        .await?
        .expect("provisioned Mail Account");
    let recipients = ["recipient@example.net".parse()?];
    let key = MessageStorage::new(directory.path().join("messages"))
        .put(instance, b"synthetic\r\n")
        .await?;
    let submission = NewSubmission {
        id: SubmissionId::from_u128(1),
        mail_account_id: &account.id,
        sender: &sender,
        recipients: &recipients,
        message_object: &key,
        message_size: 11,
        storage_limits: StorageLimits::default(),
        sent_copy_size: 0,
        has_8bit_body: false,
        haku_dkim_signed: false,
        accepted_at: 1,
        original_message_id: None,
        original_subject: None,
    };
    databases
        .record_submission(
            instance,
            &submission,
            1,
            SendingLimits {
                mail_account: 2,
                instance: 2,
            },
        )
        .await?;
    Ok(Accepted {
        _directory: directory,
        databases,
        instance,
        submission_id: SubmissionId::from_u128(1),
    })
}

impl Accepted {
    async fn usage(&self) -> Result<u64, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .instance_storage_usage(self.instance, NOW)
            .await?)
    }

    async fn acknowledge_outbox(&self) -> Result<(), Box<dyn std::error::Error>> {
        self.databases.close_outbox(self.instance, 1).await?;
        let batch = self.databases.outbox_batch(self.instance, 1).await?;
        let last = batch.last().expect("the Submission left an Outbox entry");
        self.databases
            .acknowledge_outbox(self.instance, last)
            .await?;
        Ok(())
    }

    async fn complete_delivery(&self) -> Result<(), Box<dyn std::error::Error>> {
        let delivery = RecipientDelivery {
            outcome: Outcome::AcceptedByRemote,
            terminal_reason: None,
            stage: None,
            reason: None,
            smtp_code: Some(250),
            enhanced_status: None,
            smtp_reply_summary: None,
        };
        self.databases
            .apply_submission_status(
                self.instance,
                self.submission_id,
                &StatusChange {
                    version: 1,
                    applied_at: NOW,
                    recipients: &[(0, delivery)],
                    notices: &[],
                },
            )
            .await?
            .expect("the Submission accepts a newer status");
        Ok(())
    }
}

#[tokio::test]
async fn usage_is_released_after_the_outbox_acknowledgement_and_delivery_completion()
-> Result<(), Box<dyn std::error::Error>> {
    let accepted = accepted_submission().await?;
    assert_eq!(accepted.usage().await?, SIZE);

    accepted.acknowledge_outbox().await?;
    assert_eq!(
        accepted.usage().await?,
        SIZE,
        "the pending Submission still refers to the Message Object"
    );

    accepted.complete_delivery().await?;
    assert_eq!(accepted.usage().await?, 0);
    Ok(())
}

#[tokio::test]
async fn usage_is_held_by_an_unacknowledged_outbox_entry_after_delivery_completes()
-> Result<(), Box<dyn std::error::Error>> {
    let accepted = accepted_submission().await?;

    accepted.complete_delivery().await?;
    assert_eq!(
        accepted.usage().await?,
        SIZE,
        "the Outbox entry still refers to the Message Object"
    );

    accepted.acknowledge_outbox().await?;
    assert_eq!(accepted.usage().await?, 0);
    Ok(())
}
