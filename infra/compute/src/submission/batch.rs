//! Acceptance of one JMAP `EmailSubmission/set` batch.

use std::collections::BTreeMap;

use haku_core::{email_address::EmailAddress, submission::SubmissionId};
use haku_storage::{
    InstanceDatabases, InstanceId, JmapSubmissionCommit, JmapSubmissionRow, MailAccountId,
    NewJmapSubmission, RecordSubmissionError, SubmissionGuard, SubmissionSource,
    SubmissionStorageCheck,
};
use serde_json::Value;

use super::{
    AcceptanceLog, FlaggedWriteError, StoredSubmission, SubmissionAccount, SubmissionBatch,
    SubmissionRejection,
};
use crate::{
    Compute,
    delivery::{new_uuid, received_at},
};

/// Maximum preflight attempts while concurrent Submissions change which creates fit.
const QUOTA_ATTEMPTS: usize = 4;

/// The creates of one `EmailSubmission/set` call by an authenticated Mail Account.
pub(crate) struct JmapBatch<'a> {
    pub(crate) instance_id: InstanceId,
    pub(crate) mail_account_id: &'a MailAccountId,
    /// Undecoded creates by creation ID. The map's order decides which ones fit the limits.
    pub(crate) creates: BTreeMap<String, Value>,
    /// The Mail Account state the client requires, if any.
    pub(crate) if_in_state: Option<u64>,
}

/// One decoded create, with the source Email's bytes.
pub(crate) struct RequestedSubmission {
    pub(crate) source: SubmissionSource,
    pub(crate) bytes: Vec<u8>,
    pub(crate) recipients: Vec<EmailAddress>,
}

/// Why one create was refused.
pub(crate) enum CreateRefusal {
    /// The sending rules that SMTP and JMAP share refused it.
    ///
    /// [`SubmissionRejection::Unavailable`] fails the whole batch instead.
    Rejected(SubmissionRejection),
    /// The JMAP request itself cannot be used.
    InvalidRequest {
        /// The `SetError` the client receives, which can name addresses.
        error: Value,
        /// The fixed reason code that is safe to log.
        reason: &'static str,
    },
}

impl CreateRefusal {
    fn reason(&self) -> &'static str {
        match self {
            Self::Rejected(reason) => reason.as_str(),
            Self::InvalidRequest { reason, .. } => reason,
        }
    }
}

/// Why a create could not be decoded.
pub(crate) enum ReadCreateError {
    /// Only this create is refused.
    Refused(CreateRefusal),
    /// The dependency at this stage failed, which fails the whole batch.
    Unavailable(&'static str),
}

/// Why a whole batch failed.
#[derive(Clone, Copy)]
pub(crate) enum BatchError {
    /// The Mail Account is no longer in the state the client requires.
    StateMismatch,
    /// The Mail Account no longer exists.
    MailAccountNotFound,
    /// The batch may or may not have committed.
    CommitUnknown,
    /// The dependency at this stage failed before anything committed.
    Unavailable(&'static str),
}

/// The settled result of a batch.
pub(crate) struct BatchOutcome {
    /// Mail Account state before and after the batch, equal when nothing was accepted.
    pub(crate) commit: JmapSubmissionCommit,
    /// Accepted Submissions by creation ID.
    pub(crate) accepted: Vec<(String, JmapSubmissionRow)>,
    /// Refusals by creation ID.
    pub(crate) refused: Vec<(String, CreateRefusal)>,
}

struct Candidate {
    creation_id: String,
    source: SubmissionSource,
    stored: StoredSubmission,
}

struct RefusedCreate {
    creation_id: String,
    id: SubmissionId,
    refusal: CreateRefusal,
}

#[derive(Default)]
struct PreparedCreates {
    candidates: Vec<Candidate>,
    refused: Vec<RefusedCreate>,
}

impl PreparedCreates {
    /// Files a refusal under its create, or fails the batch if a dependency was unavailable.
    fn refuse(
        &mut self,
        creation_id: String,
        id: SubmissionId,
        refusal: CreateRefusal,
    ) -> Result<(), BatchError> {
        if matches!(
            refusal,
            CreateRefusal::Rejected(SubmissionRejection::Unavailable)
        ) {
            return Err(BatchError::Unavailable("prepare_submission"));
        }
        self.refused.push(RefusedCreate {
            creation_id,
            id,
            refusal,
        });
        Ok(())
    }

