//! Storage Quota limits and the rule every write applies to them.

use serde::{Deserialize, Serialize};

/// The byte limits a write is checked against. A missing limit is unlimited.
///
/// The Platform Registry holds the limits and Compute reads them, so Edge, Compute and the
/// Instance Database all carry the pair together.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct StorageLimits {
    /// Limit on the bytes of the Mail Account's Messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mail_account: Option<u64>,
    /// Limit on the bytes of the Instance's distinct referenced Message Objects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance: Option<u64>,
}

impl StorageLimits {
    /// Returns whether neither the Mail Account nor the Instance is limited.
    #[must_use]
    pub const fn is_unlimited(&self) -> bool {
        self.mail_account.is_none() && self.instance.is_none()
    }
}

/// Returns whether adding `added` bytes to `used` would go over `limit`.
///
/// A counter already over its limit, such as after a limit was lowered, refuses every addition.
#[must_use]
pub const fn exceeds_storage_limit(used: u64, added: u64, limit: u64) -> bool {
    used > limit || added > limit - used
}

#[cfg(test)]
mod tests {
    use super::exceeds_storage_limit;

    #[test]
    fn the_last_byte_that_fits_is_allowed() {
        assert!(!exceeds_storage_limit(60, 40, 100));
        assert!(exceeds_storage_limit(60, 41, 100));
    }

    #[test]
    fn usage_over_a_lowered_limit_refuses_even_an_empty_addition() {
        assert!(exceeds_storage_limit(101, 0, 100));
        assert!(!exceeds_storage_limit(100, 0, 100));
    }

    #[test]
    fn a_zero_limit_refuses_any_bytes() {
        assert!(exceeds_storage_limit(0, 1, 0));
        assert!(!exceeds_storage_limit(0, 0, 0));
    }
}
