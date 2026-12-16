//! Runs the Worker's attempt against PostgreSQL with an earlier local deadline.

use std::time::Duration;

use anyhow::{Context, Result};
use haku_jobs::{
    activation::ActivationVerifier,
    reputation::ReputationPolicy,
    retry::RetryPolicy,
    test_send::{CLAIM_SECONDS, DEFAULT_INSTANCE_CLAIM_LIMIT},
};
use serde_json::json;
use sqlx::{AssertSqlSafe, postgres::PgConnectOptions, types::Json};
use uuid::Uuid;

use super::{Checkpointed, DeliveryQueue, Instant, PgPool, SendingConfig, SubmissionDelivery};

#[tokio::test]
async fn local_expiry_before_handoff_leaves_the_job_to_recovery() -> Result<()> {
    let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
        return Ok(());
    };
    let admin = PgPool::connect(&url).await?;
    let schema = format!("worker_claims_{}", Uuid::new_v4().simple());
    sqlx::query(AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&admin)
        .await?;
    let result = tokio::spawn({
        let schema = schema.clone();
        async move { expire_attempt(&url, &schema).await }
    })
    .await;
    let cleanup = sqlx::query(AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await;
    result??;
    cleanup?;
    Ok(())
}

async fn expire_attempt(url: &str, schema: &str) -> Result<()> {
    let options: PgConnectOptions = url.parse()?;
    let registry =
        PgPool::connect_with(options.options([("search_path", format!("{schema},public"))]))
            .await?;
    sqlx::query("CREATE TABLE jobs (LIKE public.jobs INCLUDING ALL)")
        .execute(&registry)
        .await?;
    sqlx::query("CREATE TABLE domain_routes (domain text, instance_id uuid)")
        .execute(&registry)
        .await?;
    let (job, instance, worker) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    sqlx::query(
        "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, submission_id,
                           message_object, message_size, envelope_sender, recipients, expires_at)
         VALUES ($1, $2, 'claims.example.test', 'synthetic', $1::uuid::text, 'object', 12,
                 'from@claims.example.test',
                 '{\"addresses\":[\"one@example.net\"],\"progress\":[null],\"failed_attempts\":2}',
                 clock_timestamp() + interval '1 day')",
    )
    .bind(job)
    .bind(instance)
    .execute(&registry)
    .await?;
    let queue = DeliveryQueue::new(
        &registry,
        worker,
        DEFAULT_INSTANCE_CLAIM_LIMIT,
        RetryPolicy::default(),
    );
    let claim = queue.claim().await?.context("the Job is not due")?;
    let sending = SendingConfig::default();
    let directory = tempfile::tempdir()?;
    let verifier =
        ActivationVerifier::new(registry.clone(), worker, sending.loaded_connections(false));
    let delivery = SubmissionDelivery::new(
        registry.clone(),
        directory.path().to_owned(),
        verifier,
        None,
        &ReputationPolicy::self_hosted_disabled(),
    );

    let mut blocker = registry.begin().await?;
    // Stall the ownership check and every renewal, as if their replies were delayed.
    sqlx::query("LOCK TABLE domain_routes IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *blocker)
        .await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 147))")
        .bind(instance)
        .execute(&mut *blocker)
        .await?;
    // Simulate the last two seconds of the local claim (120 s less the 10 s margin).
    let claiming_at = Instant::now()
        .checked_sub(Duration::from_secs(CLAIM_SECONDS - 12))
        .context("the monotonic clock is too young to place the claim in the past")?;
    tokio::time::timeout(
        Duration::from_secs(8),
        delivery.attempt(&queue, &sending, claim, claiming_at),
    )
    .await
    .context("Worker did not stop the attempt at its local deadline")?;
    blocker.rollback().await?;

    assert_untouched_then_recovered(&registry, &queue, job).await
}