    /// Logs every create and returns the outcome.
    ///
    /// Called once the batch is settled, so a quota recheck never logs a refusal twice.
    fn settle(self, account: &SubmissionAccount<'_>, commit: JmapSubmissionCommit) -> BatchOutcome {
        let log = AcceptanceLog {
            instance_id: account.instance_id,
            mail_account_id: account.mail_account_id,
        };
        let refused = self
            .refused
            .into_iter()
            .map(|refused| {
                log.rejected(refused.id, refused.refusal.reason());
                (refused.creation_id, refused.refusal)
            })
            .collect();
        let accepted = self
            .candidates
            .into_iter()
            .map(|candidate| {
                log.accepted(candidate.stored.id);
                let row = JmapSubmissionRow {
                    id: candidate.stored.id,
                    source: candidate.source,
                    accepted_at: account.now,
                    sender: account.sender.clone(),
                    recipients: candidate
                        .stored
                        .recipients
                        .into_iter()
                        .map(|recipient| (recipient, None))
                        .collect(),
                };
                (candidate.creation_id, row)
            })
            .collect();
        BatchOutcome {
            commit,
            accepted,
            refused,
        }
    }
}

enum CommitCreates {
    Committed(JmapSubmissionCommit),
    QuotaChanged,
    Refused(SubmissionRejection),
}

impl JmapBatch<'_> {
    /// The state to report when nothing is accepted, checked against `if_in_state`.
    pub(crate) async fn unchanged(
        &self,
        databases: &InstanceDatabases,
    ) -> Result<JmapSubmissionCommit, BatchError> {
        let (state, _) = databases
            .change_summary(self.instance_id, self.mail_account_id, None)
            .await
            .map_err(|_cause| BatchError::Unavailable("read_submission_state"))?;
        if self.if_in_state.is_some_and(|expected| state != expected) {
            return Err(BatchError::StateMismatch);
        }
        Ok(JmapSubmissionCommit {
            old_state: state,
            new_state: state,
        })
    }
}

impl Compute {
    /// Accepts every create that passes, in one commit, and signals the Outbox publisher.
    ///
    /// `read_create` decodes one create for the given sender. It runs again for every create
    /// when a concurrent Submission changes which ones fit.
    pub(crate) async fn submit_jmap<F, Fut>(
        &self,
        batch: &JmapBatch<'_>,
        read_create: F,
    ) -> Result<BatchOutcome, BatchError>
    where
        F: Fn(Value, EmailAddress) -> Fut,
        Fut: Future<Output = Result<RequestedSubmission, ReadCreateError>>,
    {
        batch.unchanged(&self.databases).await?;
        let sender = self
            .databases
            .submission_mail_account(batch.instance_id, batch.mail_account_id)
            .await
            .map_err(|_cause| BatchError::Unavailable("read_submission_identity"))?
            .ok_or(BatchError::MailAccountNotFound)?;
        let account = SubmissionAccount {
            instance_id: batch.instance_id,
            mail_account_id: batch.mail_account_id,
            sender: &sender,
            now: received_at().ok_or(BatchError::Unavailable("read_clock"))?,
            storage_limits: self
                .storage_quotas
                .limits(batch.instance_id, &sender)
                .await
                .map_err(|_status| BatchError::Unavailable("read_submission_storage_limits"))?,
        };
        for _attempt in 0..QUOTA_ATTEMPTS {
            let mut prepared = self.prepare_creates(&account, batch, &read_create).await?;
            if prepared.candidates.is_empty() {
                let unchanged = batch.unchanged(&self.databases).await?;
                return Ok(prepared.settle(&account, unchanged));
            }
            match self
                .commit_creates(&account, &prepared.candidates, batch.if_in_state)
                .await?
            {
                CommitCreates::Committed(commit) => return Ok(prepared.settle(&account, commit)),
                CommitCreates::QuotaChanged => {}
                CommitCreates::Refused(reason) => {
                    let unchanged = batch.unchanged(&self.databases).await?;
                    for candidate in std::mem::take(&mut prepared.candidates) {
                        prepared.refuse(
                            candidate.creation_id,
                            candidate.stored.id,
                            CreateRefusal::Rejected(reason),
                        )?;
                    }
                    return Ok(prepared.settle(&account, unchanged));
                }
            }
        }
        Err(BatchError::Unavailable("recheck_submission_quota"))
    }

