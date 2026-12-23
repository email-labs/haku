//! Runs delivery attempts of an in-memory Job, with the clock paused and the registry's answers
//! scripted.

use std::{
    borrow::Cow,
    collections::VecDeque,
    io,
    sync::{Arc, Mutex},
    time::Duration,
};

use haku_jobs::{
    attempt::{self, JobAttempt, SaveResult},
    authority::ClaimAuthority,
    claims::JobRegistryError,
};
use tokio::time::{Instant, sleep};
use tracing::{Instrument as _, instrument::WithSubscriber as _};

const SECOND: Duration = Duration::from_secs(1);

/// What the attempt asked of the Job, in order. Each delivery numbers its outcome.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Step {
    Delivered(usize),
    Logged(usize),
    Saving(usize),
}
use Step::{Delivered, Logged, Saving};

struct Outcome {
    delivery: usize,
    has_handoff_result: bool,
    interrupted: bool,
}

/// A Job whose delivery reaches the handoff, takes a while to answer and reports what happened.
struct InMemoryJob {
    /// Whether the registry renews the claim or rejects it, 30 seconds after it was requested.
    renews: bool,
    seconds_before_handoff: u32,
    seconds_after_handoff: u32,
    has_handoff_result: bool,
    interrupted: bool,
    seconds_to_save: u32,
    /// The answer to each save, then `Saved` to any further one.
    saves: Mutex<VecDeque<SaveResult>>,
    steps: Mutex<Vec<Step>>,
}

impl Default for InMemoryJob {
    fn default() -> Self {
        Self {
            renews: true,
            seconds_before_handoff: 1,
            seconds_after_handoff: 1,
            has_handoff_result: true,
            interrupted: false,
            seconds_to_save: 0,
            saves: Mutex::default(),
            steps: Mutex::default(),
        }
    }
}

impl InMemoryJob {
    fn record(&self, step: Step) {
        self.steps
            .lock()
            .expect("no test thread panicked")
            .push(step);
    }

    /// Runs one attempt and returns what it did, what it reported and how long it took.
    async fn attempt(self) -> Attempted {
        let log = Log::default();
        let writer = log.clone();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .flatten_event(true)
            .with_writer(move || writer.clone())
            .finish();
        let start = Instant::now();
        async {
            let span = tracing::info_span!("delivery", job_id = "job");
            attempt::run(&self, start).instrument(span).await;
        }
        .with_subscriber(subscriber)
        .await;
        Attempted {
            steps: self.steps.into_inner().expect("no test thread panicked"),
            lost_claims: log.lost_claims(),
            seconds: start.elapsed().as_secs(),
        }
    }
}

impl JobAttempt for InMemoryJob {
    type Outcome = Outcome;

    fn renew(&self) -> impl Future<Output = Result<bool, JobRegistryError>> + Send {
        std::future::ready(Ok(self.renews))
    }

    async fn deliver(&self, authority: &ClaimAuthority) -> Outcome {
        let delivery = {
            let mut steps = self.steps.lock().expect("no test thread panicked");
            let delivery = steps.len();
            steps.push(Delivered(delivery));
            delivery
        };
        let stopped = Outcome {
            delivery,
            has_handoff_result: false,
            interrupted: self.interrupted,
        };
        tokio::select! {
            () = authority.cancellation().cancelled() => return stopped,
            () = sleep(self.seconds_before_handoff * SECOND) => {}
        }
        if self.interrupted {
            return stopped;
        }
        if !authority.authorize_handoff(async { true }).await {
            return stopped;
        }
        sleep(self.seconds_after_handoff * SECOND).await;
        Outcome {
            delivery,
            has_handoff_result: self.has_handoff_result,
            interrupted: false,
        }
    }

    async fn save(&self, outcome: &Outcome) -> SaveResult {
        self.record(Saving(outcome.delivery));
        sleep(self.seconds_to_save * SECOND).await;
        self.saves
            .lock()
            .expect("no test thread panicked")
            .pop_front()
            .unwrap_or(SaveResult::Saved)
    }

    fn has_handoff_result(&self, outcome: &Outcome) -> bool {
        outcome.has_handoff_result
    }

    fn is_interrupted(&self, outcome: &Outcome) -> bool {
        outcome.interrupted
    }

    fn stopped_stage(&self, _outcome: &Outcome) -> Cow<'static, str> {
        "data".into()
    }

    fn log_attempt(&self, outcome: &Outcome) {
        self.record(Logged(outcome.delivery));
    }
}

#[derive(Debug, PartialEq, Eq)]
struct Attempted {
    steps: Vec<Step>,
    lost_claims: Vec<LostClaim>,
    seconds: u64,
}

#[derive(Debug, PartialEq, Eq)]
struct LostClaim {
    stage: String,
    stopped_before_handoff: bool,
}

/// Captures what an operator sees.
#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl io::Write for Log {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0
            .lock()
            .expect("no test thread panicked")
            .extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Log {
    /// Reads every line as a lost claim, since the module logs nothing else.
    fn lost_claims(&self) -> Vec<LostClaim> {
        let written = self.0.lock().expect("no test thread panicked");
        serde_json::Deserializer::from_slice(&written)
            .into_iter::<serde_json::Value>()
            .map(|line| {
                let line = line.expect("each log line is JSON");
                assert_eq!(line["event"], "job.claim_lost");
                assert_eq!(line["level"], "WARN");
                assert_eq!(line["span"]["job_id"], "job");
                LostClaim {
                    stage: line["stage"].as_str().expect("a stage").to_owned(),
                    stopped_before_handoff: line["stopped_before_handoff"]
                        .as_bool()
                        .expect("whether delivery stopped before the handoff"),
                }
            })
            .collect()
    }
}

