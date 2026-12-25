//! Saves what a claim did to its recipients, and ends Jobs whose retry window closed.

use std::time::Duration;

use haku_core::delivery::Outcome;
use haku_delivery::{DeliveryReason, RecipientOutcome};
use haku_id::{AttemptId, InstanceId, JobId, SubmissionId};
use haku_telemetry::redact::ReplyStage;
use serde::{Deserialize, Serialize};
use sqlx::{
    Postgres, Transaction,
    types::{Json, Text},
};

use super::{
    DeliveryClaim, DeliveryQueue, lock_publication,
    next_step::{Attempt, DeliveryState, NewState, NextStep, RetryWindow, time_after},
};
use crate::{
    claims::{JobRegistryError, now_sql, window_end_sql},
    progress::{Diagnostic, Observation},
};

/// Limit registry work per pass so expiry cannot monopolize the queue.
const EXPIRY_BATCH: i64 = 32;

/// A status Compute has not acknowledged, in a Job's `pending_compute_updates`.
#[derive(Serialize)]
struct PendingUpdate {
    version: u64,
    /// When to try again, in microseconds since the Unix epoch.
    retry_at: i64,
}

/// The `pending_compute_updates` value that asks for a version to be sent. A newer status carries
/// all of an older one, so it replaces whatever was still pending.
fn pending_update(version: u64) -> Json<[PendingUpdate; 1]> {
    Json([PendingUpdate {
        version,
        retry_at: 0,
    }])
}

/// The result of one claim of a Submission.
#[derive(Debug)]
pub enum AttemptOutcome {
    /// The adapter's outcome for each claimed recipient, in claim order.
    Recipients(Vec<RecipientOutcome>),
    /// Worker could not run the exchange, which fails every claimed recipient for now.
    Failed {
        /// Stage where the failure occurred.
        stage: ReplyStage,
        /// Machine-readable diagnostic that contains no provider or envelope text.
        reason: &'static str,
    },
    /// The batch could not start because its connection was not ready.
    DeferredNotReady {
        /// Stable readiness reason for this deferral.
        reason: &'static str,
    },
    /// Worker could not confirm the sender Domain still belonged to the Instance.
    DomainCheckFailed {
        /// When ownership was checked.
        stage: ReplyStage,
        /// Why the check blocked delivery.
        failure: DomainCheckFailure,
        /// Any exchange results in claim order. Confirmed rejections still apply.
        outcomes: Vec<RecipientOutcome>,
    },
    /// The Relay was at capacity and guaranteed it started no attempt.
    RelaySaturated,
}

/// Why an ownership check stopped a batch or denied handoff.
#[derive(Clone, Copy, Debug)]
pub enum DomainCheckFailure {
    /// The Registry confirmed the Instance no longer owns the Domain.
    OwnershipLost,
    /// The Registry could not confirm whether the Instance still owns the Domain.
    RegistryUnavailable,
}

impl DomainCheckFailure {
    /// The machine-readable reason sent to Compute and written to diagnostics.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OwnershipLost => "domain_ownership_changed",
            Self::RegistryUnavailable => "registry_unavailable",
        }
    }
}

impl AttemptOutcome {
    /// Whether an adapter outcome puts at least one recipient past the handoff boundary.
    #[must_use]
    pub fn has_handoff_result(&self) -> bool {
        match self {
            Self::Recipients(outcomes) => outcomes.iter().any(|outcome| match outcome {
                RecipientOutcome::Accepted | RecipientOutcome::Unconfirmed(_) => true,
                RecipientOutcome::Temporary(failure) | RecipientOutcome::Permanent(failure) => {
                    failure.stage == ReplyStage::FinalReply
                        && failure.reason == DeliveryReason::Rejected
                }
            }),
            Self::Failed { .. }
            | Self::DeferredNotReady { .. }
            | Self::DomainCheckFailed { .. }
            | Self::RelaySaturated => false,
        }
    }