    async fn prepare_creates<F, Fut>(
        &self,
        account: &SubmissionAccount<'_>,
        batch: &JmapBatch<'_>,
        read_create: &F,
    ) -> Result<PreparedCreates, BatchError>
    where
        F: Fn(Value, EmailAddress) -> Fut,
        Fut: Future<Output = Result<RequestedSubmission, ReadCreateError>>,
    {
        let quota = self
            .databases
            .submission_quota(
                account.instance_id,
                account.mail_account_id,
                account.sender,
                account.now,
            )
            .await
            .map_err(|_cause| BatchError::Unavailable("read_submission_quota"))?;
        let mut admitted = SubmissionBatch {
            quota,
            recipients: 0,
            storage: SubmissionStorageCheck::new(
                account.instance_id,
                account.mail_account_id,
                account.storage_limits,
                account.now,
            ),
        };
        let mut prepared = PreparedCreates::default();
        for (creation_id, create) in &batch.creates {
            let id = new_uuid()
                .map(SubmissionId::from)
                .map_err(|_status| BatchError::Unavailable("assign_submission_id"))?;
            let requested = match read_create(create.clone(), account.sender.clone()).await {
                Ok(requested) => requested,
                Err(ReadCreateError::Refused(refusal)) => {
                    prepared.refuse(creation_id.clone(), id, refusal)?;
                    continue;
                }
                Err(ReadCreateError::Unavailable(stage)) => {
                    return Err(BatchError::Unavailable(stage));
                }
            };
            match self
                .prepare_and_store(
                    account,
                    id,
                    requested.recipients,
                    &requested.bytes,
                    b"",
                    Some(&mut admitted),
                )
                .await
            {
                Ok(stored) => prepared.candidates.push(Candidate {
                    creation_id: creation_id.clone(),
                    source: requested.source,
                    stored,
                }),
                Err(reason) => {
                    prepared.refuse(creation_id.clone(), id, CreateRefusal::Rejected(reason))?;
                }
            }
        }
        Ok(prepared)
    }

    async fn commit_creates(
        &self,
        account: &SubmissionAccount<'_>,
        candidates: &[Candidate],
        if_in_state: Option<u64>,
    ) -> Result<CommitCreates, BatchError> {
        let guard = SubmissionGuard {
            limits: self.sending_limits,
            if_in_state,
        };
        let entries: Vec<_> = candidates
            .iter()
            .map(|candidate| NewJmapSubmission {
                submission: candidate.stored.record(account),
                source: candidate.source,
            })
            .collect();
        let ids: Vec<_> = entries.iter().map(|entry| entry.submission.id).collect();
        let outcome = self
            .flagged_write(
                account.instance_id,
                account.sender.domain(),
                |flag| {
                    self.databases.record_jmap_submissions(
                        account.instance_id,
                        account.mail_account_id,
                        &entries,
                        flag,
                        &guard,
                    )
                },
                || {
                    self.databases.recover_jmap_submissions(
                        account.instance_id,
                        account.mail_account_id,
                        &ids,
                    )
                },
            )
            .await;
        match outcome {
            Ok(Some(commit)) => Ok(CommitCreates::Committed(commit)),
            Ok(None) => {
                AcceptanceLog {
                    instance_id: account.instance_id,
                    mail_account_id: account.mail_account_id,
                }
                .commit_unknown();
                Err(BatchError::CommitUnknown)
            }
            Err(FlaggedWriteError::Flag(reason)) => Ok(CommitCreates::Refused(reason)),
            Err(FlaggedWriteError::Write(RecordSubmissionError::QuotaChanged)) => {
                Ok(CommitCreates::QuotaChanged)
            }
            Err(FlaggedWriteError::Write(RecordSubmissionError::MailAccountChanged)) => Ok(
                CommitCreates::Refused(SubmissionRejection::ForbiddenMailFrom),
            ),
            Err(FlaggedWriteError::Write(RecordSubmissionError::StateMismatch)) => {
                Err(BatchError::StateMismatch)
            }
            Err(
                FlaggedWriteError::Write(
                    RecordSubmissionError::ClosedFlag { .. }
                    | RecordSubmissionError::RateLimit
                    | RecordSubmissionError::OverStorageQuota(_)
                    | RecordSubmissionError::Database(_)
                    | RecordSubmissionError::Commit(_),
                )
                | FlaggedWriteError::AttemptsExhausted,
            ) => Err(BatchError::Unavailable("commit_submissions")),
        }
    }
}
