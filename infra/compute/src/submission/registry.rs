//! Registry dependencies for Submission acceptance.

use haku_core::submission::SubmissionRejection;
use haku_jobs::{
    activation::{ConnectionKind, submission_connection},
    outbox::open_flag,
};
use haku_storage::InstanceId;
use sqlx::PgPool;
use uuid::Uuid;

use super::dependency_failed;

/// Consumes the verifier's published readiness and resolves the active connection kind.
pub(super) async fn connection_kind(
    registry: &PgPool,
    instance: InstanceId,
    domain: &str,
) -> Result<ConnectionKind, SubmissionRejection> {
    submission_connection(registry, domain, Uuid::from(instance))
        .await
        .map_err(|_cause| dependency_failed("read_sending_activation"))?
}

/// Opens an Outbox flag or reuses its currently open version.
pub(super) async fn flag(
    registry: &PgPool,
    instance: InstanceId,
    domain: &str,
    closed_through: i64,
) -> Result<i64, SubmissionRejection> {
    open_flag(registry, instance.into(), domain, closed_through)
        .await
        .map_err(|_cause| dependency_failed("open_outbox_flag"))?
        .ok_or(SubmissionRejection::NoActivation)
}
