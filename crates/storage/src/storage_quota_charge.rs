//! Storage Quota estimates and decisions for additions made by guarded writes.

use haku_core::{
    email_address::EmailAddress,
    storage_quota::{StorageLimits, exceeds_storage_limit},
};
use sqlx::SqliteConnection;

use crate::{
    InstanceDatabases, InstanceId, MessageObjectKey, ReadStorageUsageError, StorageQuotaScope,
    delivery::counter_u64,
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
    /// A Submission adds its Sent copy to the Mail Account and its prepared Message Object to
    /// the Instance, after the Instance bytes earlier Submissions in its batch add.
    Submission {
        mail_account_id: &'a str,
        sent_copy_size: u64,
        object: &'a MessageObjectKey,
        size: u64,
        earlier_growth: u64,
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
    Ok(charge_growth(transaction, limits, now, addition)
        .await?
        .err())
}

/// Charges like [`charge`], returning the Instance bytes the addition itself adds when it fits.
pub(crate) async fn charge_growth(
    transaction: &mut SqliteConnection,
    limits: StorageLimits,
    now: i64,
    addition: StorageAddition<'_>,
) -> Result<Result<u64, StorageQuotaScope>, sqlx::Error> {
    let mut earlier = 0;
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
        StorageAddition::Submission {
            mail_account_id,
            sent_copy_size,
            object,
            size,
            earlier_growth,
        } => {
            earlier = earlier_growth;
            (
                Some((mail_account_id, sent_copy_size)),
                Some((object, size)),
            )
        }
        StorageAddition::Reference { object, size } => (None, Some((object, size))),
    };
    if let Some((mail_account_id, bytes)) = account
        && mail_account_exceeded(transaction, limits, mail_account_id, bytes).await?
    {
        return Ok(Err(StorageQuotaScope::MailAccount));
    }

    let Some(limit) = limits.instance else {
        return Ok(Ok(0));
    };
    let used = live_instance_storage_usage(transaction, now).await?;
    let added = match object {
        Some((object, size)) => message_object_storage_growth(transaction, object, size).await?,
        None => 0,
    };
    if exceeds_storage_limit(used, earlier.saturating_add(added), limit) {
        return Ok(Err(StorageQuotaScope::Instance));
    }
    Ok(Ok(added))
}

/// The outcome of estimating a recipient's Storage Quotas.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RecipientStorageEstimate {
    /// The Mail Account does not exist in the Instance.
    UnknownMailAccount,
    /// The estimated addition fits both Storage Quotas.
    Fits,
    /// The estimated addition would exceed a Storage Quota.
    Exceeds(StorageQuotaScope),
}

impl InstanceDatabases {
    /// Estimates whether a recipient can store the declared message size.
    ///
    /// An absent size counts as zero. The estimate assumes a new Message Object
    /// and gives the Mail Account limit precedence. The guarded write checks again.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn estimate_recipient_storage(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
        limits: StorageLimits,
        declared_size: Option<u64>,
        now: i64,
    ) -> Result<RecipientStorageEstimate, ReadStorageUsageError> {
        let mut connection = self.open(instance_id).await?;
        // Subtract an object's bytes only if expiring uploads would drop every reference.
        let usage = sqlx::query_as::<_, (i64, Option<i64>)>(
            "SELECT storage_usage, CASE WHEN ? THEN (
                SELECT bytes - COALESCE((
                    SELECT SUM(size) FROM message_object_references AS objects
                    JOIN (
                        SELECT blob_id, COUNT(*) AS expired_count
                        FROM uploads WHERE expires_at <= ? GROUP BY blob_id
                    ) AS expired ON expired.blob_id = objects.message_object
                    WHERE objects.reference_count = expired.expired_count
                ), 0) FROM instance_storage_usage
             ) END FROM mail_accounts WHERE address = ?",
        )
        .bind(limits.instance.is_some())
        .bind(now)
        .bind(address.as_str())
        .fetch_optional(&mut connection)
        .await?;
        let Some((account_used, instance_used)) = usage else {
            return Ok(RecipientStorageEstimate::UnknownMailAccount);
        };

        let added = declared_size.unwrap_or(0);
        if let Some(limit) = limits.mail_account
            && exceeds_storage_limit(counter_u64(account_used)?, added, limit)
        {
            return Ok(RecipientStorageEstimate::Exceeds(
                StorageQuotaScope::MailAccount,
            ));
        }
        if let Some(limit) = limits.instance {
            let used = instance_used.ok_or(sqlx::Error::RowNotFound)?;
            if exceeds_storage_limit(counter_u64(used)?, added, limit) {
                return Ok(RecipientStorageEstimate::Exceeds(
                    StorageQuotaScope::Instance,
                ));
            }
        }
        Ok(RecipientStorageEstimate::Fits)
    }
}
