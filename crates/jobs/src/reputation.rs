//! Reputation-based sending controls and operator notifications for Haku Cloud.
//!
//! Pure domain policy implementing the IP pool quotas, rolling-window bounce
//! and complaint thresholds, compromised-account circuit breakers, and
//! transition-based operator notifications defined by ADR 0005 (#100, #101).
//! Self-hosted deployments disable these thresholds by default.

use serde::Serialize;

mod feedback;
mod store;

pub use feedback::{
    ArfParseError, ArfReport, FEEDBACK_ID_HEADER_NAME, FEEDBACK_ID_MAX_TOKEN_LEN,
    FEEDBACK_ID_MAX_VALUE_LEN, FeedbackId, FeedbackIdError, RELAY_MAIL_TYPE, RELAY_SENDER_ID,
    has_feedback_id_header, parse_arf_report, prepend_feedback_id_header,
};
pub use store::{
    ArfIngestionError, ArfIngestionOutcome, InstanceSendingControl, ReputationEventKind,
    ReputationRegistryError, ReputationTransition, filter_suppressed_recipients,
    ingest_arf_complaint, load_sending_state, record_delivery_event_and_evaluate,
};

/// One hundred percent expressed in integer basis points (`10_000` bps).
pub const BASIS_POINTS_SCALE: u64 = 10_000;

/// Relay IP pool assigned to an Instance in Haku Cloud.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum IpPool {
    /// New or demoted Instances on isolated probation IPs with low daily caps.
    Probation(ProbationStage),
    /// Established Instances with a clean sending history on shared standard IPs.
    Standard,
    /// Paid tier with dedicated relay IPs.
    Dedicated,
}

impl IpPool {
    /// Stable database and log identifier for this IP pool.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Probation(ProbationStage::Stage1) => "probation_stage_1",
            Self::Probation(ProbationStage::Stage2) => "probation_stage_2",
            Self::Standard => "standard",
            Self::Dedicated => "dedicated",
        }
    }
}

/// Ramp-up stage for an Instance in the probation IP pool.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProbationStage {
    /// Days 0 through 3: tightest limits while initial sending behavior is observed.
    Stage1,
    /// Days 4 through 14: expanded limits prior to standard-pool graduation.
    Stage2,
}

/// Effective outbound recipient limits for an Instance.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SendingQuota {
    /// Maximum recipients per rolling 24 hours across the Instance.
    pub instance_daily_recipients: u32,
    /// Maximum recipients per rolling 24 hours for one Mail Account.
    pub mail_account_daily_recipients: u32,
    /// Maximum recipients per rolling hour for burst smoothing.
    pub hourly_burst_recipients: u32,
}

impl SendingQuota {
    /// Quota for a probation Stage 1 Instance (Days 0–3).
    pub const PROBATION_STAGE_1: Self = Self {
        instance_daily_recipients: 50,
        mail_account_daily_recipients: 25,
        hourly_burst_recipients: 15,
    };

    /// Quota for a probation Stage 2 Instance (Days 4–14).
    pub const PROBATION_STAGE_2: Self = Self {
        instance_daily_recipients: 250,
        mail_account_daily_recipients: 100,
        hourly_burst_recipients: 60,
    };

    /// Baseline quota for a standard-pool Instance.
    pub const STANDARD: Self = Self {
        instance_daily_recipients: 5_000,
        mail_account_daily_recipients: 500,
        hourly_burst_recipients: 1_000,
    };

    /// Baseline quota for a dedicated-IP Instance.
    pub const DEDICATED: Self = Self {
        instance_daily_recipients: 50_000,
        mail_account_daily_recipients: 5_000,
        hourly_burst_recipients: 10_000,
    };

    /// Returns the baseline quota for the given IP pool.
    #[must_use]
    pub const fn for_pool(pool: IpPool) -> Self {
        match pool {
            IpPool::Probation(ProbationStage::Stage1) => Self::PROBATION_STAGE_1,
            IpPool::Probation(ProbationStage::Stage2) => Self::PROBATION_STAGE_2,
            IpPool::Standard => Self::STANDARD,
            IpPool::Dedicated => Self::DEDICATED,
        }
    }

