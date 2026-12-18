//! Publishes committed Instance Outbox entries and wakes Worker through the Platform Registry.

use std::{sync::Arc, time::Duration};

use anyhow::{Context, Result};
use haku_id::InstanceId;
use haku_jobs::{
    outbox::{self, OutboxJob, PublicationError},
    test_send::JobRegistryError,
};
use haku_storage::outbox::OutboxEntry;
use tokio::{sync::Notify, time::MissedTickBehavior};

use crate::Compute;

/// Sweep after crashes and registry outages, even if no requests are arriving.
const SWEEP_INTERVAL: Duration = Duration::from_secs(30);

pub(crate) struct OutboxPublisher {
    wake: Notify,
    retry_window_days: u32,
}

impl OutboxPublisher {
    pub(crate) fn new(retry_window_days: u32) -> Self {
        Self {
            wake: Notify::new(),
            retry_window_days,
        }
    }

    pub(crate) fn submission_committed(&self) {
        self.wake.notify_one();
    }
}

#[cfg(test)]
impl Default for OutboxPublisher {
    fn default() -> Self {
        Self::new(haku_contract::DEFAULT_MAX_RETRY_WINDOW_DAYS)
    }
}

pub(crate) async fn publish(compute: Arc<Compute>) {
    let mut tick = tokio::time::interval(SWEEP_INTERVAL);
    tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _tick = tick.tick() => {}
            () = compute.outbox.wake.notified() => {}
        }
        if let Err(error) = compute.sweep_outbox().await {
            tracing::warn!(
                event = "outbox.publish_failed",
                error = %error,
                sqlstate = sqlstate(&error).as_deref(),
                "could not list Outbox flags"
            );
        }
    }
}

impl Compute {
    pub(crate) async fn sweep_outbox(&self) -> Result<()> {
        let flags = outbox::open_flags(&self.registry)
            .await
            .context("cannot read open Outbox flags")?;
        for (instance, version) in flags {
            if let Err(error) = self.drain_outbox(instance, version).await {
                tracing::warn!(
                    event = "outbox.publish_failed", instance_id = %instance, flag_version = version, error = %error,
                    sqlstate = sqlstate(&error).as_deref(),
                    "could not drain the Instance Outbox"
                );
            }
        }
        Ok(())
    }

    async fn drain_outbox(&self, instance: InstanceId, version: i64) -> Result<()> {
        self.databases
            .close_outbox(instance, version)
            .await
            .context("cannot close the Outbox version")?;
        loop {
            let entries = self
                .databases
                .outbox_batch(instance, version)
                .await
                .context("cannot read the Outbox batch")?;
            let Some(last) = entries.last() else { break };
            if let Err(error) = self.publish_outbox_batch(instance, &entries).await {
                for entry in &entries {
                    tracing::warn!(event = "outbox.publish_failed", instance_id = %instance,
                        job_id = %entry.job_id, submission_id = %entry.submission_id,
                        sqlstate = sqlstate(&error).as_deref(), "could not publish Outbox Job");
                }
                return Err(error);
            }
            self.databases
                .acknowledge_outbox(instance, last)
                .await
                .context("cannot acknowledge the published Outbox batch")?;
        }
        outbox::clear_flag(&self.registry, instance, version)
            .await
            .context("cannot clear the drained Outbox flag")?;
        Ok(())
    }

    async fn publish_outbox_batch(
        &self,
        instance: InstanceId,
        entries: &[OutboxEntry],
    ) -> Result<()> {
        let jobs: Vec<_> = entries
            .iter()
            .map(|entry| {
                Ok(OutboxJob {
                    job_id: entry.job_id,
                    submission_id: entry.submission_id,
                    mail_account_id: entry.mail_account_id,
                    sender: entry
                        .envelope_sender
                        .parse()
                        .context("invalid Outbox sender")?,
                    recipients: &entry.recipients,
                    message_object: &entry.message_object,
                    message_size: entry.message_size,
                    requires_8bit_mime: entry.has_8bit_body,
                    haku_dkim_signed: entry.haku_dkim_signed,
                    accepted_at: entry.accepted_at,
                    flag_version: entry.flag_version,
                })
            })
            .collect::<Result<_>>()?;
        let retry_window_seconds =
            i64::from(self.outbox.retry_window_days) * crate::config::SECONDS_PER_DAY;
        outbox::publish(&self.registry, instance, &jobs, retry_window_seconds).await?;
        log_published(instance, entries);
        Ok(())
    }
}

fn log_published(instance: InstanceId, entries: &[OutboxEntry]) {
    for entry in entries {
        tracing::debug!(event = "outbox.published", instance_id = %instance,
            job_id = %entry.job_id, submission_id = %entry.submission_id,
            "published Outbox Job");
    }
}

/// The PostgreSQL error code under a failure's context, the only driver detail safe to log.
fn sqlstate(error: &anyhow::Error) -> Option<String> {
    let code = if let Some(error) = error.downcast_ref::<PublicationError>() {
        error.sqlstate()
    } else {
        error.downcast_ref::<JobRegistryError>()?.sqlstate()
    };
    code.map(std::borrow::Cow::into_owned)
}
