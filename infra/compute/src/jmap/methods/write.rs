//! What the JMAP methods that write have in common.

use std::fmt::Display;

use haku_protocol::jmap::{
    request::{MethodError, MethodErrorKind},
    state::State,
};
use haku_storage::JmapWriteError;
use serde_json::{Map, Value};

use super::{Reader, server_fail_caused_by};

impl Reader<'_> {
    pub(super) fn check_set_size(&self, count: usize) -> Result<(), MethodError> {
        if count > self.limits.max_objects_in_set {
            return Err(MethodError::described(
                MethodErrorKind::RequestTooLarge,
                "more objects than maxObjectsInSet",
            ));
        }
        Ok(())
    }

    pub(super) async fn check_if_in_state(
        &self,
        if_in_state: Option<&str>,
    ) -> Result<Option<u64>, MethodError> {
        let Some(text) = if_in_state else {
            return Ok(None);
        };
        let state: State = text
            .parse()
            .map_err(|_unknown| MethodError::new(MethodErrorKind::StateMismatch))?;
        let (current, _) = self
            .databases
            .change_summary(self.instance_id, self.mail_account_id, None)
            .await
            .map_err(|cause| server_fail_caused_by("cannot read current state", cause))?;
        if state.change_counter() != current {
            return Err(MethodError::new(MethodErrorKind::StateMismatch));
        }
        Ok(Some(state.change_counter()))
    }

    pub(super) async fn publish_change(&self, old_state: u64, new_state: u64) {
        if old_state != new_state
            && let Some(registry) = self.registry
        {
            crate::changes::publish(registry, self.instance_id).await;
        }
    }
}

pub(super) fn count_set_items(
    create: Option<&Map<String, Value>>,
    update: Option<&Map<String, Value>>,
    destroy: Option<&Vec<String>>,
) -> usize {
    create.map_or(0, Map::len) + update.map_or(0, Map::len) + destroy.map_or(0, Vec::len)
}

pub(super) fn map_write_error(error: &JmapWriteError, fallback: &'static str) -> MethodError {
    if error.is_state_mismatch() {
        MethodError::new(MethodErrorKind::StateMismatch)
    } else if error.is_conflict() {
        // RFC 8620 section 3.6.1: serverUnavailable tells the client a later retry may succeed.
        write_conflict_caused_by(fallback, error)
    } else {
        server_fail_caused_by(fallback, error)
    }
}

/// Logs a write that kept losing to other writes, and returns the method error to send.
///
/// RFC 8620 section 3.6.1: `serverUnavailable` tells the client a later retry may succeed.
fn write_conflict_caused_by(message: &'static str, cause: impl Display) -> MethodError {
    tracing::warn!(event = "jmap.write_conflict", %cause, message);
    MethodError::new(MethodErrorKind::ServerUnavailable)
}
