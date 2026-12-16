//! PostgreSQL persistence for Instance reputation controls, suppressions and notifications.

use std::{borrow::Cow, collections::HashSet};

use sqlx::{PgPool, Postgres, Row, Transaction, types::Json};
use uuid::Uuid;

use super::{
    ArfParseError, EvaluationOutcome, IpPool, OneHourSpikeMetrics, ProbationStage,
    ReputationNotification, ReputationPolicy, ReputationSnapshot, SendingQuota, SendingState,
    WindowMetrics, notification_for_transition, parse_arf_report,
};

/// A reputation control, suppression or notification registry operation failed.
#[derive(Debug, thiserror::Error)]
#[error("reputation registry operation failed")]
pub struct ReputationRegistryError {
    #[source]
    source: RegistryErrorKind,
}

#[derive(Debug, thiserror::Error)]
enum RegistryErrorKind {
    #[error(transparent)]
    Sqlx(#[from] sqlx::Error),
    #[error("unexpected reputation enum value in registry")]
    InvalidEnumValue,
}

impl From<sqlx::Error> for ReputationRegistryError {
    fn from(error: sqlx::Error) -> Self {
        Self {
            source: RegistryErrorKind::Sqlx(error),
        }
    }
}

impl ReputationRegistryError {
    /// Returns the PostgreSQL `SQLSTATE` code when the failure came from the database.
    #[must_use]
    pub fn sqlstate(&self) -> Option<Cow<'_, str>> {
        match &self.source {
            RegistryErrorKind::Sqlx(error) => error
                .as_database_error()
                .and_then(sqlx::error::DatabaseError::code),
            RegistryErrorKind::InvalidEnumValue => None,
        }
    }

    fn invalid_enum() -> Self {
        Self {
            source: RegistryErrorKind::InvalidEnumValue,
        }
    }
}

/// Current outbound IP pool and sending enforcement state for one Instance.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct InstanceSendingControl {
    /// Relay IP pool assigned to the Instance.
    pub pool: IpPool,
    /// Current outbound sending enforcement state.
    pub state: SendingState,
}

impl Default for InstanceSendingControl {
    fn default() -> Self {
        Self {
            pool: IpPool::Probation(ProbationStage::Stage1),
            state: SendingState::Healthy,
        }
    }
}

/// External delivery outcome recorded for rolling reputation windows.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReputationEventKind {
    /// Remote MX accepted the external message (`2xx`).
    AcceptedExternal,
    /// Remote MX permanently rejected the external message (`5xx`).
    HardBounce,
    /// Mailbox provider or recipient reported spam via ARF or Postmaster telemetry.
    SpamComplaint,
}

impl ReputationEventKind {
    /// Stable database identifier for `sending_reputation_event_kind`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::AcceptedExternal => "accepted_external",
            Self::HardBounce => "hard_bounce",
            Self::SpamComplaint => "spam_complaint",
        }
    }

    const fn suppression_reason(self) -> Option<&'static str> {
        match self {
            Self::AcceptedExternal => None,
            Self::HardBounce => Some("hard_bounce"),
            Self::SpamComplaint => Some("spam_complaint"),
        }
    }
}

/// Result of recording a delivery event and re-evaluating an Instance's sending controls.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReputationTransition {
    /// Enforcement state before this event was evaluated.
    pub previous_state: SendingState,
    /// Assigned IP pool after applying any probation demotion.
    pub pool: IpPool,
    /// Evaluation outcome for the updated rolling metrics.
    pub outcome: EvaluationOutcome,
    /// Reputation notification persisted when the state escalated or recovered.
    pub notification: Option<ReputationNotification>,
}