async fn assert_untouched_then_recovered(
    registry: &PgPool,
    queue: &DeliveryQueue<'_>,
    job: Uuid,
) -> Result<()> {
    let untouched: bool = sqlx::query_scalar(
        "SELECT claim_expires_at > clock_timestamp() AND checkpointed_attempt_id IS NULL
                AND possible_handoff IS NULL AND completed_at IS NULL AND due_at = created_at
                AND recipients->'failed_attempts' = '2'::jsonb AND recipients->'progress' = '[null]'
                AND pending_compute_updates = '[]'
         FROM jobs WHERE job_id = $1",
    )
    .bind(job)
    .fetch_one(registry)
    .await?;
    assert!(untouched, "the cancelled attempt wrote a checkpoint");
    sqlx::query("UPDATE jobs SET claim_expires_at = clock_timestamp() WHERE job_id = $1")
        .bind(job)
        .execute(registry)
        .await?;
    let recovered = queue.recover().await?;
    let [recovered] = recovered.as_slice() else {
        anyhow::bail!("expected one takeover, got {recovered:?}");
    };
    let Checkpointed::Scheduled(retry) = &recovered.saved else {
        anyhow::bail!("expected an immediate retry, got {recovered:?}");
    };
    assert_eq!(retry.retry_delay, Duration::ZERO);
    let failed_attempts: i32 = sqlx::query_scalar(
        "SELECT (recipients->>'failed_attempts')::int FROM jobs WHERE job_id = $1",
    )
    .bind(job)
    .fetch_one(registry)
    .await?;
    assert_eq!(failed_attempts, 2);
    assert_eq!(queue.due_updates().await?, []);
    assert_eq!(
        queue.claim().await?.context("the Job is not due")?.job_id,
        job
    );
    Ok(())
}

mod ownership;
mod relay_dkim;

/// The Domain that owns the fixture Job.
const SENDER_DOMAIN: &str = "sender.example.test";
const MESSAGE: &str = "Hello\r\n";
const OBJECT: &str = "0000000000000000000000000000000000000000000000000000000000000156";

/// Runs `test` against a private Registry schema that is dropped afterwards, even on failure.
async fn with_registry<F, Fut>(test: F) -> Result<()>
where
    F: FnOnce(PgPool) -> Fut,
    Fut: std::future::Future<Output = Result<()>> + Send + 'static,
{
    let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
        return Ok(());
    };
    let admin = PgPool::connect(&url).await?;
    let schema = format!("worker_{}", Uuid::new_v4().simple());
    sqlx::query(AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&admin)
        .await?;
    let options: PgConnectOptions = url.parse()?;
    let registry =
        PgPool::connect_with(options.options([("search_path", format!("{schema},public"))]))
            .await?;
    let result = tokio::spawn(test(registry.clone())).await;
    registry.close().await;
    let cleanup = sqlx::query(AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await;
    result??;
    cleanup?;
    Ok(())
}

/// Queues a Job for the fixture Domain, which its Instance owns, and returns that Instance.
async fn setup_job(registry: &PgPool, addresses: &[&str]) -> Result<Uuid> {
    sqlx::raw_sql(
        "CREATE TABLE jobs (LIKE public.jobs INCLUDING ALL);
         CREATE TABLE completed_jobs (LIKE public.completed_jobs INCLUDING ALL);
         CREATE TABLE domains (LIKE public.domains INCLUDING ALL);
         CREATE TABLE sending_activations (LIKE public.sending_activations INCLUDING ALL);
         CREATE VIEW domain_routes AS SELECT name AS domain, instance_id FROM domains;
         CREATE FUNCTION lock_sending_domain(domain_name text) RETURNS uuid LANGUAGE sql
           AS $$ SELECT instance_id FROM domains WHERE name = domain_name FOR SHARE $$;",
    )
    .execute(registry)
    .await?;
    let (job, instance) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO domains (name, instance_id) VALUES ($1, $2)")
        .bind(SENDER_DOMAIN)
        .bind(instance)
        .execute(registry)
        .await?;
    sqlx::query(
        "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, submission_id,
                           outbox_version, message_object, message_size, envelope_sender,
                           recipients, expires_at)
         VALUES ($1, $2, $3, 'synthetic', $1::uuid::text, 1,
                 $4, $5, 'sender@sender.example.test', $6,
                 clock_timestamp() + interval '1 day')",
    )
    .bind(job)
    .bind(instance)
    .bind(SENDER_DOMAIN)
    .bind(OBJECT)
    .bind(i64::try_from(MESSAGE.len())?)
    .bind(Json(json!({"addresses": addresses})))
    .execute(registry)
    .await?;
    Ok(instance)
}

