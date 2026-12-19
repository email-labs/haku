//! Durable acceptance of outbound Messages.
//!
//! [`submit_smtp`] accepts one SMTP Submission and [`Compute::submit_jmap`] one JMAP batch.

mod batch;
mod registry;

use std::{error::Error, sync::Arc};

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::State,
    http::{HeaderMap, StatusCode},
};
use haku_contract::{
    MailAccountAccess, RECEIVED_WITH_HEADER, SUBMISSION_ENVELOPE_HEADER, SmtpSubmission,
};
use haku_core::{
    email_address::EmailAddress,
    storage_quota::StorageLimits,
    submission::{SubmissionOutcome, SubmissionRejection, add_recipient, validate_sender},
};
use haku_id::{InstanceId, JobId, MailAccountId, SubmissionId};
use haku_protocol::{
    smtp::{TransmissionProtocol, received_header},
    submission::prepare_submission,
};
use haku_storage::{
    MessageObjectKey, NewSubmission, RecordSubmissionError, SubmissionQuota, SubmissionStorageCheck,
};
use tracing::Instrument as _;

pub(crate) use batch::{
    BatchError, CreateRefusal, JmapBatch, ReadCreateError, RequestedSubmission,
};

use crate::{
    Compute, delivery::received_at, dkim::signing::PreparedOutbound, message_index::MessageHeaders,
};

/// How often acceptance can retry after flag closure or a lost commit reply with no stored ID.
const WRITE_ATTEMPTS: usize = 4;

/// Authenticated sending address and clock shared by the acceptance stages.
struct SubmissionAccount<'a> {
    instance_id: InstanceId,
    mail_account_id: &'a MailAccountId,
    sender: &'a EmailAddress,
    now: i64,
    storage_limits: StorageLimits,
}

/// Cumulative storage and recipient admission for one JMAP create batch.
struct SubmissionBatch<'a> {
    quota: SubmissionQuota,
    recipients: usize,
    storage: SubmissionStorageCheck<'a>,
}

/// Durable prepared bytes and the canonical envelope recipient list.
struct StoredSubmission {
    id: SubmissionId,
    recipients: Vec<EmailAddress>,
    key: MessageObjectKey,
    message_size: i64,
    sent_copy_size: u64,
    has_8bit_body: bool,
    haku_dkim_signed: bool,
    original_message_id: Option<String>,
    original_subject: Option<String>,
}

impl StoredSubmission {
    fn record<'a>(&'a self, account: &'a SubmissionAccount<'_>) -> NewSubmission<'a> {
        NewSubmission {
            id: self.id,
            mail_account_id: account.mail_account_id,
            sender: account.sender,
            recipients: &self.recipients,
            message_object: &self.key,
            message_size: self.message_size,
            sent_copy_size: self.sent_copy_size,
            storage_limits: account.storage_limits,
            has_8bit_body: self.has_8bit_body,
            haku_dkim_signed: self.haku_dkim_signed,
            accepted_at: account.now,
            original_message_id: self.original_message_id.as_deref(),
            original_subject: self.original_subject.as_deref(),
        }
    }
}

/// Authenticated context and envelope candidates for one Submission.
struct SubmissionEnvelope<'a> {
    instance_id: InstanceId,
    mail_account_id: &'a MailAccountId,
    id: SubmissionId,
    sender: &'a str,
    recipients: &'a [EmailAddress],
}

/// Writes the acceptance events of one Mail Account.
struct AcceptanceLog<'a> {
    instance_id: InstanceId,
    mail_account_id: &'a MailAccountId,
}

