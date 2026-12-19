//! Platform Registry operations for publishing committed Outbox entries.

use std::fmt;

use haku_core::email_address::EmailAddress;
use haku_id::{InstanceId, JobId, MailAccountId, SubmissionId};
use sqlx::{
    PgPool, Postgres, Transaction,
    types::{Json, Text},
};

use crate::{
    submission::{QUEUE_CHANNEL, lock_publication},
    test_send::JobRegistryError,
};

/// Reuses a Domain's open Outbox flag or opens a new version after the last closed version.
///
/// Returns `None` if the Domain does not route to the supplied Instance.
///
/// # Errors
///
/// Returns an error when the Registry cannot open the flag.
pub async fn open_flag(
    registry: &PgPool,
    instance_id: InstanceId,
    domain: &str,
    closed_through: i64,
) -> Result<Option<i64>, JobRegistryError> {
    // Allocate under the row lock so the publisher's conditional clear cannot clear a reopened flag,
    // even if it closed the old version in SQLite and has yet to clear it in PostgreSQL.
    Ok(sqlx::query_scalar(
        "INSERT INTO instance_outbox_flags AS flags (instance_id, flagged_at)
         SELECT instance_id, clock_timestamp() FROM domain_routes
         WHERE domain = $1 AND instance_id = $2
         ON CONFLICT (instance_id) DO UPDATE SET
             version = CASE WHEN flags.flagged_at IS NULL OR flags.version <= $3
                            THEN nextval('outbox_flag_version') ELSE flags.version END,
             flagged_at = CASE WHEN flags.flagged_at IS NULL OR flags.version <= $3
                               THEN clock_timestamp() ELSE flags.flagged_at END
         RETURNING version",
    )
    .bind(domain)
    .bind(Text(instance_id))
    .bind(closed_through)
    .fetch_optional(registry)
    .await?)
}

/// Lists open Outbox flags, oldest first, as Instance IDs and flag versions.
///
/// # Errors
///
/// Returns an error when the Registry cannot list the flags.
pub async fn open_flags(registry: &PgPool) -> Result<Vec<(InstanceId, i64)>, JobRegistryError> {
    let flags: Vec<(Text<InstanceId>, i64)> = sqlx::query_as(
        "SELECT instance_id, version FROM instance_outbox_flags
             WHERE flagged_at IS NOT NULL ORDER BY flagged_at, instance_id",
    )
    .fetch_all(registry)
    .await?;
    Ok(flags
        .into_iter()
        .map(|(Text(instance_id), version)| (instance_id, version))
        .collect())
}

/// Clears an Outbox flag after its version has been closed and drained in the Instance Database.
///
/// A newer version published concurrently keeps its flag open.
///
/// # Errors
///
/// Returns an error when the Registry cannot clear the flag.
pub async fn clear_flag(
    registry: &PgPool,
    instance_id: InstanceId,
    version: i64,
) -> Result<(), JobRegistryError> {
    sqlx::query(
        "UPDATE instance_outbox_flags SET flagged_at = NULL
             WHERE instance_id = $1 AND version = $2 AND flagged_at IS NOT NULL",
    )
    .bind(Text(instance_id))
    .bind(version)
    .execute(registry)
    .await?;
    Ok(())
}

/// A Submission Job from a committed Outbox entry.
pub struct OutboxJob<'a> {
    /// The Job that delivers the Submission.
    pub job_id: JobId,
    /// The Submission.
    pub submission_id: SubmissionId,
    /// The submitting Mail Account.
    pub mail_account_id: MailAccountId,
    /// The authenticated envelope sender.
    pub sender: EmailAddress,
    /// Recipients in envelope order, as stored by the Instance Outbox.
    pub recipients: &'a [String],
    /// The prepared Message Object key.
    pub message_object: &'a str,
    /// The exact octet length of the prepared Message.
    pub message_size: i64,
    /// Whether the prepared body requires 8BITMIME.
    pub requires_8bit_mime: bool,
    /// Whether Compute signed the exact bytes with Haku-managed DKIM.
    pub haku_dkim_signed: bool,
    /// Submission acceptance time in Unix seconds.
    pub accepted_at: i64,
    /// The flag under which the Submission committed.
    pub flag_version: i64,
}

