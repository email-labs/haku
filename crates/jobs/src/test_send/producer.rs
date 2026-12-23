//! Test Send reservation, enqueueing and Message Object release in the Platform Registry.

use std::fmt;

use haku_contract::PrepareTestSendRequest;
use haku_id::{InstanceId, JobId, MailAccountId, TestSendId};
use sqlx::{
    PgPool, Postgres, Transaction,
    types::{Json, Text},
};

use crate::{
    activation::ConnectionKind,
    claims::{JobRegistryError, lock_domain},
};

/// An unclaimed test should finish with a diagnostic even if Worker was offline for a long time.
const QUEUE_LIFETIME_SECONDS: i32 = 15 * 60;
/// The same Domain lock key is used by all Compute processes that enqueue Test Sends.
const TEST_SEND_LOCK_NAMESPACE: i64 = 148;

/// The outcome of claiming a Domain's Test Send slot.
#[derive(Debug)]
pub enum TestSendSlot<'a> {
    /// The Domain has no Test Send that would prevent a reservation.
    Available(AvailableSlot<'a>),
    /// The Domain has no owner.
    NoOwner,
    /// The Domain owner differs from the one requested.
    OwnershipChanged,
    /// This ID belongs to a different Domain or Instance.
    IdMismatch,
    /// An existing Test Send with this ID or an open Test Send for this Domain.
    Existing(TestSendId),
}

/// A Domain's Test Send slot, locked until this value is reserved or dropped.
pub struct AvailableSlot<'a> {
    tx: Transaction<'static, Postgres>,
    request: &'a PrepareTestSendRequest,
}

impl fmt::Debug for AvailableSlot<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("AvailableSlot")
            .field("test_id", &self.request.test_id)
            .finish_non_exhaustive()
    }
}

/// A reserved Test Send whose Job is not queued yet. Dropping it rolls the reservation back.
pub struct Reservation<'a> {
    slot: AvailableSlot<'a>,
    connection: ConnectionKind,
    timestamp: i64,
}

impl fmt::Debug for Reservation<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Reservation")
            .field("test_id", &self.slot.request.test_id)
            .field("connection", &self.connection)
            .finish_non_exhaustive()
    }
}

/// Locks a Domain's Test Send slot, then checks ownership and existing results.
///
/// # Errors
///
/// Returns an error when the Domain cannot be locked or the existing result cannot be read.
pub async fn lock_slot<'a>(
    registry: &PgPool,
    request: &'a PrepareTestSendRequest,
) -> Result<TestSendSlot<'a>, JobRegistryError> {
    let mut tx = registry.begin().await?;
    let domain = request.from.domain();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, $2))")
        .bind(domain)
        .bind(TEST_SEND_LOCK_NAMESPACE)
        .execute(&mut *tx)
        .await?;
    let Some(owner) = lock_domain(&mut tx, domain).await? else {
        return Ok(TestSendSlot::NoOwner);
    };
    if owner != request.expected_instance_id {
        return Ok(TestSendSlot::OwnershipChanged);
    }
    let existing = sqlx::query_as::<_, (Text<TestSendId>, Text<InstanceId>, String)>(
        "SELECT test_id, instance_id, domain FROM test_send_results
         WHERE test_id = $1 OR (domain = $2 AND state IN ('queued', 'running'))
         ORDER BY (test_id = $1) DESC LIMIT 1",
    )
    .bind(Text(request.test_id))
    .bind(domain)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((Text(id), Text(existing_owner), existing_domain)) = existing else {
        return Ok(TestSendSlot::Available(AvailableSlot { tx, request }));
    };
    if id == request.test_id && (existing_owner != owner || existing_domain != domain) {
        return Ok(TestSendSlot::IdMismatch);
    }
    Ok(TestSendSlot::Existing(id))
}

