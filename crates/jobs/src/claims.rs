//! Claim defaults, registry errors, locks and selection shared by all Job kinds.

use std::{borrow::Cow, num::NonZeroU32, time::Duration};

use haku_id::{InstanceId, JobId};
use sqlx::{Postgres, Transaction, types::Text};

/// Default live claim duration in seconds.
pub const CLAIM_SECONDS: u64 = 120;
/// Default registry cap on simultaneous live claims for one Instance.
///
/// `HAKU_WORKER_INSTANCE_CLAIM_LIMIT` overrides it.
pub const DEFAULT_INSTANCE_CLAIM_LIMIT: NonZeroU32 =
    NonZeroU32::new(4).expect("the default Instance claim limit is positive");

/// A registry operation could not be completed or confirmed.
#[derive(Debug, thiserror::Error)]
#[error("Job registry operation failed")]
pub struct JobRegistryError(#[from] sqlx::Error);

impl JobRegistryError {
    /// Returns only the PostgreSQL error code, without row contents or connection details.
    #[must_use]
    pub fn sqlstate(&self) -> Option<Cow<'_, str>> {
        self.0
            .as_database_error()
            .and_then(sqlx::error::DatabaseError::code)
    }
}

/// How many busy Instances one claim passes over before leaving the rest to the next poll.
pub(crate) const BUSY_INSTANCE_LIMIT: usize = 16;

/// Every Job allocator shares this per-Instance advisory lock namespace.
const INSTANCE_CLAIM_LOCK_NAMESPACE: i64 = 147;

pub(crate) enum JobKind {
    TestSend,
    Submission,
}

/// SQL for the current time: the injected time in microseconds (parameter `$p`) or the database
/// clock. Every query that decides eligibility builds it here so they cannot drift.
macro_rules! now_sql {
    ($p:literal) => {
        concat!(
            "coalesce('epoch'::timestamptz + ",
            $p,
            "::bigint * interval '1 microsecond', clock_timestamp())"
        )
    };
}

/// SQL for the end of a Job's retry window: the Job's own expiry or the Worker's window after
/// submission (parameter `$p`, in seconds), whichever is first.
macro_rules! window_end_sql {
    ($p:literal) => {
        concat!(
            "LEAST(expires_at, created_at + make_interval(secs => ",
            $p,
            "::double precision))"
        )
    };
}

pub(crate) use {now_sql, window_end_sql};

/// What decides whether a Job may start now. The default is the database clock and the Job's
/// own expiry. Claim expiry always follows the database clock.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Eligibility {
    /// An injected current time, in microseconds since the Unix epoch.
    pub(crate) now: Option<i64>,
    /// Seconds after submission when no further attempt may start.
    pub(crate) window: Option<f64>,
}

/// Picks a Job that looked eligible without locking it. This is only a hint: [`reserve`]
/// decides whether it can still be claimed.
pub(crate) async fn candidate(
    tx: &mut Transaction<'_, Postgres>,
    skipped: &[InstanceId],
    instance_limit: i64,
    kind: JobKind,
    eligibility: Eligibility,
) -> Result<Option<(JobId, InstanceId)>, sqlx::Error> {
    let skipped: Vec<String> = skipped.iter().map(ToString::to_string).collect();
    let picked: Option<(Text<JobId>, Text<InstanceId>)> = sqlx::query_as(concat!(
        "SELECT j.job_id, j.instance_id FROM jobs AS j
         WHERE (CASE WHEN $3 THEN j.test_id IS NOT NULL
                     ELSE j.submission_id IS NOT NULL AND j.format_version = 1 END)
           AND j.completed_at IS NULL AND j.claimed_by IS NULL
           AND j.due_at <= ",
        now_sql!("$4"),
        "
           AND ",
        window_end_sql!("$5"),
        " > ",
        now_sql!("$4"),
        "
           AND j.instance_id <> ALL($2)
           AND (SELECT count(*) FROM jobs AS live WHERE live.instance_id = j.instance_id
                 AND live.completed_at IS NULL AND live.claim_expires_at > clock_timestamp()) < $1
         ORDER BY j.due_at, j.job_id LIMIT 1"
    ))
    .bind(instance_limit)
    .bind(skipped)
    .bind(matches!(kind, JobKind::TestSend))
    .bind(eligibility.now)
    .bind(eligibility.window)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(picked.map(|(Text(job), Text(instance))| (job, instance)))
}

/// Locks a candidate for claiming. This check is authoritative: another transaction can hold,
/// defer, claim or complete the Job after [`candidate`] saw it, so every eligibility condition
/// of the row is checked again once both locks are held.
pub(crate) async fn reserve(
    tx: &mut Transaction<'_, Postgres>,
    job_id: JobId,
    instance: InstanceId,
    eligibility: Eligibility,
) -> Result<bool, sqlx::Error> {
    // All allocators for one Instance acquire this lock before the Job's row lock and
    // recount live claims with a fresh snapshot after locking.
    let locked: bool =
        sqlx::query_scalar("SELECT pg_try_advisory_xact_lock(hashtextextended($1, $2))")
            .bind(Text(instance))
            .bind(INSTANCE_CLAIM_LOCK_NAMESPACE)
            .fetch_one(&mut **tx)
            .await?;
    if !locked {
        return Ok(false);
    }
    Ok(sqlx::query(concat!(
        "SELECT job_id FROM jobs WHERE job_id = $1 AND claimed_by IS NULL
           AND completed_at IS NULL
           AND due_at <= ",
        now_sql!("$2"),
        "
           AND ",
        window_end_sql!("$3"),
        " > ",
        now_sql!("$2"),
        "
         FOR UPDATE SKIP LOCKED"
    ))
    .bind(Text(job_id))
    .bind(eligibility.now)
    .bind(eligibility.window)
    .fetch_optional(&mut **tx)
    .await?
    .is_some())
}