    /// Returns this quota halved (floor of 1) when an Instance is throttled.
    #[must_use]
    pub const fn halved(self) -> Self {
        Self {
            instance_daily_recipients: half_at_least_one(self.instance_daily_recipients),
            mail_account_daily_recipients: half_at_least_one(self.mail_account_daily_recipients),
            hourly_burst_recipients: half_at_least_one(self.hourly_burst_recipients),
        }
    }

    /// Returns a zeroed quota when outbound sending is paused.
    #[must_use]
    pub const fn paused() -> Self {
        Self {
            instance_daily_recipients: 0,
            mail_account_daily_recipients: 0,
            hourly_burst_recipients: 0,
        }
    }
}

const fn half_at_least_one(value: u32) -> u32 {
    let half = value / 2;
    if half == 0 && value > 0 { 1 } else { half }
}

/// Rolling evaluation window for reputation rates.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReputationWindow {
    /// Rolling 24-hour window for fast abuse detection.
    Rolling24Hours,
    /// Rolling 7-day window for sustained list-hygiene trends.
    Rolling7Days,
}

/// Rate expressed in integer basis points (`10_000` = 100.00%, `8` = 0.08%).
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub struct RateBps(pub u32);

impl RateBps {
    /// Computes `floor(events * 10_000 / sample)` in basis points, returning 0 if `sample == 0`.
    #[must_use]
    pub fn from_ratio(events: u64, sample: u64) -> Self {
        if sample == 0 {
            return Self(0);
        }
        let scaled = events.saturating_mul(BASIS_POINTS_SCALE) / sample;
        Self(u32::try_from(scaled).unwrap_or(u32::MAX))
    }

    /// Returns true when `events / sample >= self` without floating-point rounding.
    #[must_use]
    pub const fn is_reached(self, events: u64, sample: u64) -> bool {
        if sample == 0 {
            return false;
        }
        events.saturating_mul(BASIS_POINTS_SCALE) >= sample.saturating_mul(self.0 as u64)
    }

    /// Returns true when `events / sample > self` strictly.
    #[must_use]
    pub const fn is_exceeded(self, events: u64, sample: u64) -> bool {
        if sample == 0 {
            return false;
        }
        events.saturating_mul(BASIS_POINTS_SCALE) > sample.saturating_mul(self.0 as u64)
    }
}

/// External delivery counts observed over one rolling window.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct WindowMetrics {
    /// External messages accepted (`2xx`) by remote MX hosts.
    pub accepted_external: u64,
    /// External terminal delivery attempts (accepted + permanent `5xx`, excluding soft `4xx`).
    pub terminal_external_attempts: u64,
    /// External permanent `5xx` hard bounces.
    pub hard_bounces: u64,
    /// Spam complaints received via ARF feedback loops or Postmaster telemetry.
    pub spam_complaints: u64,
}

/// Short-window counts for the 1-hour compromised-account spike circuit breaker.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct OneHourSpikeMetrics {
    /// External terminal delivery attempts over the last hour.
    pub terminal_external_attempts: u64,
    /// External permanent `5xx` hard bounces over the last hour.
    pub hard_bounces: u64,
}

/// Full telemetry snapshot for evaluating one Instance's sending reputation.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ReputationSnapshot {
    /// Current IP pool of the Instance.
    pub pool: IpPool,
    /// Rolling 24-hour external delivery metrics.
    pub window_24h: WindowMetrics,
    /// Rolling 7-day external delivery metrics.
    pub window_7d: WindowMetrics,
    /// Rolling 1-hour bounce spike counts.
    pub spike_1h: OneHourSpikeMetrics,
}

/// Sending history used to decide whether a probation Instance can graduate to `Standard`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ProbationHistory {
    /// Calendar days since the Instance entered probation.
    pub active_days: u32,
    /// Cumulative accepted external messages during probation.
    pub accepted_external_messages: u64,
    /// Distinct calendar days with at least one accepted external message.
    pub distinct_sending_days: u32,
    /// Number of auto-pauses triggered during probation.
    pub auto_pauses: u32,
    /// Current rolling 7-day metrics.
    pub window_7d: WindowMetrics,
}

/// A rate threshold guarded by minimum sample volume and minimum event count.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RateGuard {
    /// Threshold rate in basis points.
    pub rate: RateBps,
    /// Minimum denominator required before the guard can trip.
    pub min_sample: u64,
    /// Minimum numerator required before the guard can trip.
    pub min_events: u64,
}

