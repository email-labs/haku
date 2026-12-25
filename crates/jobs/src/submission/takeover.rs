//! Takes Jobs back from claims that expired, keeping what the interrupted attempt may have done.

use haku_id::{AttemptId, InstanceId, JobId, SubmissionId};
use sqlx::types::{Json, Text};

use super::{
    Checkpointed, DeliveryQueue,
    checkpoint::{PossibleHandoff, Release},
    lock_publication,
    next_step::{DeliveryState, RetryWindow},
};
use crate::claims::{JobRegistryError, now_sql, window_end_sql};

/// Limit registry work per pass so recovery cannot monopolize the queue.
const RECOVERY_BATCH: i64 = 32;

/// An expired claim's recipients, possible-handoff record and generation, then the scheduling
/// time and the end of the retry window in microseconds since the Unix epoch.
type ExpiredClaim = (
    Json<DeliveryState>,
    Option<Json<PossibleHandoff>>,
    i64,
    i64,
    i64,
);

/// A Job taken back from an expired claim.
#[derive(Debug)]
pub struct RecoveredJob {
    /// The Job that was delivering the Submission.
    pub job_id: JobId,
    /// The Submission the Job delivers.
    pub submission_id: SubmissionId,
    /// Instance that owns the Submission.
    pub instance_id: InstanceId,
    /// Generation of the claim that was interrupted.
    pub claim_generation: i64,
    /// The interrupted attempt, known only if it recorded a possible handoff.
    pub attempt_id: Option<AttemptId>,
    /// Recipients the unresolved record leaves possibly delivered.
    pub unconfirmed_recipients: usize,
    /// Whether the Job was scheduled again or had to be completed.
    pub saved: Checkpointed,
}

impl DeliveryQueue<'_> {
    /// Takes over Submissions whose claim expired, which fences the Worker that held them.
    ///
    /// An unresolved possible-handoff record leaves its recipients unconfirmed and backs off
    /// like a failed attempt. Without one the attempt cannot have delivered anything, so the
    /// Job is due at once.
    ///
    /// # Errors
    ///
    /// Returns a PostgreSQL error when a takeover cannot be confirmed.
    pub async fn recover(&self) -> Result<Vec<RecoveredJob>, JobRegistryError> {
        // Claims expire by the database clock, whatever time schedules the retries.
        let candidates: Vec<(Text<JobId>, Text<SubmissionId>, Text<InstanceId>)> = sqlx::query_as(
            "SELECT job_id, submission_id, instance_id FROM jobs
             WHERE submission_id IS NOT NULL AND format_version = 1
               AND completed_at IS NULL AND claim_expires_at <= clock_timestamp()
             ORDER BY claim_expires_at LIMIT $1",
        )
        .bind(RECOVERY_BATCH)
        .fetch_all(self.registry)
        .await?;
        let mut recovered = Vec::new();
        for (Text(job_id), Text(submission_id), Text(instance_id)) in candidates {
            if let Some(job) = self.take_over(job_id, submission_id, instance_id).await? {
                recovered.push(job);
            }
        }
        Ok(recovered)
    }

    async fn take_over(
        &self,
        job_id: JobId,
        submission_id: SubmissionId,
        instance_id: InstanceId,
    ) -> Result<Option<RecoveredJob>, JobRegistryError> {
        let mut tx = self.registry.begin().await?;
        lock_publication(&mut tx, instance_id).await?;
        // The holder may have renewed or checkpointed since the batch was read.
        let row: Option<ExpiredClaim> = sqlx::query_as(concat!(
            "SELECT recipients, possible_handoff, claim_generation,
                    (extract(epoch FROM ",
            now_sql!("$2"),
            ") * 1000000)::bigint,
                    (extract(epoch FROM ",
            window_end_sql!("$3"),
            ") * 1000000)::bigint
             FROM jobs
             WHERE job_id = $1 AND completed_at IS NULL AND claim_expires_at <= clock_timestamp()
             FOR UPDATE SKIP LOCKED"
        ))
        .bind(Text(job_id))
        .bind(self.now)
        .bind(self.policy.window.as_secs_f64())
        .fetch_optional(&mut *tx)
        .await?;
        let Some((Json(state), possible_handoff, claim_generation, now, window_end)) = row else {
            return Ok(None);
        };
        let handoff = possible_handoff.map(|Json(handoff)| handoff);
        let window = RetryWindow {
            now,
            end: window_end,
            policy: self.policy,
        };
        let (step, unconfirmed_recipients) = state.after_lost_claim(handoff.as_ref(), &window);
        let saved = self
            .save(&mut tx, (job_id, Release::Takeover), step, now)
            .await?;
        tx.commit().await?;
        Ok(Some(RecoveredJob {
            job_id,
            submission_id,
            instance_id,
            claim_generation,
            attempt_id: handoff.map(|handoff| handoff.attempt_id),
            unconfirmed_recipients,
            saved,
        }))
    }
}
