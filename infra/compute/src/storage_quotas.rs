//! Registry Storage Quota limits and private usage reporting.

use std::sync::Arc;

use axum::{Json, extract::State, http::StatusCode};
use haku_contract::{StorageUsageRequest, StorageUsageResponse};
use haku_core::{email_address::EmailAddress, storage_quota::StorageLimits};
use haku_storage::{InstanceDatabases, InstanceId, MailAccountId};
use uuid::Uuid;

use crate::{Compute, internal_error, internal_error_caused_by};

/// Resolves effective Storage Quota limits for routed Mail Accounts.
#[derive(Debug)]
pub(crate) enum StorageQuotaLookup {
    /// Reads the current limit values from the Platform Registry.
    Registry(sqlx::PgPool),
    /// Supplies configured limits without a Platform Registry in tests.
    #[cfg(test)]
    InMemory(std::sync::Mutex<std::collections::HashMap<(InstanceId, String), StorageLimits>>),
}

impl StorageQuotaLookup {
    /// Reads the Mail Account override or Instance default, and the Instance limit.
    pub(crate) async fn limits(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
    ) -> Result<StorageLimits, StatusCode> {
        match self {
            Self::Registry(registry) => registry_limits(registry, instance_id, address)
                .await
                .map_err(|cause| {
                    internal_error_caused_by("cannot read storage quota limits", cause)
                }),
            #[cfg(test)]
            Self::InMemory(limits) => Ok(limits
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .get(&(instance_id, address.as_str().to_owned()))
                .copied()
                .unwrap_or_default()),
        }
    }

    /// Reads limits when the caller identifies the Mail Account by its Instance Database ID.
    pub(crate) async fn limits_by_id(
        &self,
        databases: &InstanceDatabases,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<StorageLimits, StatusCode> {
        let address = databases
            .mail_account_address(instance_id, mail_account_id)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot read the Mail Account address", cause)
            })?;
        self.limits(instance_id, &address).await
    }

    /// Creates an in-memory lookup that returns unlimited Storage Quotas until configured.
    #[cfg(test)]
    pub(crate) fn in_memory() -> Self {
        Self::InMemory(std::sync::Mutex::default())
    }

    /// Updates both limits for a routed Mail Account in a test.
    #[cfg(test)]
    pub(crate) fn set_limits(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
        value: StorageLimits,
    ) -> anyhow::Result<()> {
        let Self::InMemory(limits) = self else {
            anyhow::bail!("test limits require the in-memory lookup");
        };
        limits
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert((instance_id, address.as_str().to_owned()), value);
        Ok(())
    }
}

async fn registry_limits(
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
    use axum::http::StatusCode;
    use haku_core::email_address::EmailAddress;
    use haku_storage::InstanceId;
    use sqlx::postgres::PgPoolOptions;
    use uuid::Uuid;

    use super::StorageQuotaLookup;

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
        let lookup = StorageQuotaLookup::Registry(registry.clone());
        let resolve = |address: &str| {
            let lookup = &lookup;
            let address = address.parse::<EmailAddress>();
            async move {
                lookup
                    .limits(instance_id, &address?)
                    .await
                    .map_err(|status| anyhow::anyhow!("limits lookup failed: {status}"))
            }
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

        let missing = lookup
            .limits(
                InstanceId::from(Uuid::from_u128(8)),
                &"plain@example.test".parse()?,
            )
            .await;
        assert_eq!(missing, Err(StatusCode::INTERNAL_SERVER_ERROR));
        Ok(())
    }
}