/// Loads the current sending state and IP pool for one Instance.
///
/// Defaults to [`SendingState::Healthy`] on [`IpPool::Probation`] (`Stage1`) when no row
/// exists yet in `instance_sending_controls`.
///
/// # Errors
///
/// Returns a [`ReputationRegistryError`] when PostgreSQL cannot be queried or holds an
/// unrecognized enum value.
pub async fn load_sending_state(
    pool: &PgPool,
    instance_id: Uuid,
) -> Result<InstanceSendingControl, ReputationRegistryError> {
    let row = sqlx::query(
        "SELECT ip_pool::text AS ip_pool,
                sending_state::text AS sending_state,
                demoted_to_probation
         FROM instance_sending_controls
         WHERE instance_id = $1",
    )
    .bind(instance_id)
    .fetch_optional(pool)
    .await?;

    let Some(row) = row else {
        return Ok(InstanceSendingControl::default());
    };
    decode_control(&row)
}

/// Returns the normalized lowercase addresses from `recipients` that are suppressed for
/// `instance_id`.
///
/// # Errors
///
/// Returns a [`ReputationRegistryError`] when `sending_suppressions` cannot be queried.
pub async fn filter_suppressed_recipients(
    pool: &PgPool,
    instance_id: Uuid,
    recipients: &[String],
) -> Result<HashSet<String>, ReputationRegistryError> {
    if recipients.is_empty() {
        return Ok(HashSet::new());
    }
    let normalized: Vec<String> = recipients
        .iter()
        .map(|address| address.trim().to_ascii_lowercase())
        .collect();
    let suppressed: Vec<String> = sqlx::query_scalar(
        "SELECT recipient_address
         FROM sending_suppressions
         WHERE instance_id = $1 AND recipient_address = ANY($2)",
    )
    .bind(instance_id)
    .bind(&normalized)
    .fetch_all(pool)
    .await?;
    Ok(suppressed.into_iter().collect())
}

/// Records an external delivery event, updates suppressions, re-evaluates rolling reputation
/// windows, persists the updated control state, and emits a reputation notification on
/// transition.
///
/// All writes execute in a single transaction scoped to `instance_id`.
///
/// # Errors
///
/// Returns a [`ReputationRegistryError`] when the transaction cannot be committed or reads
/// an unrecognized enum value.
pub async fn record_delivery_event_and_evaluate(
    pool: &PgPool,
    policy: &ReputationPolicy,
    instance_id: Uuid,
    event_kind: ReputationEventKind,
    suppressed_recipient: Option<&str>,
) -> Result<ReputationTransition, ReputationRegistryError> {
    let mut tx = pool.begin().await?;
    let current = lock_or_init_control(&mut tx, instance_id).await?;
    let suppressed_recipient = suppressed_recipient.filter(|_| policy.enabled);
    insert_event_and_suppression(&mut tx, instance_id, event_kind, suppressed_recipient).await?;
    if current.state == SendingState::Paused || !policy.enabled {
        tx.commit().await?;
        let effective_quota = match current.state {
            SendingState::Paused => SendingQuota::paused(),
            SendingState::Throttled { .. } => SendingQuota::for_pool(current.pool).halved(),
            SendingState::Healthy | SendingState::Warning => SendingQuota::for_pool(current.pool),
        };
        return Ok(ReputationTransition {
            previous_state: current.state,
            pool: current.pool,
            outcome: EvaluationOutcome {
                state: current.state,
                effective_quota,
                triggers: Vec::new(),
            },
            notification: None,
        });
    }
    let snapshot = load_snapshot(&mut tx, instance_id, current.pool).await?;
    let outcome = policy.evaluate(&snapshot);
    let notification = notification_for_transition(current.state, &outcome);
    let next_pool = next_pool(current.pool, outcome.state);
    update_control(&mut tx, instance_id, next_pool, &outcome).await?;
    if let Some(notif) = &notification {
        insert_notification(&mut tx, instance_id, notif).await?;
    }
    tx.commit().await?;
    Ok(ReputationTransition {
        previous_state: current.state,
        pool: next_pool,
        outcome,
        notification,
    })
}

/// Failure while parsing or recording an RFC 5965 ARF complaint report.
#[derive(Debug, thiserror::Error)]
#[error("ARF complaint ingestion failed")]
pub struct ArfIngestionError {
    #[source]
    source: ArfIngestionErrorKind,
}

