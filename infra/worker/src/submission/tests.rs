//! Runs the Worker's attempt against PostgreSQL with an earlier local deadline.

use std::time::Duration;

use anyhow::{Context, Result};
use haku_id::{InstanceId, JobId, MailAccountId, SubmissionId, WorkerId};
use haku_jobs::{
    activation::ActivationVerifier,
    authority::DEFAULT_RENEW_INTERVAL,
    claims::{CLAIM_SECONDS, DEFAULT_INSTANCE_CLAIM_LIMIT},
    retry::RetryPolicy,
};
use serde_json::json;
use sqlx::{
    AssertSqlSafe,
    postgres::PgConnectOptions,
    types::{Json, Text},
};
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
    sqlx::query("CREATE TABLE domain_routes (domain text, instance_id text)")
        .execute(&registry)
        .await?;
    let submission = SubmissionId::generate();
    let job = JobId::for_submission(submission);
    let (instance, worker) = (InstanceId::generate(), WorkerId::generate());
    sqlx::query(
        "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, submission_id,
                           message_object, message_size, envelope_sender, recipients, expires_at)
         VALUES ($1, $2, 'claims.example.test', $3, $4, 'object', 12,
                 'from@claims.example.test',
                 '{\"addresses\":[\"one@example.net\"],\"progress\":[null],\"failed_attempts\":2}',
                 clock_timestamp() + interval '1 day')",
    )
    .bind(Text(job))
    .bind(Text(instance))
    .bind(Text(MailAccountId::generate()))
    .bind(Text(submission))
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
    let delivery = SubmissionDelivery::new(directory.path().to_owned(), verifier, None);

    let mut blocker = registry.begin().await?;
    // Stall the ownership check and every renewal, as if their replies were delayed.
    sqlx::query("LOCK TABLE domain_routes IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *blocker)
        .await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 147))")
        .bind(Text(instance))
        .execute(&mut *blocker)
        .await?;
    // Simulate the last two seconds of the local claim (120 s less the 10 s margin).
    let claiming_at = Instant::now()
        .checked_sub(Duration::from_secs(CLAIM_SECONDS - 12))
        .context("the monotonic clock is too young to place the claim in the past")?;
    tokio::time::timeout(
        Duration::from_secs(8),
        delivery.attempt(&queue, &sending, claim, claiming_at, DEFAULT_RENEW_INTERVAL),
    )
    .await
    .context("Worker did not stop the attempt at its local deadline")?;
    blocker.rollback().await?;

    assert_untouched_then_recovered(&registry, &queue, job).await
}

async fn assert_untouched_then_recovered(
    registry: &PgPool,
    queue: &DeliveryQueue<'_>,
    job: JobId,
) -> Result<()> {
    let untouched: bool = sqlx::query_scalar(
        "SELECT claim_expires_at > clock_timestamp() AND checkpointed_attempt_id IS NULL
                AND possible_handoff IS NULL AND completed_at IS NULL AND due_at = created_at
                AND recipients->'failed_attempts' = '2'::jsonb AND recipients->'progress' = '[null]'
                AND pending_compute_updates = '[]'
         FROM jobs WHERE job_id = $1",
    )
    .bind(Text(job))
    .fetch_one(registry)
    .await?;
    assert!(untouched, "the cancelled attempt wrote a checkpoint");
    sqlx::query("UPDATE jobs SET claim_expires_at = clock_timestamp() WHERE job_id = $1")
        .bind(Text(job))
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
    .bind(Text(job))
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
async fn setup_job(registry: &PgPool, addresses: &[&str]) -> Result<InstanceId> {
    sqlx::raw_sql(
        "CREATE TABLE jobs (LIKE public.jobs INCLUDING ALL);
         CREATE TABLE completed_jobs (LIKE public.completed_jobs INCLUDING ALL);
         CREATE TABLE domains (LIKE public.domains INCLUDING ALL);
         CREATE TABLE sending_activations (LIKE public.sending_activations INCLUDING ALL);
         CREATE VIEW domain_routes AS SELECT name AS domain, instance_id FROM domains;
         CREATE FUNCTION lock_sending_domain(domain_name text) RETURNS text LANGUAGE sql
           AS $$ SELECT instance_id FROM domains WHERE name = domain_name FOR SHARE $$;",
    )
    .execute(registry)
    .await?;
    let submission = SubmissionId::generate();
    let instance = InstanceId::generate();
    sqlx::query("INSERT INTO domains (name, instance_id) VALUES ($1, $2)")
        .bind(SENDER_DOMAIN)
        .bind(Text(instance))
        .execute(registry)
        .await?;
    sqlx::query(
        "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, submission_id,
                           outbox_version, message_object, message_size, envelope_sender,
                           recipients, expires_at)
         VALUES ($1, $2, $3, $7, $8, 1,
                 $4, $5, 'sender@sender.example.test', $6,
                 clock_timestamp() + interval '1 day')",
    )
    .bind(Text(JobId::for_submission(submission)))
    .bind(Text(instance))
    .bind(SENDER_DOMAIN)
    .bind(OBJECT)
    .bind(i64::try_from(MESSAGE.len())?)
    .bind(Json(json!({"addresses": addresses})))
    .bind(Text(MailAccountId::generate()))
    .bind(Text(submission))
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