impl RateGuard {
    /// Returns true when sample volume, event count, and rate all meet this guard.
    #[must_use]
    pub const fn matches(self, events: u64, sample: u64) -> bool {
        sample >= self.min_sample
            && events >= self.min_events
            && self.rate.is_reached(events, sample)
    }
}

/// Reputation thresholds and circuit breakers enforced by Worker in Haku Cloud.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ReputationPolicy {
    /// Whether reputation thresholds are enforced (`false` for self-hosted defaults).
    pub enabled: bool,
    /// 24-hour spam complaint warning guard.
    pub complaint_warn_24h: RateGuard,
    /// 7-day spam complaint warning guard.
    pub complaint_warn_7d: RateGuard,
    /// 24-hour spam complaint throttle guard.
    pub complaint_throttle_24h: RateGuard,
    /// 7-day spam complaint throttle guard (also demotes `Standard` to `Probation`).
    pub complaint_throttle_7d: RateGuard,
    /// 24-hour spam complaint auto-pause guard.
    pub complaint_pause_24h: RateGuard,
    /// 7-day spam complaint auto-pause guard.
    pub complaint_pause_7d: RateGuard,
    /// 24-hour hard bounce warning guard.
    pub bounce_warn_24h: RateGuard,
    /// 7-day hard bounce warning guard.
    pub bounce_warn_7d: RateGuard,
    /// 24-hour hard bounce throttle guard.
    pub bounce_throttle_24h: RateGuard,
    /// 7-day hard bounce throttle guard (also demotes `Standard` to `Probation`).
    pub bounce_throttle_7d: RateGuard,
    /// 24-hour hard bounce auto-pause guard.
    pub bounce_pause_24h: RateGuard,
    /// 7-day hard bounce auto-pause guard.
    pub bounce_pause_7d: RateGuard,
    /// Tighter probation hard bounce auto-pause guard.
    pub probation_bounce_pause: RateGuard,
    /// Tighter probation complaint count auto-pause guard (`rate = 0` means count-based once `min_sample` is met).
    pub probation_complaint_pause: RateGuard,
    /// 1-hour hard bounce spike circuit breaker: minimum hard bounces.
    pub spike_1h_min_bounces: u64,
    /// 1-hour hard bounce spike circuit breaker: strictly exceeded rate.
    pub spike_1h_exceeded_rate: RateBps,
    /// Low-volume complaint burst circuit breaker: minimum 24h complaints.
    pub low_volume_complaint_burst_min: u64,
    /// Low-volume complaint burst circuit breaker: upper bound on 24h accepted volume.
    pub low_volume_complaint_burst_max_accepted: u64,
}

impl Default for ReputationPolicy {
    /// Returns the Haku Cloud default policy anchored to Gmail/Yahoo/Outlook rules.
    fn default() -> Self {
        Self::haku_cloud()
    }
}

impl ReputationPolicy {
    /// Returns the Haku Cloud default policy (thresholds enabled).
    #[must_use]
    pub const fn haku_cloud() -> Self {
        Self {
            enabled: true,
            complaint_warn_24h: RateGuard {
                rate: RateBps(8),
                min_sample: 100,
                min_events: 2,
            },
            complaint_warn_7d: RateGuard {
                rate: RateBps(8),
                min_sample: 100,
                min_events: 2,
            },
            complaint_throttle_24h: RateGuard {
                rate: RateBps(15),
                min_sample: 200,
                min_events: 2,
            },
            complaint_throttle_7d: RateGuard {
                rate: RateBps(12),
                min_sample: 200,
                min_events: 2,
            },
            complaint_pause_24h: RateGuard {
                rate: RateBps(25),
                min_sample: 200,
                min_events: 3,
            },
            complaint_pause_7d: RateGuard {
                rate: RateBps(20),
                min_sample: 200,
                min_events: 3,
            },
            bounce_warn_24h: RateGuard {
                rate: RateBps(300),
                min_sample: 50,
                min_events: 5,
            },
            bounce_warn_7d: RateGuard {
                rate: RateBps(300),
                min_sample: 50,
                min_events: 5,
            },
            bounce_throttle_24h: RateGuard {
                rate: RateBps(500),
                min_sample: 50,
                min_events: 5,
            },
            bounce_throttle_7d: RateGuard {
                rate: RateBps(500),
                min_sample: 50,
                min_events: 5,
            },
            bounce_pause_24h: RateGuard {
                rate: RateBps(1_000),
                min_sample: 50,
                min_events: 8,
            },
            bounce_pause_7d: RateGuard {
                rate: RateBps(800),
                min_sample: 50,
                min_events: 8,
            },
            probation_bounce_pause: RateGuard {
                rate: RateBps(1_000),
                min_sample: 25,
                min_events: 5,
            },
            probation_complaint_pause: RateGuard {
                rate: RateBps(0),
                min_sample: 50,
                min_events: 2,
            },
            spike_1h_min_bounces: 25,
            spike_1h_exceeded_rate: RateBps(2_500),
            low_volume_complaint_burst_min: 5,
            low_volume_complaint_burst_max_accepted: 2_000,
        }
    }

