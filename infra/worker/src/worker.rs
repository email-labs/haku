//! Polls the Job queue and runs delivery, cleanup and status update tasks.

use std::{sync::Arc, time::Duration};

use anyhow::Result;
use haku_id::WorkerId;
use haku_jobs::{activation::ActivationVerifier, submission::DeliveryQueue, test_send::TestQueue};
use sqlx::PgPool;
use tokio::{
    task::JoinSet,
    time::{Instant, MissedTickBehavior},
};

use crate::{
    config::{Config, SendingConfig},
    diagnostics::report_registry_error,
    submission::{self, SubmissionDelivery},
    test_send::{self, TestSendDelivery},
    updates::ComputeUpdates,
};

/// Bound the number of open SMTP exchanges per Worker in addition to the per-Instance limit.
const CONCURRENT_ATTEMPTS: usize = 16;
/// Keep administrator-facing tests responsive without repeatedly querying the registry.
const QUEUE_POLL_INTERVAL: Duration = Duration::from_secs(1);

pub(crate) struct Worker {
    registry: PgPool,
    id: WorkerId,
    config: Config,
    pub(crate) submissions: SubmissionDelivery,
    test_sends: TestSendDelivery,
    updates: ComputeUpdates,
}

impl Worker {
    pub(crate) fn new(
        registry: PgPool,
        id: WorkerId,
        config: Config,
        verifier: ActivationVerifier,
    ) -> Result<Arc<Self>> {
        let test_sends = TestSendDelivery::new(
            &config.message_directory,
            config.relay.clone(),
            &config.compute_url,
            config.compute_secret.clone(),
        )?;
        let submissions = SubmissionDelivery::new(
            config.message_directory.clone(),
            verifier,
            config.relay.clone(),
        );
        let updates = ComputeUpdates::new(
            &config.compute_url,
            config.compute_secret.clone(),
            config.update_timeout,
        )?;
        Ok(Arc::new(Self {
            registry,
            id,
            config,
            submissions,
            test_sends,
            updates,
        }))
    }

    pub(crate) fn sending(&self) -> &SendingConfig {
        &self.config.sending
    }

    pub(crate) async fn run(self: &Arc<Self>, wake: &tokio::sync::Notify) {
        let mut tick = tokio::time::interval(QUEUE_POLL_INTERVAL);
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut attempts = JoinSet::new();
        let mut releases = JoinSet::new();
        // Apart from delivery, so a slow or absent Compute holds up no Job.
        let mut updates = JoinSet::new();
        loop {
            tokio::select! {
                () = next_poll(&mut tick, wake) => {
                    self.poll_test_sends(&mut attempts).await;
                    self.poll_submissions(&mut attempts).await;
                    if releases.is_empty() {
                        let worker = Arc::clone(self);
                        releases.spawn(async move {
                            worker.test_sends.release_objects(&worker.test_queue()).await;
                        });
                    }
                    if updates.is_empty() {
                        let worker = Arc::clone(self);
                        updates.spawn(async move {
                            worker.updates.send(&worker.delivery_queue()).await;
                        });
                    }
                }
                Some(finished) = attempts.join_next() => report_task(finished),
                Some(finished) = releases.join_next() => report_task(finished),
                Some(finished) = updates.join_next() => report_task(finished),
            }
        }
    }

    async fn poll_test_sends(self: &Arc<Self>, attempts: &mut JoinSet<()>) {
        let queue = self.test_queue();
        test_send::recover(&queue).await;
        while attempts.len() < CONCURRENT_ATTEMPTS {
            let claiming_at = Instant::now();
            let claim = match queue.claim().await {
                Ok(Some(claim)) => claim,
                Ok(None) => break,
                Err(error) => {
                    report_registry_error("sending.test_claim_failed", &error);
                    break;
                }
            };
            let worker = Arc::clone(self);
            attempts.spawn(async move {
                worker
                    .test_sends
                    .attempt(
                        &worker.test_queue(),
                        &worker.config.sending,
                        claim,
                        claiming_at,
                        worker.config.claim_renew_interval,
                    )
                    .await;
            });
        }
    }

    async fn poll_submissions(self: &Arc<Self>, attempts: &mut JoinSet<()>) {
        let queue = self.delivery_queue();
        submission::recover(&queue).await;
        submission::expire(&queue).await;
        if let Err(error) = queue
            .prune_diagnostics(self.config.diagnostic_retention)
            .await
        {
            report_registry_error("job.diagnostic_prune_failed", &error);
        }
        while attempts.len() < CONCURRENT_ATTEMPTS {
            let claiming_at = Instant::now();
            let claim = match queue.claim().await {
                Ok(Some(claim)) => claim,
                Ok(None) => break,
                Err(error) => {
                    report_registry_error("job.claim_failed", &error);
                    break;
                }
            };
            let worker = Arc::clone(self);
            attempts.spawn(async move {
                worker
                    .submissions
                    .attempt(
                        &worker.delivery_queue(),
                        &worker.config.sending,
                        claim,
                        claiming_at,
                        worker.config.claim_renew_interval,
                    )
                    .await;
            });
        }
    }

    fn test_queue(&self) -> TestQueue<'_> {
        TestQueue::new(&self.registry, self.id, self.config.instance_claim_limit)
    }

    fn delivery_queue(&self) -> DeliveryQueue<'_> {
        DeliveryQueue::new(
            &self.registry,
            self.id,
            self.config.instance_claim_limit,
            self.config.retry,
        )
    }
}

async fn next_poll(tick: &mut tokio::time::Interval, wake: &tokio::sync::Notify) {
    tokio::select! {
        _tick = tick.tick() => {}
        () = wake.notified() => {}
    }
}

fn report_task(result: Result<(), tokio::task::JoinError>) {
    if let Err(_error) = result {
        tracing::error!(event = "job.task_failed", "Job task failed");
    }
}