#[derive(Debug, thiserror::Error)]
enum ArfIngestionErrorKind {
    #[error(transparent)]
    Parse(#[from] ArfParseError),
    #[error(transparent)]
    Registry(#[from] ReputationRegistryError),
}

impl From<ArfParseError> for ArfIngestionError {
    fn from(error: ArfParseError) -> Self {
        Self {
            source: ArfIngestionErrorKind::Parse(error),
        }
    }
}

impl From<ReputationRegistryError> for ArfIngestionError {
    fn from(error: ReputationRegistryError) -> Self {
        Self {
            source: ArfIngestionErrorKind::Registry(error),
        }
    }
}

impl ArfIngestionError {
    /// Returns true when the failure was caused by an invalid ARF payload.
    #[must_use]
    pub const fn is_parse_error(&self) -> bool {
        matches!(self.source, ArfIngestionErrorKind::Parse(_))
    }

    /// Returns the PostgreSQL `SQLSTATE` code when the failure came from the database.
    #[must_use]
    pub fn sqlstate(&self) -> Option<Cow<'_, str>> {
        match &self.source {
            ArfIngestionErrorKind::Parse(_) => None,
            ArfIngestionErrorKind::Registry(error) => error.sqlstate(),
        }
    }
}

/// Outcome of parsing and ingesting an RFC 5965 ARF complaint report.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ArfIngestionOutcome {
    /// Report had a non-abuse `Feedback-Type` (such as `not-spam`) and was ignored.
    IgnoredNonAbuse {
        /// Normalized lowercase `Feedback-Type` from the report.
        feedback_type: String,
    },
    /// Abuse report lacked a valid Haku `Feedback-ID` header and could not be attributed.
    Unattributed,
    /// Spam complaint was attributed to an Instance, recorded, and evaluated.
    Recorded {
        /// Instance identified by the `Feedback-ID` header.
        instance_id: Uuid,
        /// Resulting sending-state transition from evaluating rolling reputation windows.
        transition: ReputationTransition,
    },
}

/// Parses an RFC 5965 ARF feedback report, attributes abuse complaints to an Instance via
/// `Feedback-ID`, records a [`ReputationEventKind::SpamComplaint`], suppresses
/// `Original-Rcpt-To` when present, and re-evaluates the Instance's sending controls.
///
/// Non-abuse reports (such as `not-spam`) return [`ArfIngestionOutcome::IgnoredNonAbuse`]
/// and unattributed reports return [`ArfIngestionOutcome::Unattributed`] without touching
/// PostgreSQL.
///
/// # Errors
///
/// Returns [`ArfIngestionError`] when the ARF message cannot be parsed or when recording
/// the complaint in PostgreSQL fails.
pub async fn ingest_arf_complaint(
    pool: &PgPool,
    policy: &ReputationPolicy,
    raw_arf: &[u8],
) -> Result<ArfIngestionOutcome, ArfIngestionError> {
    let report = parse_arf_report(raw_arf)?;
    if !report.is_abuse_complaint() {
        return Ok(ArfIngestionOutcome::IgnoredNonAbuse {
            feedback_type: report.feedback_type,
        });
    }
    let Some(feedback_id) = report.feedback_id else {
        return Ok(ArfIngestionOutcome::Unattributed);
    };
    let instance_id = feedback_id.instance_id();
    let transition = record_delivery_event_and_evaluate(
        pool,
        policy,
        instance_id,
        ReputationEventKind::SpamComplaint,
        report.original_rcpt_to.as_deref(),
    )
    .await?;
    Ok(ArfIngestionOutcome::Recorded {
        instance_id,
        transition,
    })
}

async fn lock_or_init_control(
    tx: &mut Transaction<'_, Postgres>,
    instance_id: Uuid,
) -> Result<InstanceSendingControl, ReputationRegistryError> {
    sqlx::query(
        "INSERT INTO instance_sending_controls (instance_id)
         VALUES ($1)
         ON CONFLICT (instance_id) DO NOTHING",
    )
    .bind(instance_id)
    .execute(&mut **tx)
    .await?;

    let row = sqlx::query(
        "SELECT ip_pool::text AS ip_pool,
                sending_state::text AS sending_state,
                demoted_to_probation
         FROM instance_sending_controls
         WHERE instance_id = $1
         FOR UPDATE",
    )
    .bind(instance_id)
    .fetch_one(&mut **tx)
    .await?;
    decode_control(&row)
}