    /// Returns a disabled policy for self-hosted single-pool deployments.
    #[must_use]
    pub const fn self_hosted_disabled() -> Self {
        let mut policy = Self::haku_cloud();
        policy.enabled = false;
        policy
    }

    /// Evaluates whether a probation Instance satisfies graduation to `Standard`.
    #[must_use]
    pub const fn can_graduate_to_standard(&self, history: &ProbationHistory) -> bool {
        if history.active_days < 14
            || history.accepted_external_messages < 100
            || history.distinct_sending_days < 3
            || history.auto_pauses > 0
        {
            return false;
        }
        let bounce_clean = !self.bounce_warn_7d.rate.is_reached(
            history.window_7d.hard_bounces,
            history.window_7d.terminal_external_attempts,
        );
        let complaint_clean = !self.complaint_warn_7d.rate.is_reached(
            history.window_7d.spam_complaints,
            history.window_7d.accepted_external,
        );
        bounce_clean && complaint_clean
    }

    /// Evaluates an Instance's current metrics and returns its sending state and quota.
    #[must_use]
    pub fn evaluate(&self, snapshot: &ReputationSnapshot) -> EvaluationOutcome {
        let baseline = SendingQuota::for_pool(snapshot.pool);
        if !self.enabled {
            return EvaluationOutcome {
                state: SendingState::Healthy,
                effective_quota: baseline,
                triggers: Vec::new(),
            };
        }

        let pause_triggers = self.pause_triggers(snapshot);
        if !pause_triggers.is_empty() {
            return EvaluationOutcome {
                state: SendingState::Paused,
                effective_quota: SendingQuota::paused(),
                triggers: pause_triggers,
            };
        }

        let (throttle_triggers, demote_to_probation) = self.throttle_triggers(snapshot);
        if !throttle_triggers.is_empty() {
            let throttled_quota = if demote_to_probation {
                SendingQuota::for_pool(IpPool::Probation(ProbationStage::Stage2)).halved()
            } else {
                baseline.halved()
            };
            return EvaluationOutcome {
                state: SendingState::Throttled {
                    demote_to_probation,
                },
                effective_quota: throttled_quota,
                triggers: throttle_triggers,
            };
        }

        let warning_triggers = self.warning_triggers(snapshot);
        if !warning_triggers.is_empty() {
            return EvaluationOutcome {
                state: SendingState::Warning,
                effective_quota: baseline,
                triggers: warning_triggers,
            };
        }

        EvaluationOutcome {
            state: SendingState::Healthy,
            effective_quota: baseline,
            triggers: Vec::new(),
        }
    }

