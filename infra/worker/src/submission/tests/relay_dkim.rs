//! Checks that Worker defers an unsigned Submission once its Domain sends through the Haku relay.

use anyhow::{Context, Result};
use haku_id::WorkerId;
use haku_jobs::{
    activation::ActivationVerifier, authority::DEFAULT_RENEW_INTERVAL,
    claims::DEFAULT_INSTANCE_CLAIM_LIMIT, retry::RetryPolicy,
};
use serde_json::json;
use sqlx::types::{Json, Text};

use super::{
    super::{DeliveryQueue, Instant, SendingConfig, SubmissionDelivery},
    OBJECT, SENDER_DOMAIN, setup_job, with_registry,
};

#[tokio::test]
async fn an_unsigned_submission_is_deferred_when_its_domain_switches_to_the_relay() -> Result<()> {
    with_registry(|registry| async move {
        // Queued while the Domain had no relay: Compute admitted it without a Haku signature.
        let instance = setup_job(&registry, &["one@example.net"]).await?;
        let unsigned: bool =
            sqlx::query_scalar("SELECT NOT haku_dkim_signed FROM jobs WHERE instance_id = $1")
                .bind(Text(instance))
                .fetch_one(&registry)
                .await?;
        assert!(unsigned, "the queued Submission carries no Haku signature");
        let worker = WorkerId::generate();
        let queue = DeliveryQueue::new(
            &registry,
            worker,
            DEFAULT_INSTANCE_CLAIM_LIMIT,
            RetryPolicy::default(),
        );
        let claim = queue.claim().await?.context("the Job is not due")?;

        // The Domain then switches to the Haku relay.
        sqlx::query(
            "INSERT INTO sending_activations (domain, instance_id, connection_name,
                 connection_kind, connection_settings, credential_fingerprint, credential_salt,
                 activation_generation)
             VALUES ($1, $2, 'relay', 'haku_relay', $3, '', '', 1)",
        )
        .bind(SENDER_DOMAIN)
        .bind(Text(instance))
        .bind(Json(json!({"kind": "haku_relay"})))
        .execute(&registry)
        .await?;
        let config = tempfile::tempdir()?;
        let storage = tempfile::tempdir()?;
        std::fs::write(
            config.path().join("connections.json"),
            json!({"connections": {"relay": {"kind": "haku_relay"}}, "assignments": {}})
                .to_string(),
        )?;
        let sending = SendingConfig::read_for_test(&config.path().join("connections.json"))?;
        let verifier =
            ActivationVerifier::new(registry.clone(), worker, sending.loaded_connections(true));
        let delivery = SubmissionDelivery::new(storage.path().to_owned(), verifier, None);

        delivery
            .attempt(
                &queue,
                &sending,
                claim,
                Instant::now(),
                DEFAULT_RENEW_INTERVAL,
            )
            .await;

        let (attempt, retained, deferred): (Option<serde_json::Value>, bool, bool) =
            sqlx::query_as(
                "SELECT recipients #> '{progress,0}', message_object = $1,
                        due_at > clock_timestamp() AND claimed_by IS NULL
                        AND possible_handoff IS NULL AND completed_at IS NULL
                 FROM jobs WHERE instance_id = $2",
            )
            .bind(OBJECT)
            .bind(Text(instance))
            .fetch_one(&registry)
            .await?;
        let attempt = attempt.context("the attempt recorded no progress")?;
        assert_eq!(attempt["outcome"], "deferred_not_ready");
        assert_eq!(attempt["reason"], "dkim_required_for_relay");
        assert!(retained, "the Message stays queued");
        assert!(
            deferred,
            "the Job is released for a later retry, with no handoff"
        );
        let finished: i64 = sqlx::query_scalar("SELECT count(*) FROM completed_jobs")
            .fetch_one(&registry)
            .await?;
        assert_eq!(finished, 0);
        Ok(())
    })
    .await
}