async fn insert_event_and_suppression(
    tx: &mut Transaction<'_, Postgres>,
    instance_id: Uuid,
    event_kind: ReputationEventKind,
    suppressed_recipient: Option<&str>,
) -> Result<(), ReputationRegistryError> {
    sqlx::query(
        "INSERT INTO sending_reputation_events (instance_id, event_kind)
         VALUES ($1, $2::sending_reputation_event_kind)",
    )
    .bind(instance_id)
    .bind(event_kind.as_str())
    .execute(&mut **tx)
    .await?;

    if let (Some(reason), Some(recipient)) = (event_kind.suppression_reason(), suppressed_recipient)
    {
        let normalized = recipient.trim().to_ascii_lowercase();
        if !normalized.is_empty() {
            sqlx::query(
                "INSERT INTO sending_suppressions (instance_id, recipient_address, reason)
                 VALUES ($1, $2, $3::sending_suppression_reason)
                 ON CONFLICT (instance_id, recipient_address)
                 DO UPDATE SET reason = EXCLUDED.reason, created_at = now()",
            )
            .bind(instance_id)
            .bind(normalized)
            .bind(reason)
            .execute(&mut **tx)
            .await?;
        }
    }
    Ok(())
}

async fn load_snapshot(
    tx: &mut Transaction<'_, Postgres>,
    instance_id: Uuid,
    pool: IpPool,
) -> Result<ReputationSnapshot, ReputationRegistryError> {
    let row = sqlx::query(
        "SELECT
            COUNT(*) FILTER (WHERE event_kind = 'accepted_external' AND occurred_at >= now() - interval '24 hours') AS accepted_24h,
            COUNT(*) FILTER (WHERE event_kind = 'hard_bounce'       AND occurred_at >= now() - interval '24 hours') AS bounces_24h,
            COUNT(*) FILTER (WHERE event_kind = 'spam_complaint'    AND occurred_at >= now() - interval '24 hours') AS complaints_24h,
            COUNT(*) FILTER (WHERE event_kind = 'accepted_external' AND occurred_at >= now() - interval '7 days')   AS accepted_7d,
            COUNT(*) FILTER (WHERE event_kind = 'hard_bounce'       AND occurred_at >= now() - interval '7 days')   AS bounces_7d,
            COUNT(*) FILTER (WHERE event_kind = 'spam_complaint'    AND occurred_at >= now() - interval '7 days')   AS complaints_7d,
            COUNT(*) FILTER (WHERE event_kind = 'accepted_external' AND occurred_at >= now() - interval '1 hour')   AS accepted_1h,
            COUNT(*) FILTER (WHERE event_kind = 'hard_bounce'       AND occurred_at >= now() - interval '1 hour')   AS bounces_1h
         FROM sending_reputation_events
         WHERE instance_id = $1
           AND occurred_at >= now() - interval '7 days'",
    )
    .bind(instance_id)
    .fetch_one(&mut **tx)
    .await?;

    let window_24h = decode_window(&row, "accepted_24h", "bounces_24h", "complaints_24h")?;
    let window_7d = decode_window(&row, "accepted_7d", "bounces_7d", "complaints_7d")?;
    let hourly_accepted = non_negative_count(row.try_get::<i64, _>("accepted_1h")?);
    let hourly_bounces = non_negative_count(row.try_get::<i64, _>("bounces_1h")?);

    Ok(ReputationSnapshot {
        pool,
        window_24h,
        window_7d,
        spike_1h: OneHourSpikeMetrics {
            terminal_external_attempts: hourly_accepted.saturating_add(hourly_bounces),
            hard_bounces: hourly_bounces,
        },
    })
}