fn lost_before_handoff() -> Vec<LostClaim> {
    vec![LostClaim {
        stage: "data".to_owned(),
        stopped_before_handoff: true,
    }]
}

fn lost_after_handoff() -> Vec<LostClaim> {
    vec![LostClaim {
        stage: "final_reply".to_owned(),
        stopped_before_handoff: false,
    }]
}

#[tokio::test(start_paused = true)]
async fn a_delivery_is_logged_and_then_saved_once() {
    let attempted = InMemoryJob::default().attempt().await;
    assert_eq!(attempted.steps, [Delivered(0), Logged(0), Saving(0)]);
    assert_eq!(attempted.lost_claims, []);
}

#[tokio::test(start_paused = true)]
async fn a_claim_lost_before_the_handoff_leaves_the_job_to_recovery() {
    let attempted = InMemoryJob {
        renews: false,
        seconds_before_handoff: 60,
        ..InMemoryJob::default()
    }
    .attempt()
    .await;
    assert_eq!(attempted.steps, [Delivered(0)]);
    assert_eq!(attempted.lost_claims, lost_before_handoff());
    assert_eq!(attempted.seconds, 30, "delivery stops at the rejection");
}

#[tokio::test(start_paused = true)]
async fn a_claim_lost_after_the_handoff_still_saves_the_outcome() {
    // The registry still takes this outcome, or finds that a takeover has replaced the claim.
    for answer in [SaveResult::Saved, SaveResult::ClaimLost] {
        let attempted = InMemoryJob {
            renews: false,
            seconds_after_handoff: 60,
            saves: Mutex::new([answer].into()),
            ..InMemoryJob::default()
        }
        .attempt()
        .await;
        assert_eq!(attempted.steps, [Delivered(0), Logged(0), Saving(0)]);
        assert_eq!(attempted.lost_claims, lost_after_handoff(), "{answer:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_crossed_handoff_without_a_result_counts_as_not_crossed() {
    let attempted = InMemoryJob {
        renews: false,
        seconds_after_handoff: 60,
        has_handoff_result: false,
        ..InMemoryJob::default()
    }
    .attempt()
    .await;
    assert_eq!(attempted.steps, [Delivered(0)]);
    assert_eq!(attempted.lost_claims, lost_before_handoff());
}

#[tokio::test(start_paused = true)]
async fn only_a_save_after_the_handoff_can_outlast_the_claim() {
    let slow_save = |has_handoff_result| {
        InMemoryJob {
            has_handoff_result,
            seconds_to_save: 200,
            ..InMemoryJob::default()
        }
        .attempt()
    };
    let before = slow_save(false).await;
    assert_eq!(before.steps, [Delivered(0), Logged(0), Saving(0)]);
    assert_eq!(before.lost_claims, lost_before_handoff());
    // 120 seconds of claim less the 10 second margin.
    assert_eq!(before.seconds, 110);

    let after = slow_save(true).await;
    assert_eq!(after.steps, [Delivered(0), Logged(0), Saving(0)]);
    assert_eq!(after.lost_claims, []);
    assert_eq!(after.seconds, 202, "the save runs to its end");
}

#[tokio::test(start_paused = true)]
async fn a_failed_save_is_retried_once_with_the_same_outcome() {
    // Two failures leave the Job to recovery, which is not a lost claim.
    for second in [SaveResult::Saved, SaveResult::Failed] {
        for has_handoff_result in [true, false] {
            let attempted = InMemoryJob {
                has_handoff_result,
                saves: Mutex::new([SaveResult::Failed, second].into()),
                ..InMemoryJob::default()
            }
            .attempt()
            .await;
            assert_eq!(
                attempted.steps,
                [Delivered(0), Logged(0), Saving(0), Saving(0)]
            );
            assert_eq!(attempted.lost_claims, [], "{second:?}");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_save_that_finds_the_claim_gone_is_reported_and_not_retried() {
    for (has_handoff_result, lost) in [(true, lost_after_handoff()), (false, lost_before_handoff())]
    {
        let attempted = InMemoryJob {
            has_handoff_result,
            saves: Mutex::new([SaveResult::ClaimLost].into()),
            ..InMemoryJob::default()
        }
        .attempt()
        .await;
        assert_eq!(attempted.steps, [Delivered(0), Logged(0), Saving(0)]);
        assert_eq!(attempted.lost_claims, lost);
    }
}

#[tokio::test(start_paused = true)]
async fn an_interrupted_delivery_leaves_the_job_to_recovery() {
    // Delivery can notice an interrupted claim while local authority still looks live, or after
    // cancellation ends it. Either way nothing is saved and the lost claim is reported once.
    for (renews, seconds_before_handoff) in [(true, 1), (false, 60)] {
        let attempted = InMemoryJob {
            renews,
            seconds_before_handoff,
            interrupted: true,
            ..InMemoryJob::default()
        }
        .attempt()
        .await;
        assert_eq!(attempted.steps, [Delivered(0)]);
        assert_eq!(attempted.lost_claims, lost_before_handoff());
    }
}
