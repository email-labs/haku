//! Exercises the sending migrations against PostgreSQL.

use std::env;

use anyhow::{Context, Result};
use haku_id::{InstanceId, TestSendId};
use sqlx::{PgPool, types::Text};

const QUEUE_TEST_SEND: &str =
    "INSERT INTO test_send_results (test_id, domain, instance_id, connection_name,
                                    connection_kind, connection_settings)
     VALUES ($1, 'queue.test', $2, 'provider', 'external_smtp', '{}')
     RETURNING state::text";

#[tokio::test]
async fn queues_one_test_send_per_domain_before_worker_sets_the_fingerprint() -> Result<()> {
    let Ok(registry_url) = env::var("HAKU_TEST_REGISTRY_URL") else {
        return Ok(());
    };
    let registry = PgPool::connect(&registry_url).await?;
    let mut transaction = registry.begin().await?;
    let instance = InstanceId::generate();
    sqlx::query(
        "INSERT INTO organizations (id, name, slug) VALUES ('org_00000000000000000000000000', 'Test', 'org_00000000000000000000000000') ON CONFLICT DO NOTHING",
    )
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "INSERT INTO instances (id, organization_id, primary_domain_id) VALUES ($1, 'org_00000000000000000000000000', 'dom_00000000000000000000000000')",
    )
    .bind(Text(instance))
    .execute(&mut *transaction)
    .await?;

    let state: String = sqlx::query_scalar(QUEUE_TEST_SEND)
        .bind(Text(TestSendId::generate()))
        .bind(Text(instance))
        .fetch_one(&mut *transaction)
        .await?;
    assert_eq!(state, "queued");

    let competing_send = sqlx::query_scalar::<_, String>(QUEUE_TEST_SEND)
        .bind(Text(TestSendId::generate()))
        .bind(Text(instance))
        .fetch_one(&mut *transaction)
        .await;
    let Err(error) = competing_send else {
        anyhow::bail!("a second Test Send was queued for the Domain");
    };
    assert_eq!(
        error
            .as_database_error()
            .context("expected a constraint violation")?
            .constraint(),
        Some("test_send_results_open_domain")
    );
    transaction.rollback().await?;
    Ok(())
}

#[tokio::test]
async fn refuses_an_instance_id_that_is_not_an_instance_typeid() -> Result<()> {
    let Ok(registry_url) = env::var("HAKU_TEST_REGISTRY_URL") else {
        return Ok(());
    };
    let registry = PgPool::connect(&registry_url).await?;
    let id = InstanceId::generate().to_string();
    sqlx::query(
        "INSERT INTO organizations (id, name, slug) VALUES ('org_00000000000000000000000000', 'Test', 'org_00000000000000000000000000') ON CONFLICT DO NOTHING",
    )
    .execute(&registry)
    .await?;
    for refused in [
        TestSendId::generate().to_string(),
        id.to_uppercase(),
        format!("{id}0"),
        "ddd38c02-be36-4a2e-a537-b104ddebeea0".to_owned(),
    ] {
        let Err(error) = sqlx::query(
            "INSERT INTO instances (id, organization_id, primary_domain_id) VALUES ($1, 'org_00000000000000000000000000', 'dom_00000000000000000000000000')",
        )
            .bind(&refused)
            .execute(&registry)
            .await
        else {
            anyhow::bail!("{refused} was stored as an Instance ID");
        };
        assert_eq!(
            error
                .as_database_error()
                .context("expected a constraint violation")?
                .constraint(),
            Some("instances_id_type")
        );
    }
    Ok(())
}
