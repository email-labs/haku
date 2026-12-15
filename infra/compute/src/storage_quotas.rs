//! Registry Storage Quota limits and private usage reporting.

use std::sync::Arc;

use axum::{Json, extract::State, http::StatusCode};
use haku_contract::{StorageUsageRequest, StorageUsageResponse};
use haku_core::{email_address::EmailAddress, storage_quota::StorageLimits};
use haku_storage::InstanceId;
use uuid::Uuid;

use crate::{Compute, internal_error, internal_error_caused_by};

/// Resolves the effective Mail Account limit, an override or else the Instance default, and the
/// Instance limit for a routed address.
pub(crate) async fn limits(
    registry: &sqlx::PgPool,
    instance_id: InstanceId,
    address: &EmailAddress,
) -> Result<StorageLimits, sqlx::Error> {
    let (mail_account, instance) = sqlx::query_as::<_, (Option<i64>, Option<i64>)>(
        "SELECT COALESCE(overrides.bytes, instances.mail_account_storage_default_bytes),
                instances.storage_limit
         FROM instances
         LEFT JOIN mail_account_storage_limits overrides
           ON overrides.instance_id = instances.id AND overrides.address = $2
         WHERE instances.id = $1",
    )
    .bind(Uuid::from(instance_id))
    .bind(address.as_str())
    .fetch_one(registry)
    .await?;
    Ok(StorageLimits {
        mail_account: nonnegative_limit(mail_account)?,
        instance: nonnegative_limit(instance)?,
    })
}

fn nonnegative_limit(bytes: Option<i64>) -> Result<Option<u64>, sqlx::Error> {
    bytes
        .map(u64::try_from)
        .transpose()
        .map_err(|cause| sqlx::Error::Decode(Box::new(cause)))
}

pub(crate) async fn usage(
    State(compute): State<Arc<Compute>>,
    Json(request): Json<StorageUsageRequest>,
) -> Result<Json<StorageUsageResponse>, StatusCode> {
    let instance_id = InstanceId::from(request.instance_id);
    let bytes = if let Some(address) = request.address {
        if compute.route(address.domain()).await? != Some(instance_id) {
            return Err(StatusCode::NOT_FOUND);
        }
        compute
            .databases
            .mail_account_storage_usage(instance_id, &address)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot read mail account storage usage", cause)
            })?
            .ok_or(StatusCode::NOT_FOUND)?
    } else {
        let exists = sqlx::query_scalar::<_, Uuid>("SELECT id FROM instances WHERE id = $1")
            .bind(request.instance_id)
            .fetch_optional(&compute.registry)
            .await
            .map_err(|cause| internal_error_caused_by("cannot look up instance", cause))?;
        if exists.is_none() {
            return Err(StatusCode::NOT_FOUND);
        }
        let now = crate::delivery::received_at()
            .ok_or_else(|| internal_error("system clock is before the Unix epoch"))?;
        compute
            .databases
            .instance_storage_usage(instance_id, now)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot read instance storage usage", cause)
            })?
    };
    Ok(Json(StorageUsageResponse {
        usage_bytes: bytes.to_string(),
    }))
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use haku_core::email_address::EmailAddress;
    use haku_storage::InstanceId;
    use sqlx::postgres::PgPoolOptions;
    use uuid::Uuid;

    use super::limits;

    #[tokio::test]
    async fn limits_resolve_overrides_over_the_instance_default() -> Result<()> {
        let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
            return Ok(());
        };
        let registry = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await?;
        sqlx::query("CREATE TEMP TABLE instances (LIKE public.instances INCLUDING ALL)")
            .execute(&registry)
            .await?;
        sqlx::query(
            "CREATE TEMP TABLE mail_account_storage_limits
             (LIKE public.mail_account_storage_limits INCLUDING ALL)",
        )
        .execute(&registry)
        .await?;
        let instance = Uuid::from_u128(7);
        sqlx::query(
            "INSERT INTO instances (id, storage_limit, mail_account_storage_default_bytes)
             VALUES ($1, 9000, 500)",
        )
        .bind(instance)
        .execute(&registry)
        .await?;
        sqlx::query(
            "INSERT INTO mail_account_storage_limits (instance_id, address, bytes)
             VALUES ($1, 'zero@example.test', 0), ($1, 'large@example.test', 4000)",
        )
        .bind(instance)
        .execute(&registry)
        .await?;
        let instance_id = InstanceId::from(instance);
        let resolve = |address: &str| {
            let registry = registry.clone();
            let address = address.parse::<EmailAddress>();
            async move { Ok::<_, anyhow::Error>(limits(&registry, instance_id, &address?).await?) }
        };

        let inherited = resolve("plain@example.test").await?;
        assert_eq!(
            (inherited.mail_account, inherited.instance),
            (Some(500), Some(9000))
        );
        let zero = resolve("zero@example.test").await?;
        assert_eq!(zero.mail_account, Some(0));
        let large = resolve("large@example.test").await?;
        assert_eq!(large.mail_account, Some(4000));

        sqlx::query(
            "UPDATE instances SET storage_limit = NULL, mail_account_storage_default_bytes = NULL",
        )
        .execute(&registry)
        .await?;
        let unlimited = resolve("plain@example.test").await?;
        assert_eq!((unlimited.mail_account, unlimited.instance), (None, None));
        Ok(())
    }
}
