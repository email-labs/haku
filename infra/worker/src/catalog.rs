//! Publishes the redacted projection of Worker's startup configuration.

use haku_id::WorkerId;
use sqlx::{
    PgPool,
    types::{Json, Text},
};

use crate::config::SendingConfig;

pub(crate) async fn publish(
    registry: &PgPool,
    sending: &SendingConfig,
    worker_id: WorkerId,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO sending_catalog (singleton, connections, assignments, refreshed_at, worker_id)
         VALUES (true, $1, $2, clock_timestamp(), $3)
         ON CONFLICT (singleton) DO UPDATE SET
             connections = EXCLUDED.connections, assignments = EXCLUDED.assignments,
             refreshed_at = clock_timestamp(), worker_id = EXCLUDED.worker_id",
    )
    .bind(Json(sending.connection_settings()))
    .bind(Json(&sending.assignments))
    .bind(Text(worker_id))
    .execute(registry)
    .await?;
    Ok(())
}