    pub(super) fn observation(&self, index: usize, claimed: usize) -> Observation {
        match self {
            // An adapter owes one outcome per recipient. Without that, none can be ruled out.
            Self::Recipients(outcomes) if outcomes.len() != claimed => Observation::LostReply(
                Diagnostic::at(ReplyStage::FinalReply, "invalid_delivery_result"),
            ),
            Self::Recipients(outcomes) => match outcomes[index].clone() {
                RecipientOutcome::Accepted => Observation::Accepted,
                RecipientOutcome::Temporary(failure) => {
                    Observation::TemporaryFailure(failure.into())
                }
                RecipientOutcome::Permanent(failure) => {
                    Observation::PermanentFailure(failure.into())
                }
                RecipientOutcome::Unconfirmed(failure) => Observation::LostReply(failure.into()),
            },
            Self::Failed { stage, reason } => {
                Observation::TemporaryFailure(Diagnostic::at(*stage, reason))
            }
            Self::DeferredNotReady { reason } => Observation::NotReady(Diagnostic {
                reason: Some((*reason).to_owned()),
                ..Diagnostic::default()
            }),
            Self::DomainCheckFailed {
                stage,
                failure,
                outcomes,
            } => {
                if outcomes.len() == claimed
                    && let RecipientOutcome::Permanent(rejection) = &outcomes[index]
                {
                    return Observation::PermanentFailure(rejection.clone().into());
                }
                let diagnostic = Diagnostic::at(*stage, failure.as_str());
                match failure {
                    DomainCheckFailure::OwnershipLost => Observation::PermanentFailure(diagnostic),
                    DomainCheckFailure::RegistryUnavailable => Observation::NotReady(diagnostic),
                }
            }
            Self::RelaySaturated => Observation::RelaySaturated,
        }
    }
}

/// What saving an outcome did to the Job.
#[derive(Debug)]
pub enum Checkpointed {
    /// Recipients remain, and the Job is due again.
    Scheduled(Retry),
    /// Every recipient has a final outcome.
    Completed(Completion),
    /// An earlier call saved this attempt and its reply was lost.
    Repeated,
}

/// When a Job with remaining recipients is tried again.
#[derive(Debug)]
pub struct Retry {
    /// UTC time the Job is due.
    pub next_retry_at: String,
    /// Wait from the checkpoint to that time.
    pub retry_delay: Duration,
    /// UTC end of the retry window.
    pub expires_at: String,
    /// Age of the Submission at the checkpoint.
    pub queue_age_ms: i64,
    /// Recipients the next attempt carries.
    pub eligible_recipients: usize,
}

/// The final outcome counts of a completed Job.
#[derive(Debug)]
pub struct Completion {
    /// Recipients the remote server accepted.
    pub accepted_by_remote: usize,
    /// Recipients that failed for certain.
    pub confirmed_failed: usize,
    /// Recipients the retry window ran out for.
    pub retry_exhausted: usize,
    /// Recipients that may have the Message.
    pub unconfirmed: usize,
    /// Age of the Submission at completion.
    pub queue_age_ms: i64,
}

/// A Job the retry window closed while no Worker held it.
#[derive(Debug)]
pub struct ExpiredJob {
    /// The Job that was delivering the Submission.
    pub job_id: JobId,
    /// The Submission the Job delivers.
    pub submission_id: SubmissionId,
    /// Instance that owns the Submission.
    pub instance_id: InstanceId,
    /// The final outcome counts.
    pub completion: Completion,
}

/// How a Job releases its claim and whether it fences an interrupted generation.
pub(super) enum Release {
    Checkpoint(AttemptId),
    Takeover,
    Expiry,
}

impl Release {
    fn attempt_id(&self) -> Option<AttemptId> {
        match self {
            Self::Checkpoint(id) => Some(*id),
            Self::Takeover | Self::Expiry => None,
        }
    }

    fn generation_increment(&self) -> i64 {
        i64::from(matches!(self, Self::Takeover))
    }
}

