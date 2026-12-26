//! A private Job queue on the test Registry, shared by the publication and claim tests.

use haku_id::{InstanceId, JobId, MailAccountId, SubmissionId};
use std::future::Future;

use sqlx::{AssertSqlSafe, PgPool, postgres::PgConnectOptions, types::Text};

/// Microseconds in a second, for the injected clock.
pub(crate) const MICROS_PER_SECOND: i64 = 1_000_000;

/// The retry window the tests assume: no attempt may start this long after submission.
pub(crate) const WINDOW_SECONDS: u32 = 3600;

pub(crate) type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// Runs `test` against private Job tables and drops them even when the test fails or panics.
/// Does nothing without a test Registry, which CI must provide.
pub(crate) async fn with_private_jobs<F, Fut>(test: F) -> Result<()>
where
    F: FnOnce(PgPool) -> Fut,
    Fut: Future<Output = Result<()>> + Send + 'static,
{
    let Some(url) = crate::testing::registry_url() else {
        return Ok(());
    };
    let admin = PgPool::connect(&url).await?;
    let schema = format!("claims_{}", uuid::Uuid::new_v4().simple());
    sqlx::query(AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&admin)
        .await?;
    let options: PgConnectOptions = url.parse()?;
    let registry =
        PgPool::connect_with(options.options([("search_path", format!("{schema},public"))]))
            .await?;
    // A spawned task turns a panic into an error, so the cleanup below always runs.
    let result = match sqlx::raw_sql(
        "CREATE TABLE jobs (LIKE public.jobs INCLUDING ALL);
         CREATE TABLE completed_jobs (LIKE public.completed_jobs INCLUDING ALL);",
    )
    .execute(&registry)
    .await
    {
        Ok(_) => tokio::spawn(test(registry.clone()))
            .await
            .map_err(Into::into),
        Err(error) => Err(error.into()),
    };
    registry.close().await;
    let cleanup = sqlx::query(AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await;
    result.and_then(|outcome| outcome)?;
    cleanup?;
    Ok(())
}

/// Queues one Submission Job that is due as soon as it is created, and returns its ids. It
/// expires a day after creation, which is `created_at` microseconds after the Unix epoch, or
/// the database clock when `None`.
pub(crate) async fn insert_job(
    registry: &PgPool,
    created_at: Option<i64>,
) -> Result<(JobId, InstanceId)> {
    let submission = SubmissionId::generate();
    let (job, instance) = (JobId::for_submission(submission), InstanceId::generate());
    sqlx::query(
        "INSERT INTO jobs (job_id, instance_id, domain, mail_account_id, submission_id,
                           message_object, message_size, envelope_sender, recipients,
                           created_at, due_at, expires_at)
         SELECT $1, $2, 'jobs.example.test', $4, $5, 'object', 12,
                'from@jobs.example.test', '{\"addresses\":[\"one@example.net\"]}',
                created, created, created + interval '1 day'
         FROM (SELECT coalesce('epoch'::timestamptz + $3::bigint * interval '1 microsecond',
                               clock_timestamp()) AS created) AS t",
    )
    .bind(Text(job))
    .bind(Text(instance))
    .bind(created_at)
    .bind(Text(MailAccountId::generate()))
    .bind(Text(submission))
    .execute(registry)
    .await?;
    Ok((job, instance))
}
