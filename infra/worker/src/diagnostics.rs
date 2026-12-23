//! Log lines shared by Worker's Job kinds and its polling loop.

use haku_jobs::claims::JobRegistryError;

/// Reports a registry operation that could not be completed or confirmed.
pub(crate) fn report_registry_error(event: &'static str, error: &JobRegistryError) {
    tracing::warn!(
        event,
        sqlstate = error.sqlstate().as_deref(),
        "Job registry operation failed"
    );
}