    fn pause_triggers(&self, snapshot: &ReputationSnapshot) -> Vec<ReputationTrigger> {
        let mut triggers = Vec::new();
        self.check_circuit_breakers(snapshot, &mut triggers);
        self.check_complaint_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.complaint_pause_24h,
            &mut triggers,
        );
        self.check_complaint_guard(
            ReputationWindow::Rolling7Days,
            snapshot.window_7d,
            self.complaint_pause_7d,
            &mut triggers,
        );
        self.check_bounce_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.bounce_pause_24h,
            &mut triggers,
        );
        self.check_bounce_guard(
            ReputationWindow::Rolling7Days,
            snapshot.window_7d,
            self.bounce_pause_7d,
            &mut triggers,
        );
        if matches!(snapshot.pool, IpPool::Probation(_)) {
            self.check_probation_pauses(snapshot, &mut triggers);
        }
        triggers
    }

    fn check_circuit_breakers(
        &self,
        snapshot: &ReputationSnapshot,
        triggers: &mut Vec<ReputationTrigger>,
    ) {
        let spike = snapshot.spike_1h;
        if spike.hard_bounces >= self.spike_1h_min_bounces
            && self
                .spike_1h_exceeded_rate
                .is_exceeded(spike.hard_bounces, spike.terminal_external_attempts)
        {
            triggers.push(ReputationTrigger::HourlyBounceSpike {
                hard_bounces: spike.hard_bounces,
                attempts: spike.terminal_external_attempts,
            });
        }
        let w24 = snapshot.window_24h;
        if w24.spam_complaints >= self.low_volume_complaint_burst_min
            && w24.accepted_external < self.low_volume_complaint_burst_max_accepted
        {
            triggers.push(ReputationTrigger::LowVolumeComplaintBurst {
                complaints: w24.spam_complaints,
                accepted: w24.accepted_external,
            });
        }
    }

    fn check_probation_pauses(
        &self,
        snapshot: &ReputationSnapshot,
        triggers: &mut Vec<ReputationTrigger>,
    ) {
        self.check_bounce_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.probation_bounce_pause,
            triggers,
        );
        self.check_complaint_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.probation_complaint_pause,
            triggers,
        );
    }

    fn throttle_triggers(&self, snapshot: &ReputationSnapshot) -> (Vec<ReputationTrigger>, bool) {
        let mut triggers = Vec::new();
        let before_7d = triggers.len();
        self.check_complaint_guard(
            ReputationWindow::Rolling7Days,
            snapshot.window_7d,
            self.complaint_throttle_7d,
            &mut triggers,
        );
        self.check_bounce_guard(
            ReputationWindow::Rolling7Days,
            snapshot.window_7d,
            self.bounce_throttle_7d,
            &mut triggers,
        );
        let hit_7d = triggers.len() > before_7d;
        self.check_complaint_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.complaint_throttle_24h,
            &mut triggers,
        );
        self.check_bounce_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.bounce_throttle_24h,
            &mut triggers,
        );
        let demote = hit_7d && matches!(snapshot.pool, IpPool::Standard);
        (triggers, demote)
    }

    fn warning_triggers(&self, snapshot: &ReputationSnapshot) -> Vec<ReputationTrigger> {
        let mut triggers = Vec::new();
        self.check_complaint_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.complaint_warn_24h,
            &mut triggers,
        );
        self.check_complaint_guard(
            ReputationWindow::Rolling7Days,
            snapshot.window_7d,
            self.complaint_warn_7d,
            &mut triggers,
        );
        self.check_bounce_guard(
            ReputationWindow::Rolling24Hours,
            snapshot.window_24h,
            self.bounce_warn_24h,
            &mut triggers,
        );
        self.check_bounce_guard(
            ReputationWindow::Rolling7Days,
            snapshot.window_7d,
            self.bounce_warn_7d,
            &mut triggers,
        );
        triggers
    }

    #[expect(
        clippy::unused_self,
        reason = "keeps guard checks symmetric with policy methods"
    )]
    fn check_complaint_guard(
        &self,
        window: ReputationWindow,
        metrics: WindowMetrics,
        guard: RateGuard,
        triggers: &mut Vec<ReputationTrigger>,
    ) {
        if guard.matches(metrics.spam_complaints, metrics.accepted_external) {
            triggers.push(ReputationTrigger::ComplaintRate {
                window,
                rate: RateBps::from_ratio(metrics.spam_complaints, metrics.accepted_external),
                complaints: metrics.spam_complaints,
                accepted: metrics.accepted_external,
            });
        }
    }

    #[expect(
        clippy::unused_self,
        reason = "keeps guard checks symmetric with policy methods"
    )]
    fn check_bounce_guard(
        &self,
        window: ReputationWindow,
        metrics: WindowMetrics,
        guard: RateGuard,
        triggers: &mut Vec<ReputationTrigger>,
    ) {
        if guard.matches(metrics.hard_bounces, metrics.terminal_external_attempts) {
            triggers.push(ReputationTrigger::HardBounceRate {
                window,
                rate: RateBps::from_ratio(metrics.hard_bounces, metrics.terminal_external_attempts),
                hard_bounces: metrics.hard_bounces,
                attempts: metrics.terminal_external_attempts,
            });
        }
    }
}

