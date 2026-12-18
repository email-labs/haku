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

/// The scope of a storage quota refusal.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum StorageQuotaScope {
    /// The Mail Account's limit was reached.
    #[error("The mail account's storage is full")]
    MailAccount,
    /// The Instance's limit was reached.
    #[error("The organization's storage is full")]
    Instance,
}

/// Serde adapter for the legacy storage quota outcome strings.
pub mod storage_quota_wire {
    use super::StorageQuotaScope;
    use serde::{Deserialize, Deserializer, Serializer, de::Error as _};

    /// Encodes the quota scope as its legacy outcome string.
    ///
    /// # Errors
    ///
    /// Returns any error from the serializer.
    pub fn serialize<S: Serializer>(
        scope: &StorageQuotaScope,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(match scope {
            StorageQuotaScope::MailAccount => "mail_account_over_storage_quota",
            StorageQuotaScope::Instance => "instance_over_storage_quota",
        })
    }

    /// Decodes a legacy quota outcome string.
    ///
    /// # Errors
    ///
    /// Returns an error when the value is not a recognized outcome string.
    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<StorageQuotaScope, D::Error> {
        match String::deserialize(deserializer)?.as_str() {
            "mail_account_over_storage_quota" => Ok(StorageQuotaScope::MailAccount),
            "instance_over_storage_quota" => Ok(StorageQuotaScope::Instance),
            other => Err(D::Error::unknown_variant(
                other,
                &[
                    "mail_account_over_storage_quota",
                    "instance_over_storage_quota",
                ],
            )),
        }
    }
}
