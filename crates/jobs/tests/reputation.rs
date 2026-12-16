//! Exercises reputation persistence using the migrated Platform Registry and Worker grants.

use haku_jobs::reputation::{
    ReputationEventKind, ReputationPolicy, SendingState, filter_suppressed_recipients,
    record_delivery_event_and_evaluate,
};
use sqlx::PgPool;
use uuid::Uuid;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[tokio::test]
async fn in_flight_outcomes_preserve_a_pause_even_after_reputation_recovers() -> Result<()> {
    let (Ok(admin_url), Ok(worker_url)) = (
        std::env::var("HAKU_TEST_REGISTRY_URL"),
        std::env::var("HAKU_TEST_WORKER_REGISTRY_URL"),
    ) else {
        return Ok(());
    };
    let admin = PgPool::connect(&admin_url).await?;
    let worker = PgPool::connect(&worker_url).await?;
    let instance = Uuid::new_v4();

    sqlx::query("INSERT INTO instances (id) VALUES ($1)")
        .bind(instance)
        .execute(&admin)
        .await?;
    let check = tokio::spawn(check_late_outcomes(admin.clone(), worker, instance)).await;

    for statement in [
        "DELETE FROM reputation_notifications WHERE instance_id = $1",
        "DELETE FROM sending_suppressions WHERE instance_id = $1",
        "DELETE FROM sending_reputation_events WHERE instance_id = $1",
        "DELETE FROM instance_sending_controls WHERE instance_id = $1",
        "DELETE FROM instances WHERE id = $1",
    ] {
        sqlx::query(statement)
            .bind(instance)
            .execute(&admin)
            .await?;
    }

    check??;
    Ok(())
}

async fn check_late_outcomes(admin: PgPool, worker: PgPool, instance: Uuid) -> Result<()> {
    // At low volume, five complaints cause an automatic pause.
    let enabled = ReputationPolicy::haku_cloud();
    let recipient = "bounced@example.test";
    for _ in 0..5 {
        record_delivery_event_and_evaluate(
            &worker,
            &enabled,
            instance,
            ReputationEventKind::SpamComplaint,
            Some(recipient),
        )
        .await?;
    }
    let paused_at: String = sqlx::query_scalar(
        "UPDATE sending_reputation_events SET occurred_at = now() - interval '8 days'
         WHERE instance_id = $1 RETURNING
             (SELECT paused_at::text FROM instance_sending_controls WHERE instance_id = $1)",
    )
    .bind(instance)
    .fetch_one(&admin)
    .await?;

    let disabled = ReputationPolicy::self_hosted_disabled();
    let (accepted, bounce) = tokio::try_join!(
        record_delivery_event_and_evaluate(
            &worker,
            &enabled,
            instance,
            ReputationEventKind::AcceptedExternal,
            None,
        ),
        record_delivery_event_and_evaluate(
            &worker,
            &disabled,
            instance,
            ReputationEventKind::HardBounce,
            Some("self-hosted@example.test"),
        ),
    )?;
    for transition in [accepted, bounce] {
        assert_eq!(transition.outcome.state, SendingState::Paused);
        assert!(transition.notification.is_none());
    }
    let saved: (String, i32, bool, i64, i64) = sqlx::query_as(
        "SELECT paused_at::text, auto_pause_count, jsonb_array_length(pause_triggers) > 0,
                (SELECT count(*) FROM reputation_notifications WHERE instance_id = $1),
                (SELECT count(*) FROM sending_reputation_events WHERE instance_id = $1)
         FROM instance_sending_controls WHERE instance_id = $1",
    )
    .bind(instance)
    .fetch_one(&admin)
    .await?;
    assert_eq!(saved, (paused_at, 1, true, 1, 7));
    let suppressed = filter_suppressed_recipients(
        &worker,
        instance,
        &[recipient.to_owned(), "self-hosted@example.test".to_owned()],
    )
    .await?;
    assert_eq!(suppressed.into_iter().collect::<Vec<_>>(), [recipient]);
    Ok(())
}