/// Outbound sending enforcement state for an Instance.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SendingState {
    /// Normal outbound sending within the assigned pool's baseline quota.
    Healthy,
    /// Approaching a threshold; sending continues at baseline quota with an owner warning.
    Warning,
    /// Outbound quota halved; 7-day breaches on `Standard` also demote to `Probation`.
    Throttled {
        /// Whether a `Standard` Instance should be moved back to `Probation`.
        demote_to_probation: bool,
    },
    /// Outbound sending is automatically paused; inbound mail, IMAP, and JMAP remain active.
    Paused,
}

impl SendingState {
    /// Stable database and log identifier for this sending state.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Healthy => "healthy",
            Self::Warning => "warning",
            Self::Throttled { .. } => "throttled",
            Self::Paused => "paused",
        }
    }

    const fn severity(self) -> u8 {
        match self {
            Self::Healthy => 0,
            Self::Warning => 1,
            Self::Throttled { .. } => 2,
            Self::Paused => 3,
        }
    }
}

/// Specific metric or circuit breaker that caused a reputation action.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReputationTrigger {
    /// Spam complaint rate met or exceeded a window guard.
    ComplaintRate {
        /// Rolling window that tripped.
        window: ReputationWindow,
        /// Observed rate in basis points.
        rate: RateBps,
        /// Observed complaint count.
        complaints: u64,
        /// Accepted external message denominator.
        accepted: u64,
    },
    /// External hard bounce (`5xx`) rate met or exceeded a window guard.
    HardBounceRate {
        /// Rolling window that tripped.
        window: ReputationWindow,
        /// Observed rate in basis points.
        rate: RateBps,
        /// Observed hard bounce count.
        hard_bounces: u64,
        /// Terminal external attempt denominator.
        attempts: u64,
    },
    /// Compromised-account 1-hour hard bounce spike circuit breaker tripped.
    HourlyBounceSpike {
        /// Hard bounces in the last hour.
        hard_bounces: u64,
        /// Terminal external attempts in the last hour.
        attempts: u64,
    },
    /// Low-volume 24-hour complaint burst circuit breaker tripped.
    LowVolumeComplaintBurst {
        /// Spam complaints in the last 24 hours.
        complaints: u64,
        /// Accepted external messages in the last 24 hours.
        accepted: u64,
    },
}

/// Result of evaluating an Instance against [`ReputationPolicy`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EvaluationOutcome {
    /// Resulting sending enforcement state.
    pub state: SendingState,
    /// Effective recipient limits to apply immediately.
    pub effective_quota: SendingQuota,
    /// Triggers that caused any non-healthy state.
    pub triggers: Vec<ReputationTrigger>,
}

/// Kind of operator/owner notification emitted on a reputation state transition.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NotificationKind {
    /// Instance crossed a warning threshold.
    ApproachingThreshold,
    /// Instance sending was throttled (and possibly demoted to probation).
    SendingThrottled,
    /// Instance outbound sending was automatically paused.
    SendingPaused,
    /// Instance sending resumed after a pause or throttle.
    SendingResumed,
}

impl NotificationKind {
    /// Stable database and log identifier for this notification kind.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ApproachingThreshold => "approaching_threshold",
            Self::SendingThrottled => "sending_throttled",
            Self::SendingPaused => "sending_paused",
            Self::SendingResumed => "sending_resumed",
        }
    }
}

/// Delivery channels for a reputation notification (ADR 0005).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct NotificationChannels {
    /// Send via Haku's Transactional Email service (never the Relay Pool).
    pub transactional_email: bool,
    /// Display in the Console sending-status banner.
    pub console: bool,
    /// Emit as a structured API event for automation and webhooks.
    pub api_event: bool,
}

impl NotificationChannels {
    /// All three channels required by ADR 0005.
    pub const ALL: Self = Self {
        transactional_email: true,
        console: true,
        api_event: true,
    };
}

/// Notification payload emitted when an Instance changes reputation state.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperatorNotification {
    /// Event kind for routing and templates.
    pub kind: NotificationKind,
    /// Delivery channels for this notification.
    pub channels: NotificationChannels,
    /// Triggers explaining why the transition occurred (empty on resume).
    pub triggers: Vec<ReputationTrigger>,
    /// Actionable guidance shown to the Instance owner in the Console and email.
    pub guidance: &'static str,
}

