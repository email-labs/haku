//! Storage Quota decisions for additions made by guarded writes.

use haku_core::storage_quota::{StorageLimits, exceeds_storage_limit};
use sqlx::SqliteConnection;

use crate::{
    MessageObjectKey, StorageQuotaScope,
    storage_usage::{
        live_instance_storage_usage, mail_account_exceeded, message_object_storage_growth,
    },
};

/// What the write adds to the Mail Account and Instance.
pub(crate) enum StorageAddition<'a> {
    /// A Message adds its full size to the Mail Account and may add a distinct Message Object.
    Message {
        mail_account_id: &'a str,
        object: &'a MessageObjectKey,
        size: u64,
    },
    /// Copies add Message bytes while sharing their existing Message Objects.
    Copies {
        mail_account_id: &'a str,
        sizes: &'a [u64],
    },
    /// A reference such as an upload only adds potential Instance bytes.
    Reference {
        object: &'a MessageObjectKey,
        size: u64,
    },
}

/// Checks the Mail Account first, then the Instance, within the write's transaction.
///
/// Instance usage excludes expired uploads and charges each distinct Message Object once.
pub(crate) async fn charge(
    transaction: &mut SqliteConnection,
    limits: StorageLimits,
    now: i64,
    addition: StorageAddition<'_>,
) -> Result<Option<StorageQuotaScope>, sqlx::Error> {
    let (account, object) = match addition {
        StorageAddition::Message {
            mail_account_id,
            object,
            size,
        } => (Some((mail_account_id, size)), Some((object, size))),
        StorageAddition::Copies {
            mail_account_id,
            sizes,
        } => {
            let bytes = sizes.iter().copied().fold(0, u64::saturating_add);
            (Some((mail_account_id, bytes)), None)
        }
        StorageAddition::Reference { object, size } => (None, Some((object, size))),
    };
    if let Some((mail_account_id, bytes)) = account
        && mail_account_exceeded(transaction, limits, mail_account_id, bytes).await?
    {
        return Ok(Some(StorageQuotaScope::MailAccount));
    }

    let Some(limit) = limits.instance else {
        return Ok(None);
    };
    let used = live_instance_storage_usage(transaction, now).await?;
    let added = match object {
        Some((object, size)) => message_object_storage_growth(transaction, object, size).await?,
        None => 0,
    };
    Ok(exceeds_storage_limit(used, added, limit).then_some(StorageQuotaScope::Instance))
}
