//! The delivery state of a Submission's Job, and the one decision about the Job's next step.

use std::{collections::BTreeMap, time::Duration};

use haku_core::delivery::Outcome;
use haku_telemetry::redact::ReplyStage;
use serde::{Deserialize, Serialize};

use super::{AttemptOutcome, checkpoint::PossibleHandoff};
use crate::{
    progress::{Diagnostic, Observation, RecipientProgress},
    retry::RetryPolicy,
};

/// The delivery state kept in a Job's `recipients` column. Compute publishes `addresses` alone.
#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct DeliveryState {
    /// Envelope recipients, dropped when the Job completes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) addresses: Vec<String>,
    /// Destination domains in envelope order, retained after addresses are removed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) destination_domains: Vec<String>,
    /// Progress by envelope position, absent until a recipient's first attempt or deferral.
    #[serde(default)]
    pub(super) progress: Vec<Option<RecipientProgress>>,
    /// Attempts that left recipients to retry, which sets the backoff.
    #[serde(default)]
    failed_attempts: u32,
    /// Recipients on a separate retry schedule after batching a Submission.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(super) retries: BTreeMap<usize, RecipientRetry>,
    /// Counts the changes to `progress`, so Compute can apply them in order.
    #[serde(default)]
    status_version: u64,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct RecipientRetry {
    /// When the recipient is due, in microseconds since the Unix epoch.
    at: i64,
    failed_attempts: u32,
}

/// The time of a decision and the retry window it is made in, in microseconds since the Unix
/// epoch.
pub(super) struct RetryWindow {
    pub(super) now: i64,
    pub(super) end: i64,
    pub(super) policy: RetryPolicy,
}

/// What a claim's attempt came to for the recipients it carried.
pub(super) struct Attempt<'a> {
    /// Envelope positions of the claimed recipients, in claim order.
    pub(super) positions: &'a [usize],
    /// Whether the claim was one Relay batch, which backs off apart from the other recipients.
    pub(super) relay_batch: bool,
    pub(super) outcome: &'a AttemptOutcome,
}

/// What becomes of a Job, with the state to save in it.
pub(super) enum NextStep {
    /// Every recipient has a final outcome.
    Complete(NewState),
    /// Recipients remain, and the Job is due after this wait.
    Schedule(NewState, Duration),
}

/// A Job's state after a decision.
pub(super) struct NewState {
    pub(super) state: DeliveryState,
    /// The version of the Submission status to send to Compute, if the status changed.
    pub(super) publish_version: Option<u64>,
}

/// How long recipients that remain have to wait.
#[derive(Clone, Copy)]
enum Backoff {
    /// Doubles with each attempt that tried to deliver.
    Attempted,
    /// The first delay again, because the connection or the Domain check held delivery back.
    HeldBack,
    /// Only as long as the Relay needs to free capacity.
    RelaySaturated,
}

impl Backoff {
    fn after(outcome: &AttemptOutcome) -> Self {
        match outcome {
            AttemptOutcome::Recipients(_) | AttemptOutcome::Failed { .. } => Self::Attempted,
            AttemptOutcome::DeferredNotReady { .. } | AttemptOutcome::DomainCheckFailed { .. } => {
                Self::HeldBack
            }
            AttemptOutcome::RelaySaturated => Self::RelaySaturated,
        }
    }

    /// The wait after this, once it is counted. Only trying to deliver adds to the failed attempts.
    fn count_and_delay(self, policy: &RetryPolicy, failed_attempts: &mut u32) -> Duration {
        match self {
            Self::Attempted => {
                *failed_attempts = failed_attempts.saturating_add(1);
                policy.delay_after(*failed_attempts)
            }
            Self::HeldBack => policy.first_delay,
            Self::RelaySaturated => policy.saturation_delay,
        }
    }
}

