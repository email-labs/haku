//! Registry Storage Quota limits and private usage reporting.

use std::{collections::BTreeMap, sync::Arc};

use axum::{Json, extract::State, http::StatusCode};
use haku_contract::{
    MAX_STORAGE_USAGE_BATCH, MailAccountsStorageUsageRequest, MailAccountsStorageUsageResponse,
    StorageUsageRequest, StorageUsageResponse,
};
use haku_core::{email_address::EmailAddress, storage_quota::StorageLimits};
use haku_id::{InstanceId, MailAccountId};
use haku_storage::InstanceDatabases;
use sqlx::types::Text;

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
         LEFT JOIN mail_accounts
           ON mail_accounts.instance_id = instances.id AND mail_accounts.address = $2
         LEFT JOIN mail_account_storage_limits overrides
           ON overrides.mail_account_id = mail_accounts.id
         WHERE instances.id = $1",
    )
    .bind(Text(instance_id))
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
    let instance_id = request.instance_id;
    compute.require_instance(instance_id).await?;
    let bytes = if let Some(address) = request.address {
        compute
            .databases
            .mail_account_storage_usage(instance_id, &address)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot read mail account storage usage", cause)
            })?
            .ok_or(StatusCode::NOT_FOUND)?
    } else {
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

/// Maximum JSON body size for a batch Mail Account usage request (100 addresses).
pub(crate) const MAIL_ACCOUNTS_STORAGE_USAGE_BODY_LIMIT: usize = 64 * 1024;

pub(crate) async fn mail_accounts_usage(
    State(compute): State<Arc<Compute>>,
    Json(request): Json<MailAccountsStorageUsageRequest>,
) -> Result<Json<MailAccountsStorageUsageResponse>, StatusCode> {
    if request.addresses.len() > MAX_STORAGE_USAGE_BATCH {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let instance_id = request.instance_id;
    compute.require_instance(instance_id).await?;
    let usage = compute
        .databases
        .mail_accounts_storage_usage(instance_id, &request.addresses)
        .await
        .map_err(|cause| {
            internal_error_caused_by("cannot read mail account storage usage", cause)
        })?;
    let usage_bytes = usage
        .into_iter()
        .map(|(address, bytes)| (address, bytes.to_string()))
        .collect::<BTreeMap<_, _>>();
    Ok(Json(MailAccountsStorageUsageResponse { usage_bytes }))
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use axum::{Json, extract::State, http::StatusCode};
    use haku_contract::{MailAccountsStorageUsageRequest, StorageUsageRequest};
    use haku_core::email_address::EmailAddress;
    use haku_id::{InstanceId, MailAccountId};
    use sqlx::{postgres::PgPoolOptions, types::Text};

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
        sqlx::query("CREATE TEMP TABLE mail_accounts (LIKE public.mail_accounts INCLUDING ALL)")
            .execute(&registry)
            .await?;
        sqlx::query(
            "CREATE TEMP TABLE mail_account_storage_limits
             (LIKE public.mail_account_storage_limits INCLUDING ALL)",
        )
        .execute(&registry)
        .await?;
        let instance_id = InstanceId::from_u128(7);
        let zero_id = MailAccountId::from_u128(1);
        let large_id = MailAccountId::from_u128(2);
        sqlx::query(
            "INSERT INTO instances (id, organization_id, primary_domain_id, storage_limit,
                                    mail_account_storage_default_bytes)
             VALUES ($1, 'org_00000000000000000000000000', 'dom_00000000000000000000000000', 9000, 500)",
        )
        .bind(Text(instance_id))
        .execute(&registry)
        .await?;
        sqlx::query(
            "INSERT INTO mail_accounts (id, instance_id, address, domain)
             VALUES ($1, $3, 'zero@example.test', 'example.test'),
                    ($2, $3, 'large@example.test', 'example.test')",
        )
        .bind(Text(zero_id))
        .bind(Text(large_id))
        .bind(Text(instance_id))
        .execute(&registry)
        .await?;
        sqlx::query(
            "INSERT INTO mail_account_storage_limits (mail_account_id, bytes)
             VALUES ($1, 0), ($2, 4000)",
        )
        .bind(Text(zero_id))
        .bind(Text(large_id))
        .execute(&registry)
        .await?;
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
            .limits(InstanceId::from_u128(8), &"plain@example.test".parse()?)
            .await;
        assert_eq!(missing, Err(StatusCode::INTERNAL_SERVER_ERROR));
        Ok(())
    }

    #[tokio::test]
    async fn reads_a_listed_mail_account_whose_domain_no_longer_routes() -> Result<()> {
        let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
            return Ok(());
        };
        let (_directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let mut compute = std::sync::Arc::into_inner(compute).expect("the only handle");
        // The temporary tables are visible only to this endpoint's registry connection.
        compute.registry = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await?;
        sqlx::raw_sql(
            "CREATE TEMP TABLE instances (id text);
             CREATE TEMP TABLE domain_routes (domain text, instance_id text)",
        )
        .execute(&compute.registry)
        .await?;
        let instance_id = InstanceId::generate();
        sqlx::query("INSERT INTO instances VALUES ($1)")
            .bind(Text(instance_id))
            .execute(&compute.registry)
            .await?;
        let address: EmailAddress = "mail@example.test".parse()?;
        compute
            .databases
            .provision_mail_account(
                instance_id,
                None,
                &address,
                "hash",
                haku_storage::ExistingPassword::Keep,
            )
            .await?;
        let compute = std::sync::Arc::new(compute);

        let listed = super::mail_accounts_usage(
            State(std::sync::Arc::clone(&compute)),
            Json(MailAccountsStorageUsageRequest {
                instance_id,
                addresses: vec![address.clone()],
            }),
        )
        .await
        .map_err(|status| anyhow::anyhow!("listing failed: {status}"))?;
        let read = super::usage(
            State(compute),
            Json(StorageUsageRequest {
                instance_id,
                address: Some(address.clone()),
            }),
        )
        .await
        .map_err(|status| anyhow::anyhow!("reading failed: {status}"))?;
        assert_eq!(
            listed.usage_bytes.get(address.as_str()),
            Some(&read.usage_bytes)
        );
        Ok(())
    }
}
