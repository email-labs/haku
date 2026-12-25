//! Runs one delivery attempt of a claimed Job, in the order that prevents double delivery and
//! lost outcomes.

use std::{borrow::Cow, future::Future, time::Duration};

use haku_telemetry::redact::ReplyStage;
use tokio::time::Instant;

use crate::{
    authority::{ClaimAuthority, DEFAULT_RENEW_INTERVAL},
    claims::JobRegistryError,
};

/// A second try covers a brief registry fault or a lost reply, without delivering again.
const SAVE_TRIES: usize = 2;

/// What came of one try at saving an outcome.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SaveResult {
    /// The registry holds the outcome, from this try or an earlier one.
    Saved,
    /// The claim no longer held the Job, so nothing was saved.
    ClaimLost,
    /// The registry could not save the outcome or confirm that it did.
    Failed,
}

/// What a kind of Job supplies so that [`run`] can attempt it: its own delivery, its own way of
/// saving and its own log lines.
pub trait JobAttempt {
    /// What delivering came to.
    type Outcome;

    /// Asks the registry once to extend the claim. `false` means that it definitely rejected
    /// the claim, and an error that it could not say.
    fn renew(&self) -> impl Future<Output = Result<bool, JobRegistryError>> + Send;

    /// Delivers the Job. It stops when `authority` is cancelled, and asks it for permission
    /// before releasing the bytes that complete a handoff.
    fn deliver(&self, authority: &ClaimAuthority) -> impl Future<Output = Self::Outcome> + Send;

    /// Tries once to save `outcome`, logging the result. Saving the same outcome again must be
    /// safe, because the reply to an earlier try may have been lost.
    fn save(&self, outcome: &Self::Outcome) -> impl Future<Output = SaveResult> + Send;

    /// Whether `outcome` says what happened after the handoff.
    fn has_handoff_result(&self, outcome: &Self::Outcome) -> bool;

    /// Whether `outcome` says the delivery was interrupted before it finished.
    fn is_interrupted(&self, outcome: &Self::Outcome) -> bool;

    /// The stage that a delivery stopped before the handoff had reached.
    fn stopped_stage(&self, outcome: &Self::Outcome) -> Cow<'static, str>;

    /// Logs what the attempt came to, before `outcome` is saved.
    fn log_attempt(&self, outcome: &Self::Outcome);
}

/// Runs one attempt of a Job whose claim was requested at `claiming_at`, and returns once its
/// outcome is saved or given up. It delivers at most once.
///
/// A claim lost before the handoff leaves the Job to recovery, which can deliver it again. After
/// the handoff the outcome is saved even without the claim, so nobody resends an accepted Message.
pub async fn run<J: JobAttempt>(job: &J, claiming_at: Instant) {
    run_with_renew_interval(job, claiming_at, DEFAULT_RENEW_INTERVAL).await;
}

/// Runs one attempt like [`run`], renewing the claim on `renew_interval`.
pub async fn run_with_renew_interval<J: JobAttempt>(
    job: &J,
    claiming_at: Instant,
    renew_interval: Duration,
) {
    let authority = ClaimAuthority::with_renew_interval(claiming_at, renew_interval);
    let outcome = authority
        .hold(|| job.renew(), job.deliver(&authority))
        .await;
    // Permission alone is not a handoff: the transfer can still stop before the last bytes leave.
    let crossed_handoff = authority.crossed_handoff() && job.has_handoff_result(&outcome);
    let lost = !authority.has_authority() || job.is_interrupted(&outcome);
    if lost {
        report_claim_lost(job, &outcome, crossed_handoff);
        if !crossed_handoff {
            return;
        }
    }
    job.log_attempt(&outcome);
    let save = save(job, &outcome);
    let held = if crossed_handoff {
        save.await
    } else {
        authority.checkpoint_while_live(save).await == Some(true)
    };
    if !held && !lost {
        report_claim_lost(job, &outcome, crossed_handoff);
    }
}

/// Says false when the claim no longer held the Job. After two failures recovery takes the Job.
async fn save<J: JobAttempt>(job: &J, outcome: &J::Outcome) -> bool {
    for _ in 0..SAVE_TRIES {
        match job.save(outcome).await {
            SaveResult::Saved => return true,
            SaveResult::ClaimLost => return false,
            SaveResult::Failed => {}
        }
    }
    true
}

/// Reports a claim that stopped being Worker's, within the caller's span for the attempt.
fn report_claim_lost<J: JobAttempt>(job: &J, outcome: &J::Outcome, crossed_handoff: bool) {
    let stage = if crossed_handoff {
        ReplyStage::FinalReply.as_str().into()
    } else {
        job.stopped_stage(outcome)
    };
    tracing::warn!(
        event = "job.claim_lost",
        stage = &*stage,
        stopped_before_handoff = !crossed_handoff,
        "lost the claim on a Job"
    );
}