impl DeliveryState {
    /// Envelope positions that Haku has not stopped trying.
    pub(super) fn eligible(&self) -> Vec<usize> {
        self.progress
            .iter()
            .enumerate()
            .filter(|(_, progress)| {
                progress
                    .as_ref()
                    .is_none_or(|progress| !progress.outcome.is_terminal())
            })
            .map(|(position, _)| position)
            .collect()
    }

    /// Eligible envelope positions whose own retry time, if any, has come.
    pub(super) fn due(&self, now: i64) -> Vec<usize> {
        self.eligible()
            .into_iter()
            .filter(|position| {
                self.retries
                    .get(position)
                    .is_none_or(|retry| retry.at <= now)
            })
            .collect()
    }

    /// Where an outcome leaves each of the claimed recipients, in claim order.
    pub(super) fn assess(
        &self,
        positions: &[usize],
        outcome: &AttemptOutcome,
    ) -> Vec<RecipientProgress> {
        positions
            .iter()
            .enumerate()
            .map(|(index, &position)| {
                RecipientProgress::after(
                    self.progress[position].as_ref(),
                    outcome.observation(index, positions.len()),
                )
            })
            .collect()
    }

    pub(super) fn count(&self, outcome: Outcome) -> usize {
        self.progress
            .iter()
            .flatten()
            .filter(|progress| progress.outcome == outcome)
            .count()
    }

    /// Decides what follows an attempt.
    pub(super) fn after_attempt(mut self, attempt: &Attempt<'_>, window: &RetryWindow) -> NextStep {
        let previous = self.loaded_progress();
        for (&position, progress) in attempt
            .positions
            .iter()
            .zip(self.assess(attempt.positions, attempt.outcome))
        {
            self.progress[position] = Some(progress);
        }
        let delay = self.back_off(
            attempt.positions,
            attempt.relay_batch,
            Backoff::after(attempt.outcome),
            window,
        );
        self.next_step(&previous, delay, window)
    }

    /// Decides what follows a claim that expired under its Worker. Also counts the recipients that
    /// the interrupted attempt may have delivered to.
    ///
    /// Only a recorded possible handoff backs off. Without one the attempt cannot have delivered
    /// anything, so the Job is due at once.
    pub(super) fn after_lost_claim(
        mut self,
        handoff: Option<&PossibleHandoff>,
        window: &RetryWindow,
    ) -> (NextStep, usize) {
        let previous = self.loaded_progress();
        let Some(handoff) = handoff else {
            return (self.next_step(&previous, Duration::ZERO, window), 0);
        };
        let mut unconfirmed = self.eligible();
        unconfirmed.retain(|position| handoff.recipients.contains(position));
        for &position in &unconfirmed {
            let lost = Diagnostic::at(ReplyStage::FinalReply, "claim_lost");
            self.progress[position] = Some(RecipientProgress::after(
                self.progress[position].as_ref(),
                Observation::LostReply(lost),
            ));
        }
        let delay = self.back_off(
            &unconfirmed,
            handoff.relay_batch,
            Backoff::Attempted,
            window,
        );
        (self.next_step(&previous, delay, window), unconfirmed.len())
    }

    /// Ends every recipient that remains, because the retry window closed under a Job that no
    /// Worker held.
    pub(super) fn after_window_closed(mut self) -> NewState {
        let previous = self.loaded_progress();
        self.expire(&previous)
    }

    /// Fills in the recipients that have no progress yet and returns all of it as it was loaded.
    fn loaded_progress(&mut self) -> Vec<Option<RecipientProgress>> {
        self.progress.resize(self.addresses.len(), None);
        self.progress.clone()
    }

    /// Expires what remains if the window has closed, then completes or schedules the Job.
    fn next_step(
        self,
        previous: &[Option<RecipientProgress>],
        delay: Duration,
        window: &RetryWindow,
    ) -> NextStep {
        let remaining = time_between(window.now, window.end);
        if remaining.is_zero() {
            return NextStep::Complete(self.expire(previous));
        }
        let new = self.changed_since(previous);
        if new.state.eligible().is_empty() {
            NextStep::Complete(new)
        } else {
            // Due at the end of the window at the latest, where expiry closes the Job.
            NextStep::Schedule(new, delay.min(remaining))
        }
    }