impl<'a> AvailableSlot<'a> {
    /// Reserves the slot using the requested Sending Connection's catalog snapshot.
    ///
    /// Returns `None` if the catalog does not have a supported connection with that name.
    ///
    /// # Errors
    ///
    /// Returns an error when the reservation cannot be inserted or the registry clock read.
    pub async fn reserve(mut self) -> Result<Option<Reservation<'a>>, JobRegistryError> {
        let inserted: Option<String> = sqlx::query_scalar(
            "INSERT INTO test_send_results (test_id, domain, instance_id, connection_name,
                        connection_kind, connection_settings, starting_activation_generation)
             SELECT $1, $2, $3, $4, (catalog.connections -> $4 ->> 'kind')::sending_connection_kind,
                    catalog.connections -> $4, a.activation_generation
             FROM sending_catalog AS catalog
             LEFT JOIN sending_activations AS a ON a.domain = $2 AND a.instance_id = $3
             WHERE catalog.connections -> $4 ->> 'kind' IN ('external_smtp', 'haku_relay')
             RETURNING connection_kind::text",
        )
        .bind(Text(self.request.test_id))
        .bind(self.request.from.domain())
        .bind(Text(self.request.expected_instance_id))
        .bind(&self.request.connection)
        .fetch_optional(&mut *self.tx)
        .await?;
        let Some(kind) = inserted else {
            return Ok(None);
        };
        let connection = ConnectionKind::from_registry(&kind)?;
        let timestamp = sqlx::query_scalar("SELECT extract(epoch FROM clock_timestamp())::bigint")
            .fetch_one(&mut *self.tx)
            .await?;
        Ok(Some(Reservation {
            slot: self,
            connection,
            timestamp,
        }))
    }
}

impl Reservation<'_> {
    /// Returns the kind of the reserved Sending Connection.
    #[must_use]
    pub const fn connection(&self) -> ConnectionKind {
        self.connection
    }

    /// Returns the registry clock at reservation, in Unix seconds, for the Message date.
    #[must_use]
    pub const fn timestamp(&self) -> i64 {
        self.timestamp
    }

    /// Commits the reservation with its Job, after the Message Object is durable.
    ///
    /// # Errors
    ///
    /// Returns an error when the Job cannot be inserted or the commit cannot be confirmed.
    pub async fn enqueue(
        self,
        mail_account_id: MailAccountId,
        message_object: &str,
        message_size: i64,
    ) -> Result<(), JobRegistryError> {
        let AvailableSlot { mut tx, request } = self.slot;
        sqlx::query(
            "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, test_id,
                               message_object, message_size, envelope_sender, recipients, expires_at)
             VALUES ($1, $2, $3, $4, $10, $5, $6, $7, $8,
                     clock_timestamp() + make_interval(secs => $9::int))",
        )
        .bind(Text(JobId::generate()))
        .bind(Text(request.expected_instance_id))
        .bind(request.from.domain())
        .bind(Text(mail_account_id))
        .bind(message_object)
        .bind(message_size)
        .bind(request.from.as_str())
        .bind(Json([request.to.as_str()]))
        .bind(QUEUE_LIFETIME_SECONDS)
        .bind(Text(request.test_id))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// Finds the Message Object of a completed Test Send awaiting release.
///
/// # Errors
///
/// Returns an error when the Job cannot be read.
pub async fn completed_object(
    registry: &PgPool,
    test_id: TestSendId,
) -> Result<Option<(InstanceId, String)>, JobRegistryError> {
    let object: Option<(Text<InstanceId>, String)> = sqlx::query_as(
        "SELECT instance_id, message_object FROM jobs
         WHERE test_id = $1 AND completed_at IS NOT NULL AND message_object IS NOT NULL",
    )
    .bind(Text(test_id))
    .fetch_optional(registry)
    .await?;
    Ok(object.map(|(Text(instance_id), key)| (instance_id, key)))
}

/// Clears the completed Test Send's Message Object reference after deletion.
///
/// # Errors
///
/// Returns an error when the reference cannot be cleared.
pub async fn clear_object(
    registry: &PgPool,
    test_id: TestSendId,
    instance_id: InstanceId,
) -> Result<(), JobRegistryError> {
    sqlx::query(
        "UPDATE jobs SET message_object = NULL, message_size = NULL
         WHERE test_id = $1 AND instance_id = $2 AND completed_at IS NOT NULL",
    )
    .bind(Text(test_id))
    .bind(Text(instance_id))
    .execute(registry)
    .await?;
    Ok(())
}