fn decode_window(
    row: &sqlx::postgres::PgRow,
    accepted_col: &str,
    bounces_col: &str,
    complaints_col: &str,
) -> Result<WindowMetrics, ReputationRegistryError> {
    let accepted_external = non_negative_count(row.try_get::<i64, _>(accepted_col)?);
    let hard_bounces = non_negative_count(row.try_get::<i64, _>(bounces_col)?);
    let spam_complaints = non_negative_count(row.try_get::<i64, _>(complaints_col)?);
    Ok(WindowMetrics {
        accepted_external,
        terminal_external_attempts: accepted_external.saturating_add(hard_bounces),
        hard_bounces,
        spam_complaints,
    })
}

async fn update_control(
    tx: &mut Transaction<'_, Postgres>,
    instance_id: Uuid,
    pool: IpPool,
    outcome: &EvaluationOutcome,
) -> Result<(), ReputationRegistryError> {
    let demoted = matches!(
        outcome.state,
        SendingState::Throttled {
            demote_to_probation: true
        }
    );
    let is_paused = outcome.state == SendingState::Paused;

    sqlx::query(
        "UPDATE instance_sending_controls
         SET ip_pool = $2::sending_ip_pool,
             sending_state = $3::sending_state,
             demoted_to_probation = $4,
             pause_triggers = $5,
             auto_pause_count = auto_pause_count + CASE WHEN $6 THEN 1 ELSE 0 END,
             paused_at = CASE WHEN $6 THEN now() ELSE NULL END,
             updated_at = now()
         WHERE instance_id = $1",
    )
    .bind(instance_id)
    .bind(pool.as_str())
    .bind(outcome.state.as_str())
    .bind(demoted)
    .bind(Json(&outcome.triggers))
    .bind(is_paused)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn insert_notification(
    tx: &mut Transaction<'_, Postgres>,
    instance_id: Uuid,
    notification: &ReputationNotification,
) -> Result<(), ReputationRegistryError> {
    sqlx::query(
        "INSERT INTO reputation_notifications (instance_id, kind, triggers, guidance)
         VALUES ($1, $2::reputation_notification_kind, $3, $4)",
    )
    .bind(instance_id)
    .bind(notification.kind.as_str())
    .bind(Json(&notification.triggers))
    .bind(notification.guidance)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

const fn next_pool(current: IpPool, state: SendingState) -> IpPool {
    if matches!(
        state,
        SendingState::Throttled {
            demote_to_probation: true
        }
    ) {
        IpPool::Probation(ProbationStage::Stage2)
    } else {
        current
    }
}

fn decode_control(
    row: &sqlx::postgres::PgRow,
) -> Result<InstanceSendingControl, ReputationRegistryError> {
    let pool_text: String = row.try_get("ip_pool")?;
    let state_text: String = row.try_get("sending_state")?;
    let demoted: bool = row.try_get("demoted_to_probation")?;
    let pool = parse_ip_pool(&pool_text).ok_or_else(ReputationRegistryError::invalid_enum)?;
    let state = parse_sending_state(&state_text, demoted)
        .ok_or_else(ReputationRegistryError::invalid_enum)?;
    Ok(InstanceSendingControl { pool, state })
}

fn parse_ip_pool(value: &str) -> Option<IpPool> {
    match value {
        "probation_stage_1" => Some(IpPool::Probation(ProbationStage::Stage1)),
        "probation_stage_2" => Some(IpPool::Probation(ProbationStage::Stage2)),
        "standard" => Some(IpPool::Standard),
        "dedicated" => Some(IpPool::Dedicated),
        _ => None,
    }
}

fn parse_sending_state(value: &str, demoted_to_probation: bool) -> Option<SendingState> {
    match value {
        "healthy" => Some(SendingState::Healthy),
        "warning" => Some(SendingState::Warning),
        "throttled" => Some(SendingState::Throttled {
            demote_to_probation: demoted_to_probation,
        }),
        "paused" => Some(SendingState::Paused),
        _ => None,
    }
}

fn non_negative_count(value: i64) -> u64 {
    u64::try_from(value).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::{
        InstanceSendingControl, IpPool, ProbationStage, ReputationEventKind, SendingState,
        next_pool, parse_ip_pool, parse_sending_state,
    };

    #[test]
    fn ip_pool_and_sending_state_round_trip_through_database_names() {
        for pool in [
            IpPool::Probation(ProbationStage::Stage1),
            IpPool::Probation(ProbationStage::Stage2),
            IpPool::Standard,
            IpPool::Dedicated,
        ] {
            assert_eq!(parse_ip_pool(pool.as_str()), Some(pool));
        }
        assert_eq!(parse_ip_pool("unknown"), None);

        for state in [
            SendingState::Healthy,
            SendingState::Warning,
            SendingState::Throttled {
                demote_to_probation: false,
            },
            SendingState::Throttled {
                demote_to_probation: true,
            },
            SendingState::Paused,
        ] {
            let demoted = matches!(
                state,
                SendingState::Throttled {
                    demote_to_probation: true
                }
            );
            assert_eq!(parse_sending_state(state.as_str(), demoted), Some(state));
        }
        assert_eq!(parse_sending_state("unknown", false), None);
    }

    #[test]
    fn default_control_starts_healthy_in_probation_stage_1() {
        let control = InstanceSendingControl::default();
        assert_eq!(control.pool, IpPool::Probation(ProbationStage::Stage1));
        assert_eq!(control.state, SendingState::Healthy);
    }

    #[test]
    fn probation_demotion_moves_standard_instance_to_stage_2() {
        assert_eq!(
            next_pool(
                IpPool::Standard,
                SendingState::Throttled {
                    demote_to_probation: true
                }
            ),
            IpPool::Probation(ProbationStage::Stage2)
        );
        assert_eq!(
            next_pool(
                IpPool::Standard,
                SendingState::Throttled {
                    demote_to_probation: false
                }
            ),
            IpPool::Standard
        );
        assert_eq!(
            ReputationEventKind::AcceptedExternal.suppression_reason(),
            None
        );
        assert_eq!(
            ReputationEventKind::HardBounce.suppression_reason(),
            Some("hard_bounce")
        );
        assert_eq!(
            ReputationEventKind::SpamComplaint.suppression_reason(),
            Some("spam_complaint")
        );
    }

    #[tokio::test]
    async fn ingest_arf_complaint_short_circuits_non_abuse_unattributed_and_malformed() {
        use sqlx::PgPool;

        use super::{ArfIngestionOutcome, ReputationPolicy, ingest_arf_complaint};

        let pool = PgPool::connect_lazy("postgres://localhost/unused")
            .expect("lazy pool parses valid URL");
        let policy = ReputationPolicy::haku_cloud();

        let non_abuse = b"Content-Type: multipart/report; report-type=feedback-report; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: message/feedback-report\r\n\r\nFeedback-Type: not-spam\r\n--b--\r\n";
        let outcome = ingest_arf_complaint(&pool, &policy, non_abuse)
            .await
            .expect("non-abuse ARF report should not fail");
        assert_eq!(
            outcome,
            ArfIngestionOutcome::IgnoredNonAbuse {
                feedback_type: "not-spam".to_owned(),
            }
        );

        let unattributed = b"Content-Type: multipart/report; report-type=feedback-report; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: message/feedback-report\r\n\r\nFeedback-Type: abuse\r\n--b\r\nContent-Type: text/rfc822-headers\r\n\r\nFrom: a@example.test\r\n--b--\r\n";
        let outcome = ingest_arf_complaint(&pool, &policy, unattributed)
            .await
            .expect("unattributed ARF report should not fail");
        assert_eq!(outcome, ArfIngestionOutcome::Unattributed);

        let malformed = b"Content-Type: text/plain\r\n\r\nnot an arf report\r\n";
        let error = ingest_arf_complaint(&pool, &policy, malformed)
            .await
            .expect_err("malformed input must return parse error");
        assert!(error.is_parse_error());
    }
}