#[test]
fn grouped_attempt_and_deferral_logs_are_correlated_and_redacted() -> Result<()> {
    use super::{Retry, groups, log_group, log_scheduled};
    use haku_core::delivery::Outcome;
    use haku_jobs::progress::{Diagnostic, RecipientProgress};
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct Buffer(Arc<Mutex<Vec<u8>>>);
    impl std::io::Write for Buffer {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0
                .lock()
                .expect("log buffer is not poisoned")
                .extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let buffer = Buffer::default();
    let writer = buffer.clone();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_writer(move || writer.clone())
        .finish();
    tracing::subscriber::with_default(subscriber, || {
        let _span = tracing::info_span!(
            "submission_delivery",
            instance_id = "instance",
            submission_id = "submission",
            job_id = "job",
            claim_generation = 3,
            attempt_id = "attempt",
            destination_domain = "example.test"
        )
        .entered();
        let progress = RecipientProgress {
            outcome: Outcome::ConfirmedFailed,
            delivery_uncertain: false,
            terminal_reason: None,
            diagnostic: Diagnostic {
                stage: Some("rcpt".into()),
                reason: Some("rejected".into()),
                smtp_code: Some(550),
                enhanced_status: Some("5.1.1".into()),
                smtp_reply_summary: Some("secret@example.test".into()),
            },
        };
        for (group, count) in groups(vec![progress.clone(), progress]) {
            log_group(&group, count);
        }
        log_scheduled(
            None,
            None,
            &Retry {
                next_retry_at: "tomorrow".into(),
                retry_delay: Duration::from_secs(60),
                expires_at: "later".into(),
                queue_age_ms: 100,
                eligible_recipients: 2,
            },
        );
    });
    let bytes = buffer.0.lock().expect("log buffer is not poisoned").clone();
    let output = String::from_utf8(bytes)?;
    assert!(!output.contains("secret@example.test"));
    let events = output
        .lines()
        .map(serde_json::from_str::<serde_json::Value>)
        .collect::<std::result::Result<Vec<_>, _>>()?;
    assert_eq!(events.len(), 2);
    for event in &events {
        for field in [
            "instance_id",
            "submission_id",
            "job_id",
            "claim_generation",
            "attempt_id",
            "destination_domain",
        ] {
            assert!(!event["span"][field].is_null(), "missing {field}");
        }
    }
    assert_eq!(events[0]["event"], "delivery.attempt");
    assert_eq!(events[0]["recipient_count"], 2);
    for field in ["outcome", "stage", "smtp_code", "enhanced_status", "reason"] {
        assert!(!events[0][field].is_null(), "missing {field}");
    }
    assert_eq!(events[1]["event"], "job.deferred");
    for field in [
        "next_retry_at",
        "retry_delay_s",
        "expires_at",
        "queue_age_ms",
    ] {
        assert!(!events[1][field].is_null(), "missing {field}");
    }
    Ok(())
}

#[test]
fn suppressed_outcomes_merge_in_original_recipient_order() {
    use std::collections::HashSet;

    use haku_delivery::{DeliveryFailure, DeliveryReason, RecipientOutcome};
    use haku_telemetry::redact::ReplyStage;

    use super::{merge_suppressed_outcomes, suppressed_outcome};

    let all = vec![
        "first@example.net".to_owned(),
        "Blocked@Example.Net".to_owned(),
        "third@example.net".to_owned(),
    ];
    let suppressed = HashSet::from(["blocked@example.net".to_owned()]);
    let temp_failure = RecipientOutcome::Temporary(DeliveryFailure {
        stage: ReplyStage::Rcpt,
        reason: DeliveryReason::Rejected,
        smtp_code: Some(450),
        enhanced_status: None,
        smtp_reply_summary: None,
    });
    let merged = merge_suppressed_outcomes(
        &all,
        &suppressed,
        vec![RecipientOutcome::Accepted, temp_failure.clone()],
    );
    assert_eq!(
        merged,
        vec![
            RecipientOutcome::Accepted,
            suppressed_outcome(),
            temp_failure,
        ]
    );
}

#[test]
fn reputation_events_include_accepted_recipients_and_smtp_or_dns_hard_bounces() {
    use haku_delivery::{DeliveryFailure, DeliveryReason, RecipientOutcome};
    use haku_jobs::reputation::ReputationEventKind;
    use haku_telemetry::redact::ReplyStage;

    use super::reputation_event_for_outcome;

    let failure = |smtp_code| DeliveryFailure {
        stage: ReplyStage::Rcpt,
        reason: DeliveryReason::Rejected,
        smtp_code,
        enhanced_status: None,
        smtp_reply_summary: None,
    };

    assert_eq!(
        reputation_event_for_outcome("ok@example.net", &RecipientOutcome::Accepted),
        Some((ReputationEventKind::AcceptedExternal, None))
    );
    assert_eq!(
        reputation_event_for_outcome(
            "bounce@example.net",
            &RecipientOutcome::Permanent(failure(Some(550)))
        ),
        Some((ReputationEventKind::HardBounce, Some("bounce@example.net")))
    );
    for reason in [DeliveryReason::NoSuchDomain, DeliveryReason::NullMx] {
        assert_eq!(
            reputation_event_for_outcome(
                "dns-bounce@example.net",
                &RecipientOutcome::Permanent(DeliveryFailure {
                    reason,
                    ..failure(None)
                }),
            ),
            Some((
                ReputationEventKind::HardBounce,
                Some("dns-bounce@example.net")
            ))
        );
    }
    assert_eq!(
        reputation_event_for_outcome(
            "no-code@example.net",
            &RecipientOutcome::Permanent(failure(None))
        ),
        None
    );
    assert_eq!(
        reputation_event_for_outcome(
            "soft@example.net",
            &RecipientOutcome::Temporary(failure(Some(451)))
        ),
        None
    );
    assert_eq!(
        reputation_event_for_outcome(
            "lost@example.net",
            &RecipientOutcome::Unconfirmed(failure(None))
        ),
        None
    );
}

#[tokio::test]
async fn relay_message_stream_prepends_feedback_id_only_when_reputation_policy_enabled()
-> Result<()> {
    use haku_jobs::reputation::{IpPool, ProbationStage};
    use tokio::io::AsyncReadExt as _;

    use super::{open_message_stream, relay_feedback_id};

    let dir = tempfile::tempdir()?;
    let path = dir.path().join("prepared.eml");
    let raw = b"DKIM-Signature: v=1; a=rsa-sha256\r\nFrom: sender@example.test\r\nTo: rcpt@example.net\r\nSubject: Hello\r\n\r\nBody text.\r\n";
    tokio::fs::write(&path, raw).await?;
    let raw_len = u64::try_from(raw.len())?;

    let instance_id = Uuid::new_v4();
    let pool = IpPool::Probation(ProbationStage::Stage1);

    // Self-hosted default (enabled == false): message bytes and length are unchanged.
    let disabled_id =
        relay_feedback_id(&ReputationPolicy::self_hosted_disabled(), instance_id, pool);
    assert_eq!(disabled_id, None);
    let (mut stream, len) = open_message_stream(&path, raw_len, disabled_id.as_ref()).await?;
    let mut delivered = Vec::new();
    stream.read_to_end(&mut delivered).await?;
    assert_eq!(len, raw_len);
    assert_eq!(delivered, raw);

    // Haku Cloud (enabled == true): Feedback-ID is prepended and length increases by header size.
    let enabled_id = relay_feedback_id(&ReputationPolicy::haku_cloud(), instance_id, pool);
    let expected_header = format!("Feedback-ID: {instance_id}:probation_stage_1:mail:haku\r\n");
    let (mut stream, len) = open_message_stream(&path, raw_len, enabled_id.as_ref()).await?;
    let mut delivered = Vec::new();
    stream.read_to_end(&mut delivered).await?;
    assert_eq!(len, u64::try_from(delivered.len())?);
    assert!(delivered.starts_with(expected_header.as_bytes()));
    assert_eq!(&delivered[expected_header.len()..], raw);

    // Idempotent when a Feedback-ID header is already present on disk.
    let existing_path = dir.path().join("already_tagged.eml");
    tokio::fs::write(&existing_path, &delivered).await?;
    let tagged_len = u64::try_from(delivered.len())?;
    let (mut stream, len) =
        open_message_stream(&existing_path, tagged_len, enabled_id.as_ref()).await?;
    let mut redelivered = Vec::new();
    stream.read_to_end(&mut redelivered).await?;
    assert_eq!(len, tagged_len);
    assert_eq!(redelivered, delivered);

    Ok(())
}