    fn expire(mut self, previous: &[Option<RecipientProgress>]) -> NewState {
        for position in self.eligible() {
            let expired = RecipientProgress::expired(self.progress[position].as_ref());
            self.progress[position] = Some(expired);
        }
        self.changed_since(previous)
    }

    /// Gives changed progress a new version, so that Compute is sent it.
    fn changed_since(mut self, previous: &[Option<RecipientProgress>]) -> NewState {
        let changed = self.progress != previous;
        if changed {
            self.status_version = self.status_version.saturating_add(1);
        }
        NewState {
            publish_version: changed.then_some(self.status_version),
            state: self,
        }
    }

    /// Puts off the given recipients and returns the wait until the Job is due. Once a Relay
    /// batch has run, each recipient keeps its own schedule, so that a saturated or failing
    /// destination cannot hold back the others.
    fn back_off(
        &mut self,
        positions: &[usize],
        relay_batch: bool,
        backoff: Backoff,
        window: &RetryWindow,
    ) -> Duration {
        if !relay_batch && self.retries.is_empty() {
            return backoff.count_and_delay(&window.policy, &mut self.failed_attempts);
        }
        let eligible = self.eligible();
        for position in positions {
            if !eligible.contains(position) {
                let _previous = self.retries.remove(position);
                continue;
            }
            let retry = self.retries.entry(*position).or_insert(RecipientRetry {
                at: window.now,
                failed_attempts: self.failed_attempts,
            });
            let delay = backoff.count_and_delay(&window.policy, &mut retry.failed_attempts);
            retry.at = time_after(window.now, delay);
        }
        let next = eligible
            .iter()
            .map(|position| {
                self.retries
                    .get(position)
                    .map_or(window.now, |retry| retry.at)
            })
            .min()
            .unwrap_or(window.now);
        time_between(window.now, next)
    }
}

/// The time a wait from `start` ends, in microseconds since the Unix epoch.
pub(super) fn time_after(start: i64, wait: Duration) -> i64 {
    start.saturating_add(i64::try_from(wait.as_micros()).unwrap_or(i64::MAX))
}