impl DeliveryQueue<'_> {
    /// Saves recipient progress, then schedules the retry or completes the Job, and releases the
    /// claim. After expiry only a recorded handoff's result can be saved by the same generation.
    ///
    /// Returns `None` when the result cannot be saved under this claim or confirms a recipient
    /// that has no possible-handoff record.
    ///
    /// # Errors
    ///
    /// Returns a PostgreSQL error when the checkpoint cannot be confirmed.
    pub async fn checkpoint(
        &self,
        claim: &DeliveryClaim,
        outcome: &AttemptOutcome,
    ) -> Result<Option<Checkpointed>, JobRegistryError> {
        let mut tx = self.registry.begin().await?;
        // A publish snapshot that predates a tombstone must see the active Job.
        // Sharing the publication lock keeps this true even if diagnostics are pruned.
        lock_publication(&mut tx, claim.instance_id).await?;
        if !self.lock_claim(&mut tx, claim).await? {
            tx.rollback().await?;
            return Ok(self
                .checkpointed(claim)
                .await?
                .then_some(Checkpointed::Repeated));
        }
        let (handoff, live, now, window_end): (Option<Json<PossibleHandoff>>, bool, i64, i64) =
            sqlx::query_as(concat!(
                "SELECT possible_handoff, claim_expires_at > clock_timestamp(),
                        (extract(epoch FROM ",
                now_sql!("$2"),
                ") * 1000000)::bigint,
                        (extract(epoch FROM ",
                window_end_sql!("$3"),
                ") * 1000000)::bigint FROM jobs WHERE job_id = $1"
            ))
            .bind(Text(claim.job_id))
            .bind(self.now)
            .bind(self.policy.window.as_secs_f64())
            .fetch_one(&mut *tx)
            .await?;
        let handoff = handoff
            .map(|Json(handoff)| handoff)
            .filter(|handoff| handoff.attempt_id == claim.attempt_id);
        let settled_handoff = handoff.is_some() && outcome.has_handoff_result();
        if !live && !settled_handoff {
            return Ok(None);
        }
        let recorded = handoff.map_or_else(Vec::new, |handoff| handoff.recipients);
        // No server can have accepted bytes that were never allowed out.
        let unrecorded_acceptance =
            claim
                .positions
                .iter()
                .zip(claim.assess(outcome))
                .any(|(position, progress)| {
                    progress.outcome == Outcome::AcceptedByRemote && !recorded.contains(position)
                });
        if unrecorded_acceptance {
            return Ok(None);
        }
        let attempt = Attempt {
            positions: &claim.positions,
            relay_batch: claim.relay_batch,
            outcome,
        };
        let window = RetryWindow {
            now,
            end: window_end,
            policy: self.policy,
        };
        let step = claim.state.clone().after_attempt(&attempt, &window);
        let release = Release::Checkpoint(claim.attempt_id);
        let saved = self
            .save(&mut tx, (claim.job_id, release), step, now)
            .await?;
        tx.commit().await?;
        Ok(Some(saved))
    }

    /// Ends Jobs whose retry window closed while no Worker held them.
    ///
    /// # Errors
    ///
    /// Returns a PostgreSQL error when expiry cannot be confirmed.
    pub async fn expire(&self) -> Result<Vec<ExpiredJob>, JobRegistryError> {
        // Regardless of due_at: an Administrator can shorten the window under a scheduled Job.
        let candidates: Vec<(Text<JobId>, Text<SubmissionId>, Text<InstanceId>)> =
            sqlx::query_as(concat!(
                "SELECT job_id, submission_id, instance_id FROM jobs
             WHERE submission_id IS NOT NULL AND format_version = 1
               AND completed_at IS NULL AND claimed_by IS NULL
               AND ",
                window_end_sql!("$2"),
                " <= ",
                now_sql!("$1"),
                "
             ORDER BY due_at LIMIT $3"
            ))
            .bind(self.now)
            .bind(self.policy.window.as_secs_f64())
            .bind(EXPIRY_BATCH)
            .fetch_all(self.registry)
            .await?;
        let mut expired = Vec::new();
        for (Text(job_id), Text(submission_id), Text(instance_id)) in candidates {
            if let Some(completion) = self.expire_job(job_id, instance_id).await? {
                expired.push(ExpiredJob {
                    job_id,
                    submission_id,
                    instance_id,
                    completion,
                });
            }
        }
        Ok(expired)
    }

    async fn expire_job(
        &self,
        job_id: JobId,
        instance_id: InstanceId,
    ) -> Result<Option<Completion>, JobRegistryError> {
        let mut tx = self.registry.begin().await?;
        lock_publication(&mut tx, instance_id).await?;
        // Another Worker may have claimed or closed it since the batch was read.
        let state: Option<Json<DeliveryState>> = sqlx::query_scalar(concat!(
            "SELECT recipients FROM jobs
             WHERE job_id = $1 AND completed_at IS NULL AND claimed_by IS NULL
               AND ",
            window_end_sql!("$3"),
            " <= ",
            now_sql!("$2"),
            "
             FOR UPDATE SKIP LOCKED"
        ))
        .bind(Text(job_id))
        .bind(self.now)
        .bind(self.policy.window.as_secs_f64())
        .fetch_optional(&mut *tx)
        .await?;
        let Some(Json(state)) = state else {
            return Ok(None);
        };
        let new = state.after_window_closed();
        let completion = self
            .complete(&mut tx, (job_id, Release::Expiry), new)
            .await?;
        tx.commit().await?;
        Ok(Some(completion))
    }

    async fn checkpointed(&self, claim: &DeliveryClaim) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM jobs WHERE job_id = $1 AND checkpointed_attempt_id = $2)",
        )
        .bind(Text(claim.job_id))
        .bind(Text(claim.attempt_id))
        .fetch_one(self.registry)
        .await
    }

    /// Completes the Job or schedules it from the given time, whichever was decided.
    pub(super) async fn save(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        job: (JobId, Release),
        step: NextStep,
        now: i64,
    ) -> Result<Checkpointed, sqlx::Error> {
        Ok(match step {
            NextStep::Complete(new) => Checkpointed::Completed(self.complete(tx, job, new).await?),
            NextStep::Schedule(new, delay) => {
                Checkpointed::Scheduled(self.schedule(tx, job, new, now, delay).await?)
            }
        })
    }

    async fn schedule(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        (job_id, release): (JobId, Release),
        NewState {
            state,
            publish_version,
        }: NewState,
        now: i64,
        delay: Duration,
    ) -> Result<Retry, sqlx::Error> {
        let eligible_recipients = state.eligible().len();
        let due = time_after(now, delay);
        let (next_retry_at, expires_at, queue_age_ms): (String, String, i64) = sqlx::query_as(
            "UPDATE jobs SET checkpointed_attempt_id = coalesce($2, checkpointed_attempt_id),
                 possible_handoff = NULL,
                 claimed_by = NULL, claim_expires_at = NULL, recipients = $3,
                 pending_compute_updates = coalesce($7, pending_compute_updates),
                 claim_generation = claim_generation + $8,
                 due_at = 'epoch'::timestamptz + $4::bigint * interval '1 microsecond'
             WHERE job_id = $1
             RETURNING to_char(due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                       to_char(LEAST(expires_at,
                           created_at + make_interval(secs => $5::double precision))
                           AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                       GREATEST(0, (extract(epoch FROM 'epoch'::timestamptz
                           + $6::bigint * interval '1 microsecond' - created_at) * 1000)::bigint)",
        )
        .bind(Text(job_id))
        .bind(release.attempt_id().map(Text))
        .bind(Json(state))
        .bind(due)
        .bind(self.policy.window.as_secs_f64())
        .bind(now)
        .bind(publish_version.map(pending_update))
        .bind(release.generation_increment())
        .fetch_one(&mut **tx)
        .await?;
        Ok(Retry {
            next_retry_at,
            retry_delay: delay,
            expires_at,
            queue_age_ms,
            eligible_recipients,
        })
    }

    /// Releases the Message Object and the addresses, and writes the Job ID tombstone.
    async fn complete(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        (job_id, release): (JobId, Release),
        NewState {
            mut state,
            publish_version,
        }: NewState,
    ) -> Result<Completion, sqlx::Error> {
        state.destination_domains = state
            .addresses
            .iter()
            .map(|address| {
                address
                    .rsplit_once('@')
                    .map_or("", |(_, domain)| domain)
                    .to_owned()
            })
            .collect();
        state.addresses.clear();
        state.retries.clear();
        let accepted_by_remote = state.count(Outcome::AcceptedByRemote);
        let confirmed_failed = state.count(Outcome::ConfirmedFailed);
        let retry_exhausted = state.count(Outcome::RetryExhausted);
        let unconfirmed = state.count(Outcome::Unconfirmed);
        let queue_age_ms = sqlx::query_scalar(
            "WITH finished AS (
                 UPDATE jobs SET completed_at = coalesce(
                         'epoch'::timestamptz + $4::bigint * interval '1 microsecond',
                         clock_timestamp()),
                     checkpointed_attempt_id = coalesce($2, checkpointed_attempt_id),
                     possible_handoff = NULL, claimed_by = NULL, claim_expires_at = NULL,
                     message_object = NULL, message_size = NULL, envelope_sender = NULL,
                     recipients = $3, claim_generation = claim_generation + $6,
                     pending_compute_updates = coalesce($5, pending_compute_updates)
                 WHERE job_id = $1
                 RETURNING job_id, instance_id, outbox_version, created_at, completed_at
             ), tombstone AS (
                 INSERT INTO completed_jobs (job_id, instance_id, outbox_version)
                 SELECT job_id, instance_id, outbox_version FROM finished
             )
             SELECT GREATEST(0, (extract(epoch FROM completed_at - created_at) * 1000)::bigint)
             FROM finished",
        )
        .bind(Text(job_id))
        .bind(release.attempt_id().map(Text))
        .bind(Json(state))
        .bind(self.now)
        .bind(publish_version.map(pending_update))
        .bind(release.generation_increment())
        .fetch_one(&mut **tx)
        .await?;
        Ok(Completion {
            accepted_by_remote,
            confirmed_failed,
            retry_exhausted,
            unconfirmed,
            queue_age_ms,
        })
    }
}

/// The record a Job keeps while the Message may be leaving for the recipients it names.
#[derive(Deserialize)]
pub(super) struct PossibleHandoff {
    pub(super) attempt_id: AttemptId,
    pub(super) recipients: Vec<usize>,
    #[serde(default)]
    pub(super) relay_batch: bool,
}