/// Shares the allocator's Instance lock before renewing under the Job row lock.
pub(crate) async fn lock_renewal(
    tx: &mut Transaction<'_, Postgres>,
    instance: InstanceId,
) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1, $2))")
        .bind(Text(instance))
        .bind(INSTANCE_CLAIM_LOCK_NAMESPACE)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Extends the Job's claim, and returns false once it has expired.
///
/// The caller holds the Job's row lock and has checked that the claim is its own.
pub(crate) async fn renew_claim(
    tx: &mut Transaction<'_, Postgres>,
    job_id: JobId,
) -> Result<bool, sqlx::Error> {
    Ok(sqlx::query(
        "UPDATE jobs SET claim_expires_at = clock_timestamp() + make_interval(secs => $2)
         WHERE job_id = $1 AND claim_expires_at > clock_timestamp()",
    )
    .bind(Text(job_id))
    .bind(claim_seconds())
    .execute(&mut **tx)
    .await?
    .rows_affected()
        == 1)
}

pub(crate) fn claim_seconds() -> f64 {
    Duration::from_secs(CLAIM_SECONDS).as_secs_f64()
}

pub(crate) async fn owns_domain(
    tx: &mut Transaction<'_, Postgres>,
    domain: &str,
    instance: InstanceId,
) -> Result<bool, sqlx::Error> {
    Ok(lock_domain(tx, domain).await? == Some(instance))
}

/// Locks the Domain's current owner without requiring write access to Domain routes.
pub(crate) async fn lock_domain(
    tx: &mut Transaction<'_, Postgres>,
    domain: &str,
) -> Result<Option<InstanceId>, sqlx::Error> {
    let owner: Option<Text<InstanceId>> = sqlx::query_scalar("SELECT lock_sending_domain($1)")
        .bind(domain)
        .fetch_one(&mut **tx)
        .await?;
    Ok(owner.map(|Text(owner)| owner))
}

#[cfg(test)]
mod tests {
    use sqlx::{AssertSqlSafe, types::Text};

    use super::{Eligibility, JobKind, candidate, reserve};
    use crate::test_registry::{
        MICROS_PER_SECOND, Result, WINDOW_SECONDS, insert_job, with_private_jobs,
    };

    #[tokio::test]
    async fn reserve_refuses_a_job_whose_retry_window_closed_after_selection() -> Result<()> {
        with_private_jobs(|registry| async move {
            let (job, instance) = insert_job(&registry, Some(0)).await?;
            // The injected clock reads the same instant in both steps except where the test
            // moves it across the window's end.
            let at = |seconds: u32| Eligibility {
                now: Some(i64::from(seconds) * MICROS_PER_SECOND),
                window: Some(f64::from(WINDOW_SECONDS)),
            };
            let mut tx = registry.begin().await?;
            let picked =
                candidate(&mut tx, &[], 1, JobKind::Submission, at(WINDOW_SECONDS - 1)).await?;
            assert_eq!(picked, Some((job, instance)), "selected inside the window");
            // The window closes between selection and locking: the Job is not claimed.
            assert!(
                !reserve(&mut tx, job, instance, at(WINDOW_SECONDS)).await?,
                "reserve is authoritative once the window has closed"
            );
            tx.rollback().await?;

            // The same Job is reservable while the window is still open.
            let mut tx = registry.begin().await?;
            assert!(reserve(&mut tx, job, instance, at(WINDOW_SECONDS - 1)).await?);
            tx.rollback().await?;
            Ok(())
        })
        .await
    }

    #[tokio::test]
    async fn reserve_refuses_a_candidate_that_stopped_being_eligible() -> Result<()> {
        with_private_jobs(|registry| async move {
            // What another Worker or the clock can commit between selection and locking.
            for change in [
                "due_at = 'infinity', claimed_by = NULL, claim_expires_at = NULL",
                "due_at = clock_timestamp() + interval '30 minutes'",
                "expires_at = clock_timestamp()",
                "created_at = clock_timestamp() - interval '2 hours'",
            ] {
                let (job, instance) = insert_job(&registry, None).await?;
                let eligibility = Eligibility {
                    now: None,
                    window: Some(f64::from(WINDOW_SECONDS)),
                };
                let mut tx = registry.begin().await?;
                let picked = candidate(&mut tx, &[], 1, JobKind::Submission, eligibility).await?;
                assert_eq!(picked, Some((job, instance)), "{change}");
                sqlx::query(AssertSqlSafe(format!(
                    "UPDATE jobs SET {change} WHERE job_id = $1"
                )))
                .bind(Text(job))
                .execute(&registry)
                .await?;
                assert!(
                    !reserve(&mut tx, job, instance, eligibility).await?,
                    "{change}"
                );
                tx.rollback().await?;
                sqlx::query("DELETE FROM jobs").execute(&registry).await?;
            }
            Ok(())
        })
        .await
    }
}