/// Emits an [`OperatorNotification`] when `current` escalates beyond `previous`
/// or recovers from a paused/throttled state back to `Healthy`.
#[must_use]
pub fn notification_for_transition(
    previous: SendingState,
    current: &EvaluationOutcome,
) -> Option<OperatorNotification> {
    if current.state.severity() > previous.severity() {
        let (kind, guidance) = match current.state {
            SendingState::Healthy => return None,
            SendingState::Warning => (
                NotificationKind::ApproachingThreshold,
                "Review recent bounces and recipient lists to avoid automatic throttling or pause.",
            ),
            SendingState::Throttled {
                demote_to_probation: true,
            } => (
                NotificationKind::SendingThrottled,
                "Outbound quota is halved and sending moved to the probation pool; clean recipient lists and verify mail account security.",
            ),
            SendingState::Throttled {
                demote_to_probation: false,
            } => (
                NotificationKind::SendingThrottled,
                "Outbound quota is halved while elevated bounce or complaint rates persist; clean recipient lists before sending resumes at full capacity.",
            ),
            SendingState::Paused => (
                NotificationKind::SendingPaused,
                "Outbound sending is paused while inbound mail, IMAP and JMAP stay active. Audit compromised accounts, clean suppressed recipients and request review to resume.",
            ),
        };
        return Some(OperatorNotification {
            kind,
            channels: NotificationChannels::ALL,
            triggers: current.triggers.clone(),
            guidance,
        });
    }

    if matches!(current.state, SendingState::Healthy)
        && matches!(
            previous,
            SendingState::Throttled { .. } | SendingState::Paused
        )
    {
        return Some(OperatorNotification {
            kind: NotificationKind::SendingResumed,
            channels: NotificationChannels::ALL,
            triggers: Vec::new(),
            guidance: "Outbound sending has resumed at the assigned pool's baseline limits.",
        });
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean_snapshot(pool: IpPool) -> ReputationSnapshot {
        ReputationSnapshot {
            pool,
            window_24h: WindowMetrics {
                accepted_external: 500,
                terminal_external_attempts: 505,
                hard_bounces: 5,
                spam_complaints: 0,
            },
            window_7d: WindowMetrics {
                accepted_external: 2_000,
                terminal_external_attempts: 2_020,
                hard_bounces: 20,
                spam_complaints: 1,
            },
            spike_1h: OneHourSpikeMetrics {
                terminal_external_attempts: 20,
                hard_bounces: 1,
            },
        }
    }

    #[test]
    fn self_hosted_policy_leaves_sending_healthy_even_above_cloud_thresholds() {
        let policy = ReputationPolicy::self_hosted_disabled();
        let mut snapshot = clean_snapshot(IpPool::Standard);
        snapshot.window_24h.hard_bounces = 100;
        snapshot.window_24h.terminal_external_attempts = 200;

        let outcome = policy.evaluate(&snapshot);
        assert_eq!(outcome.state, SendingState::Healthy);
        assert_eq!(outcome.effective_quota, SendingQuota::STANDARD);
        assert_eq!(outcome.triggers, Vec::new());
    }

    #[test]
    fn minimum_sample_and_event_guards_prevent_small_volume_false_positives() {
        let policy = ReputationPolicy::haku_cloud();
        let snapshot = ReputationSnapshot {
            pool: IpPool::Standard,
            window_24h: WindowMetrics {
                accepted_external: 10,
                terminal_external_attempts: 12,
                hard_bounces: 2,
                spam_complaints: 1,
            },
            window_7d: WindowMetrics::default(),
            spike_1h: OneHourSpikeMetrics::default(),
        };

        let outcome = policy.evaluate(&snapshot);
        assert_eq!(outcome.state, SendingState::Healthy);
    }

    #[test]
    fn complaint_escalation_follows_warn_throttle_pause_ladder() {
        let policy = ReputationPolicy::haku_cloud();

        // 2 / 2_000 = 0.10% (10 bps) -> Warning (>= 0.08%, < 0.15%)
        let mut warn = clean_snapshot(IpPool::Standard);
        warn.window_24h.accepted_external = 2_000;
        warn.window_24h.spam_complaints = 2;
        let warn_out = policy.evaluate(&warn);
        assert_eq!(warn_out.state, SendingState::Warning);

        // 3 / 2_000 = 0.15% (15 bps) -> Throttled on 24h (no pool demotion)
        let mut throttle = clean_snapshot(IpPool::Standard);
        throttle.window_24h.accepted_external = 2_000;
        throttle.window_24h.spam_complaints = 3;
        let throttle_out = policy.evaluate(&throttle);
        assert_eq!(
            throttle_out.state,
            SendingState::Throttled {
                demote_to_probation: false
            }
        );
        assert_eq!(
            throttle_out.effective_quota,
            SendingQuota::STANDARD.halved()
        );

        // 5 / 2_000 = 0.25% (25 bps) -> Paused
        let mut pause = clean_snapshot(IpPool::Standard);
        pause.window_24h.accepted_external = 2_000;
        pause.window_24h.spam_complaints = 5;
        let pause_out = policy.evaluate(&pause);
        assert_eq!(pause_out.state, SendingState::Paused);
        assert_eq!(pause_out.effective_quota, SendingQuota::paused());
    }

    #[test]
    fn sustained_7d_throttle_on_standard_demotes_to_probation() {
        let policy = ReputationPolicy::haku_cloud();
        let mut snapshot = clean_snapshot(IpPool::Standard);
        snapshot.window_7d.terminal_external_attempts = 200;
        snapshot.window_7d.hard_bounces = 10; // 5.0%

        let outcome = policy.evaluate(&snapshot);
        assert_eq!(
            outcome.state,
            SendingState::Throttled {
                demote_to_probation: true
            }
        );
        assert_eq!(
            outcome.effective_quota,
            SendingQuota::PROBATION_STAGE_2.halved()
        );
    }

    #[test]
    fn hourly_bounce_spike_circuit_breaker_pauses_immediately() {
        let policy = ReputationPolicy::haku_cloud();
        let mut snapshot = clean_snapshot(IpPool::Standard);
        snapshot.spike_1h = OneHourSpikeMetrics {
            terminal_external_attempts: 90,
            hard_bounces: 25, // 27.7% > 25%
        };

        let outcome = policy.evaluate(&snapshot);
        assert_eq!(outcome.state, SendingState::Paused);
        assert!(matches!(
            outcome.triggers.as_slice(),
            [ReputationTrigger::HourlyBounceSpike {
                hard_bounces: 25,
                attempts: 90
            }]
        ));
    }

    #[test]
    fn probation_uses_tighter_auto_pause_guards_and_graduation_rules() {
        let policy = ReputationPolicy::haku_cloud();
        let mut snapshot = clean_snapshot(IpPool::Probation(ProbationStage::Stage1));
        snapshot.window_24h = WindowMetrics {
            accepted_external: 50,
            terminal_external_attempts: 50,
            hard_bounces: 0,
            spam_complaints: 2,
        };
        assert_eq!(policy.evaluate(&snapshot).state, SendingState::Paused);

        let ready = ProbationHistory {
            active_days: 14,
            accepted_external_messages: 100,
            distinct_sending_days: 3,
            auto_pauses: 0,
            window_7d: WindowMetrics {
                accepted_external: 200,
                terminal_external_attempts: 200,
                hard_bounces: 5, // 2.5% < 3.0%
                spam_complaints: 0,
            },
        };
        assert!(policy.can_graduate_to_standard(&ready));

        let with_pause = ProbationHistory {
            auto_pauses: 1,
            ..ready
        };
        assert!(!policy.can_graduate_to_standard(&with_pause));
    }

    #[test]
    fn notifications_fire_only_on_escalation_or_recovery() {
        let policy = ReputationPolicy::haku_cloud();
        let mut snapshot = clean_snapshot(IpPool::Standard);
        snapshot.window_24h.accepted_external = 2_000;
        snapshot.window_24h.spam_complaints = 5;
        let paused = policy.evaluate(&snapshot);

        // Escalation Healthy -> Paused emits SendingPaused across all channels.
        let notif = notification_for_transition(SendingState::Healthy, &paused);
        assert!(matches!(
            notif,
            Some(OperatorNotification {
                kind: NotificationKind::SendingPaused,
                channels: NotificationChannels::ALL,
                ..
            })
        ));

        // Steady state Paused -> Paused does not re-notify.
        assert!(notification_for_transition(SendingState::Paused, &paused).is_none());

        // Recovery Paused -> Healthy emits SendingResumed.
        let healthy = policy.evaluate(&clean_snapshot(IpPool::Standard));
        assert!(matches!(
            notification_for_transition(SendingState::Paused, &healthy),
            Some(OperatorNotification {
                kind: NotificationKind::SendingResumed,
                ..
            })
        ));
    }
}