/// The wait from one time to another, which is zero if the other has passed.
fn time_between(start: i64, end: i64) -> Duration {
    Duration::from_micros(u64::try_from(end.saturating_sub(start)).unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use haku_core::delivery::Outcome;
    use haku_delivery::{DeliveryFailure, DeliveryReason, RecipientOutcome};
    use haku_id::AttemptId;
    use haku_telemetry::redact::ReplyStage;

    use super::{Attempt, DeliveryState, NewState, NextStep, PossibleHandoff, RetryWindow};
    use crate::{
        retry::RetryPolicy,
        submission::{AttemptOutcome, DomainCheckFailure},
    };

    const MINUTE: Duration = Duration::from_mins(1);
    const MINUTE_MICROS: i64 = 60_000_000;

    #[test]
    fn a_failed_attempt_waits_twice_as_long_as_the_one_before_up_to_the_cap() {
        let mut state = job(1);
        for wait in [10, 20, 40, 60, 60] {
            let (new, delay) = scheduled(state.after_attempt(&whole(&[0], &failed()), &at(0)));
            assert_eq!(delay, wait * MINUTE);
            state = new.state;
        }
    }

    #[test]
    fn an_outcome_that_never_tried_to_deliver_does_not_lengthen_the_backoff() {
        let (new, _) = scheduled(job(1).after_attempt(&whole(&[0], &failed()), &at(0)));
        let mut state = new.state;
        for (outcome, wait) in [
            (AttemptOutcome::DeferredNotReady { reason: "stale" }, 10),
            (domain_check_failed(), 10),
            (AttemptOutcome::RelaySaturated, 1),
            (failed(), 20),
        ] {
            let (new, delay) = scheduled(state.after_attempt(&whole(&[0], &outcome), &at(0)));
            assert_eq!(delay, wait * MINUTE, "{outcome:?}");
            state = new.state;
        }
    }

    #[test]
    fn a_batch_backs_off_apart_from_the_other_recipients() {
        // The other recipient has not been tried, so the Job is due again at once.
        let (new, delay) = scheduled(job(3).after_attempt(&batch(&[0, 2], &failed()), &at(0)));
        assert_eq!(delay, Duration::ZERO);
        assert_eq!(new.state.due(at(0).now), [1]);

        let saturated = AttemptOutcome::RelaySaturated;
        let (new, delay) = scheduled(new.state.after_attempt(&batch(&[1], &saturated), &at(0)));
        assert_eq!(delay, MINUTE);
        assert_eq!(new.state.due(at(0).now), [] as [usize; 0]);
        assert_eq!(new.state.due(at(1).now), [1]);
        assert_eq!(new.state.due(at(10).now), [0, 1, 2]);

        // The second failure of the first batch does not lengthen the wait of the other.
        let (new, delay) = scheduled(new.state.after_attempt(&batch(&[0, 2], &failed()), &at(10)));
        assert_eq!(delay, Duration::ZERO);
        let (new, delay) = scheduled(new.state.after_attempt(&batch(&[1], &failed()), &at(10)));
        assert_eq!(delay, 10 * MINUTE);
        assert_eq!(new.state.due(at(20).now), [1]);
        assert_eq!(new.state.due(at(30).now), [0, 1, 2]);
    }

    #[test]
    fn a_batch_continues_the_backoff_of_the_whole_job_and_then_keeps_its_own() {
        let (new, _) = scheduled(job(2).after_attempt(&whole(&[0, 1], &failed()), &at(0)));
        let (new, _) = scheduled(new.state.after_attempt(&batch(&[0], &failed()), &at(10)));
        assert_eq!(new.state.due(at(29).now), [1]);
        assert_eq!(new.state.due(at(30).now), [0, 1]);

        // A later claim of the rest is no batch, but the first recipient keeps its schedule.
        let (new, delay) = scheduled(new.state.after_attempt(&whole(&[1], &failed()), &at(15)));
        assert_eq!(delay, 15 * MINUTE);
        assert_eq!(new.state.due(at(30).now), [0]);
        assert_eq!(new.state.due(at(35).now), [0, 1]);
    }

    #[test]
    fn a_job_completes_once_every_recipient_has_a_final_outcome() {
        let first = AttemptOutcome::Recipients(vec![
            RecipientOutcome::Accepted,
            RecipientOutcome::Temporary(refused()),
            RecipientOutcome::Permanent(refused()),
        ]);
        let (new, _) = scheduled(job(3).after_attempt(&whole(&[0, 1, 2], &first), &at(0)));
        assert_eq!(new.state.eligible(), [1]);

        let second = AttemptOutcome::Recipients(vec![RecipientOutcome::Accepted]);
        let new = completed(new.state.after_attempt(&whole(&[1], &second), &at(10)));
        assert_eq!(
            outcomes(&new.state),
            [
                Some(Outcome::AcceptedByRemote),
                Some(Outcome::AcceptedByRemote),
                Some(Outcome::ConfirmedFailed),
            ]
        );
    }

    #[test]
    fn a_status_version_rises_only_when_progress_changed() {
        let not_ready = AttemptOutcome::DeferredNotReady { reason: "stale" };
        let (new, _) = scheduled(job(1).after_attempt(&whole(&[0], &not_ready), &at(0)));
        assert_eq!(new.publish_version, Some(1));
        let (new, _) = scheduled(new.state.after_attempt(&whole(&[0], &not_ready), &at(10)));
        assert_eq!(new.publish_version, None);
        let (new, _) = scheduled(new.state.after_attempt(&whole(&[0], &failed()), &at(20)));
        assert_eq!(new.publish_version, Some(2));
    }

    #[test]
    fn a_wait_ends_with_the_retry_window_at_the_latest() {
        let (_, delay) = scheduled(job(1).after_attempt(&whole(&[0], &failed()), &at(997)));
        assert_eq!(delay, 3 * MINUTE);
        let (_, delay) = scheduled(job(1).after_attempt(&batch(&[0], &failed()), &at(997)));
        assert_eq!(delay, 3 * MINUTE);
    }

    #[test]
    fn an_attempt_that_ends_with_the_window_leaves_no_recipient_to_retry() {
        let outcome = AttemptOutcome::Recipients(vec![
            RecipientOutcome::Accepted,
            RecipientOutcome::Unconfirmed(refused()),
        ]);
        let new = completed(job(3).after_attempt(&whole(&[0, 1], &outcome), &at(1_000)));
        assert_eq!(
            outcomes(&new.state),
            [
                Some(Outcome::AcceptedByRemote),
                Some(Outcome::Unconfirmed),
                Some(Outcome::RetryExhausted),
            ]
        );
        assert_eq!(new.publish_version, Some(1));
    }

    #[test]
    fn a_window_that_closes_ends_the_recipients_that_remain() {
        let outcome = AttemptOutcome::Recipients(vec![
            RecipientOutcome::Permanent(refused()),
            RecipientOutcome::Unconfirmed(refused()),
        ]);
        let (new, _) = scheduled(job(3).after_attempt(&whole(&[0, 1], &outcome), &at(0)));
        let new = new.state.after_window_closed();
        assert_eq!(
            outcomes(&new.state),
            [
                Some(Outcome::ConfirmedFailed),
                Some(Outcome::Unconfirmed),
                Some(Outcome::RetryExhausted),
            ]
        );
        assert_eq!(new.publish_version, Some(2));
    }

    #[test]
    fn a_window_that_closes_before_any_attempt_ends_every_recipient() {
        // A Job that was never claimed has addresses and no progress.
        let queued = DeliveryState {
            progress: Vec::new(),
            ..job(2)
        };
        let new = queued.after_window_closed();
        assert_eq!(outcomes(&new.state), [Some(Outcome::RetryExhausted); 2]);
        assert_eq!(new.publish_version, Some(1));
    }

    #[test]
    fn a_claim_lost_after_its_handoff_was_recorded_backs_off_like_a_failed_attempt() {
        let (new, _) = scheduled(job(2).after_attempt(&whole(&[0, 1], &failed()), &at(0)));
        let record = handoff(&[1], false);
        let (step, unconfirmed) = new.state.after_lost_claim(Some(&record), &at(10));
        let (new, delay) = scheduled(step);
        assert_eq!(unconfirmed, 1);
        assert_eq!(delay, 20 * MINUTE);
        assert_eq!(
            outcomes(&new.state),
            [
                Some(Outcome::TemporaryFailed),
                Some(Outcome::HandoffUnconfirmedRetrying),
            ]
        );
        assert_eq!(new.publish_version, Some(2));
        let reason = |position: usize| {
            let progress = new.state.progress[position].as_ref()?;
            progress.diagnostic.reason.as_deref()
        };
        assert_eq!(reason(1), Some("claim_lost"));
    }

    #[test]
    fn a_batch_lost_after_its_handoff_was_recorded_backs_off_apart_from_the_others() {
        let record = handoff(&[0], true);
        let (step, unconfirmed) = job(2).after_lost_claim(Some(&record), &at(0));
        let (new, delay) = scheduled(step);
        assert_eq!(unconfirmed, 1);
        assert_eq!(delay, Duration::ZERO);
        assert_eq!(new.state.due(at(9).now), [1]);
        assert_eq!(new.state.due(at(10).now), [0, 1]);
    }

    #[test]
    fn a_claim_lost_without_a_recorded_handoff_leaves_the_job_due_at_once() {
        let saturated = AttemptOutcome::RelaySaturated;
        let (new, _) = scheduled(job(2).after_attempt(&batch(&[0], &failed()), &at(0)));
        let (new, delay) = scheduled(new.state.after_attempt(&batch(&[1], &saturated), &at(0)));
        assert_eq!(delay, MINUTE);

        // Both recipients still have a retry time ahead, which the Job does not wait for.
        let (step, unconfirmed) = new.state.after_lost_claim(None, &at(0));
        let (new, delay) = scheduled(step);
        assert_eq!(unconfirmed, 0);
        assert_eq!(delay, Duration::ZERO);
        assert_eq!(new.publish_version, None);
        assert_eq!(new.state.due(at(1).now), [1]);
        assert_eq!(new.state.due(at(10).now), [0, 1]);
    }

    #[test]
    fn a_claim_lost_until_the_window_closed_ends_the_job() {
        let record = handoff(&[0], false);
        let (step, unconfirmed) = job(2).after_lost_claim(Some(&record), &at(1_000));
        assert_eq!(unconfirmed, 1);
        assert_eq!(
            outcomes(&completed(step).state),
            [Some(Outcome::Unconfirmed), Some(Outcome::RetryExhausted)]
        );
    }

    /// A Job that has delivered nothing yet to this many recipients.
    fn job(recipients: usize) -> DeliveryState {
        DeliveryState {
            addresses: vec!["one@example.net".to_owned(); recipients],
            progress: vec![None; recipients],
            ..DeliveryState::default()
        }
    }

    /// The given minute of a retry window that lasts 1,000 of them.
    fn at(minute: i64) -> RetryWindow {
        RetryWindow {
            now: minute * MINUTE_MICROS,
            end: 1_000 * MINUTE_MICROS,
            policy: RetryPolicy {
                first_delay: 10 * MINUTE,
                max_delay: 60 * MINUTE,
                saturation_delay: MINUTE,
                window: 1_000 * MINUTE,
            },
        }
    }

    /// An attempt for every recipient that was due.
    fn whole<'a>(positions: &'a [usize], outcome: &'a AttemptOutcome) -> Attempt<'a> {
        Attempt {
            positions,
            relay_batch: false,
            outcome,
        }
    }

    /// An attempt for one Relay batch.
    fn batch<'a>(positions: &'a [usize], outcome: &'a AttemptOutcome) -> Attempt<'a> {
        Attempt {
            relay_batch: true,
            ..whole(positions, outcome)
        }
    }

    fn handoff(recipients: &[usize], relay_batch: bool) -> PossibleHandoff {
        PossibleHandoff {
            attempt_id: AttemptId::from_u128(1),
            recipients: recipients.to_vec(),
            relay_batch,
        }
    }

    fn failed() -> AttemptOutcome {
        AttemptOutcome::Failed {
            stage: ReplyStage::Connect,
            reason: "host_resolution_failed",
        }
    }

    fn domain_check_failed() -> AttemptOutcome {
        AttemptOutcome::DomainCheckFailed {
            stage: ReplyStage::Connect,
            failure: DomainCheckFailure::RegistryUnavailable,
            outcomes: Vec::new(),
        }
    }

    fn refused() -> DeliveryFailure {
        DeliveryFailure {
            stage: ReplyStage::Rcpt,
            reason: DeliveryReason::Rejected,
            smtp_code: Some(550),
            enhanced_status: None,
            smtp_reply_summary: None,
        }
    }

    fn outcomes(state: &DeliveryState) -> Vec<Option<Outcome>> {
        state
            .progress
            .iter()
            .map(|progress| progress.as_ref().map(|progress| progress.outcome))
            .collect()
    }

    fn completed(step: NextStep) -> NewState {
        match step {
            NextStep::Complete(new) => new,
            NextStep::Schedule(_, delay) => panic!("the Job was scheduled after {delay:?}"),
        }
    }

    fn scheduled(step: NextStep) -> (NewState, Duration) {
        match step {
            NextStep::Schedule(new, delay) => (new, delay),
            NextStep::Complete(_) => panic!("the Job was completed"),
        }
    }
}
