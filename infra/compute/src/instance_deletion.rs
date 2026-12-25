//! The control plane's operation that deletes all of an Instance's data.

use std::sync::Arc;

use axum::{Json, extract::State, http::StatusCode};
use haku_contract::DeleteInstanceRequest;
use haku_id::InstanceId;
use sqlx::types::Text;

use crate::{Compute, internal_error_caused_by};

/// Deletes an Instance's data once no Domain routes to it.
pub(crate) async fn delete(
    State(compute): State<Arc<Compute>>,
    Json(DeleteInstanceRequest { instance_id }): Json<DeleteInstanceRequest>,
) -> Result<StatusCode, StatusCode> {
    compute.refuse_routed(instance_id).await?;
    compute.delete_instance_data(instance_id).await?;
    // Clients waiting for changes to this Instance find out now that it is gone.
    crate::changes::publish(&compute.registry, instance_id).await;
    tracing::info!(event = "instance.deleted", %instance_id, "deleted an Instance's data");
    Ok(StatusCode::NO_CONTENT)
}

impl Compute {
    async fn refuse_routed(&self, instance_id: InstanceId) -> Result<(), StatusCode> {
        let routed = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM domain_routes WHERE instance_id = $1)",
        )
        .bind(Text(instance_id))
        .fetch_one(&self.registry)
        .await
        .map_err(|cause| internal_error_caused_by("cannot look up an Instance's routes", cause))?;
        if routed {
            tracing::warn!(
                event = "instance.delete_refused",
                %instance_id,
                "refused to delete an Instance that a Domain still routes to"
            );
            return Err(StatusCode::PRECONDITION_FAILED);
        }
        Ok(())
    }

    /// Deletes the Instance Database, with its unpublished Outbox, and then its Message Objects.
    async fn delete_instance_data(&self, instance_id: InstanceId) -> Result<(), StatusCode> {
        // The database goes first: without it, nothing new can refer to a Message Object.
        self.databases
            .delete_instance(instance_id)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot delete an Instance Database", cause)
            })?;
        for storage in [&self.message_storage, &self.test_message_storage] {
            storage
                .delete_instance(instance_id)
                .await
                .map_err(|cause| {
                    internal_error_caused_by("cannot delete an Instance's Message Objects", cause)
                })?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use axum::{Json, extract::State, http::StatusCode};
    use haku_contract::DeleteInstanceRequest;
    use haku_id::InstanceId;
    use sqlx::{postgres::PgPoolOptions, types::Text};

    use super::delete;

    /// Every file under `directory` that belongs to the Instance, except its deletion markers.
    fn data_of(directory: &Path, instance: InstanceId) -> std::io::Result<Vec<String>> {
        let mut found = Vec::new();
        let mut pending = vec![directory.to_owned()];
        while let Some(directory) = pending.pop() {
            for entry in std::fs::read_dir(directory)? {
                let path = entry?.path();
                let name = path.display().to_string();
                if path.is_dir() {
                    pending.push(path);
                } else if name.contains(&instance.to_string())
                    && path
                        .extension()
                        .is_none_or(|extension| extension != "deleted")
                {
                    found.push(name);
                }
            }
        }
        Ok(found)
    }

    #[tokio::test]
    async fn deletes_one_unrouted_instance_and_can_be_repeated() -> anyhow::Result<()> {
        let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
            return Ok(());
        };
        let (directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let mut compute = std::sync::Arc::into_inner(compute).expect("the only handle");
        // The temporary routes are visible only to this endpoint's registry connection.
        compute.registry = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await?;
        sqlx::query("CREATE TEMP TABLE domain_routes (domain text, instance_id text)")
            .execute(&compute.registry)
            .await?;
        let compute = std::sync::Arc::new(compute);
        let instance = InstanceId::generate();
        let other = InstanceId::generate();
        let address = "mail@example.test".parse()?;
        for id in [instance, other] {
            compute
                .databases
                .provision_mail_account(
                    id,
                    None,
                    &address,
                    "hash",
                    haku_storage::ExistingPassword::Keep,
                )
                .await?;
            compute.message_storage.put(id, b"message").await?;
            compute.test_message_storage.put(id, b"test send").await?;
            sqlx::query("INSERT INTO domain_routes VALUES ($1, $1)")
                .bind(Text(id))
                .execute(&compute.registry)
                .await?;
        }
        let request = || {
            delete(
                State(std::sync::Arc::clone(&compute)),
                Json(DeleteInstanceRequest {
                    instance_id: instance,
                }),
            )
        };

        assert_eq!(request().await, Err(StatusCode::PRECONDITION_FAILED));
        // Database (plus WAL/SHM sidecars), Message Object, and test-send Message Object.
        assert!(data_of(directory.path(), instance)?.len() >= 3);

        sqlx::query("DELETE FROM domain_routes WHERE instance_id = $1")
            .bind(Text(instance))
            .execute(&compute.registry)
            .await?;
        for _attempt in 0..2 {
            assert_eq!(request().await, Ok(StatusCode::NO_CONTENT));
            assert_eq!(data_of(directory.path(), instance)?, Vec::<String>::new());
        }
        assert!(data_of(directory.path(), other)?.len() >= 3);
        assert!(
            compute
                .databases
                .mail_account_exists(other, &address)
                .await?
        );
        Ok(())
    }
}
