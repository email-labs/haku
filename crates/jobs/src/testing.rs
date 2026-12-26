//! Where database tests find the test Registry.

use std::env::{self, VarError};

/// Names the PostgreSQL server holding the migrated Registry, connecting as its owner.
const REGISTRY_URL: &str = "HAKU_TEST_REGISTRY_URL";
/// Names the same Registry, connecting with only the Worker's permissions.
const WORKER_REGISTRY_URL: &str = "HAKU_TEST_WORKER_REGISTRY_URL";

/// Returns `HAKU_TEST_REGISTRY_URL`, or `None` when the caller should skip its test.
///
/// # Panics
///
/// Panics if the variable is unset while `CI` is set, because a skipped test looks like a passing
/// one there, or if it is not Unicode.
#[must_use]
pub fn registry_url() -> Option<String> {
    required_in_ci(REGISTRY_URL, env::var(REGISTRY_URL), in_ci())
}

/// Returns `HAKU_TEST_WORKER_REGISTRY_URL`, or `None` when the caller should skip its test.
///
/// # Panics
///
/// Panics in the same cases as [`registry_url`].
#[must_use]
pub fn worker_registry_url() -> Option<String> {
    required_in_ci(WORKER_REGISTRY_URL, env::var(WORKER_REGISTRY_URL), in_ci())
}

fn in_ci() -> bool {
    env::var_os("CI").is_some()
}

fn required_in_ci(name: &str, value: Result<String, VarError>, in_ci: bool) -> Option<String> {
    match value {
        Ok(url) => Some(url),
        Err(VarError::NotPresent) => {
            assert!(!in_ci, "{name} must be set in CI, where no test may skip");
            None
        }
        Err(error @ VarError::NotUnicode(_)) => panic!("{name} is unusable: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use std::env::VarError;

    use super::required_in_ci;

    #[test]
    fn a_missing_registry_skips_outside_ci() {
        assert_eq!(
            required_in_ci("URL", Err(VarError::NotPresent), false),
            None
        );
    }

    #[test]
    #[should_panic(expected = "URL must be set in CI, where no test may skip")]
    fn a_missing_registry_panics_in_ci() {
        let _ = required_in_ci("URL", Err(VarError::NotPresent), true);
    }
}
