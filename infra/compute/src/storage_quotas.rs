//! Registry Storage Quota limits and private usage reporting.

use std::sync::Arc;

use axum::{Json, extract::State, http::StatusCode};
use haku_contract::{StorageUsageRequest, StorageUsageResponse};
use haku_core::email_address::EmailAddress;
use haku_storage::{InstanceId, StorageLimits};
use uuid::Uuid;

use crate::{Compute, internal_error_caused_by};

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
        compute
            .databases
            .instance_storage_usage(instance_id)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot read instance storage usage", cause)
            })?
    };
    Ok(Json(StorageUsageResponse {
        usage_bytes: bytes.to_string(),
    }))
}