impl fmt::Debug for OutboxJob<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("OutboxJob")
            .field("job_id", &self.job_id)
            .field("flag_version", &self.flag_version)
            .finish_non_exhaustive()
    }
}

/// A PostgreSQL failure at a specific stage of Outbox publication.
#[derive(Debug, thiserror::Error)]
#[error("{reason}")]
pub struct PublicationError {
    reason: &'static str,
    source: JobRegistryError,
}

impl PublicationError {
    fn new(reason: &'static str, source: impl Into<JobRegistryError>) -> Self {
        Self {
            reason,
            source: source.into(),
        }
    }

    /// Returns only the PostgreSQL error code, without row contents or connection details.
    #[must_use]
    pub fn sqlstate(&self) -> Option<std::borrow::Cow<'_, str>> {
        self.source.sqlstate()
    }
}

/// Publishes an Instance's Outbox batch, skipping previously published Jobs.
///
/// The publication lock orders inserts against completed Job tombstones. A notification
/// wakes Worker on commit if the batch added any Jobs.
///
/// # Errors
///
/// Returns an error when the batch cannot be published or confirmed.
pub async fn publish(
    registry: &PgPool,
    instance_id: InstanceId,
    jobs: &[OutboxJob<'_>],
    retry_window_seconds: i64,
) -> Result<(), PublicationError> {
    let mut tx = registry
        .begin()
        .await
        .map_err(|source| PublicationError::new("cannot start Outbox publication", source))?;
    lock_publication(&mut tx, instance_id)
        .await
        .map_err(|source| PublicationError::new("cannot lock Outbox publication", source))?;
    let mut queued = 0;
    for job in jobs {
        queued += enqueue(&mut tx, instance_id, job, retry_window_seconds)
            .await
            .map_err(|source| PublicationError::new("cannot enqueue the Outbox Job", source))?;
    }
    if queued > 0 {
        sqlx::query("SELECT pg_notify($1, $2)")
            .bind(QUEUE_CHANNEL)
            .bind(instance_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(|source| {
                PublicationError::new("cannot notify Workers of queued Jobs", source)
            })?;
    }
    tx.commit()
        .await
        .map_err(|source| PublicationError::new("cannot confirm Outbox publication", source))?;
    Ok(())
}

async fn enqueue(
    tx: &mut Transaction<'_, Postgres>,
    instance_id: InstanceId,
    job: &OutboxJob<'_>,
    retry_window_seconds: i64,
) -> Result<u64, JobRegistryError> {
    Ok(sqlx::query(
        "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, submission_id,
                           outbox_version, message_object, message_size, requires_8bit_mime,
                           envelope_sender, recipients, created_at, expires_at, haku_dkim_signed)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, jsonb_build_object('addresses', $11::jsonb),
                to_timestamp($12::bigint),
                to_timestamp($12::bigint) + make_interval(secs => $13::bigint), $14
         WHERE NOT EXISTS (SELECT 1 FROM completed_jobs WHERE job_id = $1)
         ON CONFLICT (job_id) DO NOTHING",
    )
    .bind(Text(job.job_id))
    .bind(Text(instance_id))
    .bind(job.sender.domain())
    .bind(Text(job.mail_account_id))
    .bind(Text(job.submission_id))
    .bind(job.flag_version)
    .bind(job.message_object)
    .bind(job.message_size)
    .bind(job.requires_8bit_mime)
    .bind(job.sender.as_str())
    .bind(Json(job.recipients))
    .bind(job.accepted_at)
    .bind(retry_window_seconds)
    .bind(job.haku_dkim_signed)
    .execute(&mut **tx)
    .await?
    .rows_affected())
}