impl AcceptanceLog<'_> {
    fn accepted(&self, id: SubmissionId) {
        tracing::info!(
            event = "submission.accepted",
            instance_id = %self.instance_id,
            mail_account_id = %self.mail_account_id,
            submission_id = %id,
            job_id = %JobId::for_submission(id),
            "accepted Submission"
        );
    }

    fn rejected(&self, id: SubmissionId, reason: &'static str) {
        tracing::info!(
            event = "submission.rejected",
            instance_id = %self.instance_id,
            mail_account_id = %self.mail_account_id,
            submission_id = %id,
            job_id = %JobId::for_submission(id),
            reason,
            "refused Submission"
        );
    }

    fn commit_unknown(&self) {
        tracing::warn!(
            event = "submission.commit_unknown",
            instance_id = %self.instance_id,
            mail_account_id = %self.mail_account_id,
            "Submission commit could not be determined"
        );
    }
}

/// Accepts one SMTP Submission that Edge received from an authenticated client.
pub(crate) async fn submit_smtp(
    State(compute): State<Arc<Compute>>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<SubmissionOutcome>, StatusCode> {
    let envelope: SmtpSubmission = headers
        .get(SUBMISSION_ENVELOPE_HEADER)
        .and_then(|value| serde_json::from_slice(value.as_bytes()).ok())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let protocol = headers
        .get(RECEIVED_WITH_HEADER)
        .and_then(|value| value.to_str().ok()?.parse().ok())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let MailAccountAccess {
        instance_id,
        mail_account_id,
    } = envelope.mail_account;
    let submission_id = envelope.submission_id;
    let span = tracing::info_span!(
        "submission",
        %instance_id,
        %mail_account_id,
        %submission_id,
        job_id = %JobId::for_submission(submission_id),
    );
    let outcome = async {
        let outcome = accept_smtp(
            &compute,
            instance_id,
            &mail_account_id,
            envelope,
            protocol,
            body,
        )
        .await;
        let log = AcceptanceLog {
            instance_id,
            mail_account_id: &mail_account_id,
        };
        match outcome {
            SubmissionOutcome::Accepted(id) => log.accepted(id),
            SubmissionOutcome::Rejected(reason) => log.rejected(submission_id, reason.as_str()),
            SubmissionOutcome::Unknown => log.commit_unknown(),
        }
        outcome
    }
    .instrument(span)
    .await;
    Ok(Json(outcome))
}

async fn accept_smtp(
    compute: &Compute,
    instance_id: InstanceId,
    mail_account_id: &MailAccountId,
    envelope: SmtpSubmission,
    protocol: TransmissionProtocol,
    body: Body,
) -> SubmissionOutcome {
    let result = async {
        let limit = usize::try_from(compute.max_message_size).unwrap_or(usize::MAX);
        let source = to_bytes(body, limit).await.map_err(|error| {
            if error
                .source()
                .is_some_and(<dyn Error>::is::<http_body_util::LengthLimitError>)
            {
                SubmissionRejection::TooLarge
            } else {
                dependency_failed("read_submission_body")
            }
        })?;
        let now = received_at().ok_or_else(|| dependency_failed("read_clock"))?;
        let trace = received_header(
            &envelope.helo,
            envelope.client_ip,
            &envelope.received_by,
            protocol,
            now,
        );
        let envelope = SubmissionEnvelope {
            instance_id,
            mail_account_id,
            id: envelope.submission_id,
            sender: &envelope.sender,
            recipients: &envelope.recipients,
        };
        compute
            .accept_submission(envelope, &source, &trace, now)
            .await
    }
    .await;
    result.unwrap_or_else(SubmissionOutcome::Rejected)
}

enum FlaggedWriteError {
    Flag(SubmissionRejection),
    Write(RecordSubmissionError),
    AttemptsExhausted,
}

impl Compute {
    /// Validates and stores a Submission, then signals the Outbox publisher.
    async fn accept_submission(
        &self,
        envelope: SubmissionEnvelope<'_>,
        source: &[u8],
        trace: &str,
        now: i64,
    ) -> Result<SubmissionOutcome, SubmissionRejection> {
        if u64::try_from(source.len()).unwrap_or(u64::MAX) > self.max_message_size {
            return Err(SubmissionRejection::TooLarge);
        }
        let SubmissionEnvelope {
            instance_id,
            mail_account_id,
            id,
            sender,
            recipients,
        } = envelope;
        if self
            .databases
            .submission_exists(instance_id, mail_account_id, id)
            .await
            .map_err(|error| storage_refusal(&error))?
        {
            self.outbox.submission_committed();
            return Ok(SubmissionOutcome::Accepted(id));
        }
        let mail_account = self
            .databases
            .submission_mail_account(instance_id, mail_account_id)
            .await
            .map_err(|error| storage_refusal(&error))?
            .ok_or(SubmissionRejection::ForbiddenMailFrom)?;
        validate_sender(sender, &mail_account)?;
        let mut distinct = Vec::new();
        for address in recipients {
            add_recipient(&mut distinct, address.as_str())?;
        }
        if distinct.is_empty() {
            return Err(SubmissionRejection::NoRecipients);
        }
        let account = SubmissionAccount {
            instance_id,
            mail_account_id,
            sender: &mail_account,
            now,
            storage_limits: self
                .storage_quotas
                .limits(instance_id, &mail_account)
                .await
                .map_err(|_status| SubmissionRejection::Unavailable)?,
        };
        let stored = self
            .prepare_and_store(&account, id, distinct, source, trace.as_bytes(), None)
            .await?;
        let submission = stored.record(&account);
        self.record_submission(instance_id, &submission, |version| {
            self.databases
                .record_submission(instance_id, &submission, version, self.sending_limits)
        })
        .await
    }

    /// Checks readiness and quota, then stores the final outbound copy of a Message.
    ///
    /// A JMAP batch provides its previously admitted creates and already stores its source Email.
    async fn prepare_and_store<'a>(
        &self,
        account: &SubmissionAccount<'a>,
        id: SubmissionId,
        recipients: Vec<EmailAddress>,
        source: &[u8],
        trace: &[u8],
        batch: Option<&mut SubmissionBatch<'a>>,
    ) -> Result<StoredSubmission, SubmissionRejection> {
        if u64::try_from(source.len()).unwrap_or(u64::MAX) > self.max_message_size {
            return Err(SubmissionRejection::TooLarge);
        }
        let domain = account.sender.domain();
        let prepared = prepare_submission(account.sender, source, trace)?;
        let connection =
            registry::connection_kind(&self.registry, account.instance_id, domain).await?;
        let checked = if let Some(batch) = batch.as_ref() {
            batch.quota.check(
                recipients.len().saturating_add(batch.recipients),
                self.sending_limits,
            )
        } else {
            self.databases
                .check_submission(
                    account.instance_id,
                    account.mail_account_id,
                    account.sender,
                    recipients.len(),
                    account.now,
                    self.sending_limits,
                )
                .await
        };
        checked.map_err(|error| storage_refusal(&error))?;

        let PreparedOutbound {
            bytes,
            has_8bit_body,
            haku_dkim_signed,
        } = self
            .prepare_outbound_message(
                account.instance_id,
                domain,
                source.len(),
                prepared,
                connection,
            )
            .await?;
        let message_size =
            i64::try_from(bytes.len()).map_err(|_overflow| SubmissionRejection::TooLarge)?;
        let original = MessageHeaders::parse(&bytes);
        let stored = StoredSubmission {
            id,
            recipients,
            key: MessageObjectKey::of(&bytes),
            message_size,
            sent_copy_size: if batch.is_none() {
                u64::try_from(source.len()).map_err(|_overflow| SubmissionRejection::TooLarge)?
            } else {
                0
            },
            has_8bit_body,
            haku_dkim_signed,
            original_message_id: original.message_id,
            original_subject: original.subject,
        };
        let mut storage = batch.as_ref().map_or_else(
            || {
                SubmissionStorageCheck::new(
                    account.instance_id,
                    account.mail_account_id,
                    account.storage_limits,
                    account.now,
                )
            },
            |batch| batch.storage.clone(),
        );
        storage
            .check(
                &self.databases,
                &stored.key,
                stored.message_size,
                stored.sent_copy_size,
            )
            .await
            .map_err(|error| storage_refusal(&error))?;
        self.message_storage
            .put(account.instance_id, &bytes)
            .await
            .map_err(|_cause| dependency_failed("store_message_object"))?;
        if let Some(batch) = batch {
            batch.recipients += stored.recipients.len();
            batch.storage = storage;
        }
        Ok(stored)
    }

    async fn record_submission<F, Fut>(
        &self,
        instance_id: InstanceId,
        submission: &NewSubmission<'_>,
        write: F,
    ) -> Result<SubmissionOutcome, SubmissionRejection>
    where
        F: Fn(i64) -> Fut + Send,
        Fut: Future<Output = Result<(), RecordSubmissionError>> + Send,
    {
        let recover = || async {
            self.databases
                .submission_exists(instance_id, submission.mail_account_id, submission.id)
                .await
                .map(|exists| exists.then_some(()))
        };
        let result = self
            .flagged_write(instance_id, submission.sender.domain(), write, recover)
            .await;
        match result {
            Ok(Some(())) => Ok(SubmissionOutcome::Accepted(submission.id)),
            Ok(None) => Ok(SubmissionOutcome::Unknown),
            Err(FlaggedWriteError::Flag(reason)) => Err(reason),
            Err(FlaggedWriteError::Write(error)) => Err(storage_refusal(&error)),
            Err(FlaggedWriteError::AttemptsExhausted) => {
                Err(dependency_failed("record_submission"))
            }
        }
    }

    /// Runs one guarded write with closed-flag and lost-commit recovery.
    ///
    /// None means the commit could not be determined. A fresh flag or write
    /// is safe only when the previous attempt is known to have committed nothing.
    async fn flagged_write<T, W, WF, R, RF>(
        &self,
        instance_id: InstanceId,
        domain: &str,
        write: W,
        recover: R,
    ) -> Result<Option<T>, FlaggedWriteError>
    where
        W: Fn(i64) -> WF,
        WF: Future<Output = Result<T, RecordSubmissionError>>,
        R: Fn() -> RF,
        RF: Future<Output = Result<Option<T>, RecordSubmissionError>>,
    {
        let mut closed_through = 0;
        for _attempt in 0..WRITE_ATTEMPTS {
            let version = registry::flag(&self.registry, instance_id, domain, closed_through)
                .await
                .map_err(FlaggedWriteError::Flag)?;
            match write(version).await {
                Ok(result) => {
                    self.outbox.submission_committed();
                    return Ok(Some(result));
                }
                Err(RecordSubmissionError::ClosedFlag {
                    closed_through: closed,
                }) => {
                    closed_through = closed;
                }
                Err(RecordSubmissionError::Commit(_cause)) => match recover().await {
                    Ok(Some(result)) => {
                        self.outbox.submission_committed();
                        return Ok(Some(result));
                    }
                    Ok(None) => {}
                    Err(_cause) => return Ok(None),
                },
                Err(error) => return Err(FlaggedWriteError::Write(error)),
            }
        }
        Err(FlaggedWriteError::AttemptsExhausted)
    }
}

fn storage_refusal(error: &RecordSubmissionError) -> SubmissionRejection {
    match error {
        RecordSubmissionError::MailAccountChanged => SubmissionRejection::ForbiddenMailFrom,
        RecordSubmissionError::RateLimit => SubmissionRejection::RateLimit,
        RecordSubmissionError::OverStorageQuota(scope) => {
            SubmissionRejection::OverStorageQuota(*scope)
        }
        RecordSubmissionError::ClosedFlag { .. }
        | RecordSubmissionError::QuotaChanged
        | RecordSubmissionError::StateMismatch
        | RecordSubmissionError::Commit(_)
        | RecordSubmissionError::Database(_) => dependency_failed("access_submission_database"),
    }
}

fn dependency_failed(stage: &'static str) -> SubmissionRejection {
    tracing::warn!(
        event = "submission.dependency_failed",
        stage,
        "Submission dependency unavailable"
    );
    SubmissionRejection::Unavailable
}

#[cfg(test)]
pub(crate) mod tests;
