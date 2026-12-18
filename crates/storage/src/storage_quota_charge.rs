//! Storage Quota estimates and decisions for additions made by guarded writes.

use std::collections::HashSet;

use haku_core::{
    email_address::EmailAddress,
    storage_quota::{StorageLimits, StorageQuotaScope},
};
use sqlx::{Connection, SqliteConnection};

use crate::{
    InstanceDatabases, InstanceId, MailAccountId, MessageObjectKey, NewMessage,
    ReadStorageUsageError, mail_account_write::counter_u64,
};

/// What the write adds to the Mail Account and Instance.
pub(crate) enum StorageAddition<'a> {
    /// Message bytes and a potentially distinct Message Object.
    Message {
        object: &'a MessageObjectKey,
        size: u64,
    },
    /// Message bytes sharing existing Message Objects.
    Copies { sizes: &'a [u64] },
    /// Sent copy bytes and the potentially distinct outbound Message Object.
    Submission {
        sent_copy_size: u64,
        object: &'a MessageObjectKey,
        size: u64,
    },
    /// A reference such as an upload only adds potential Instance bytes.
    Reference {
        object: &'a MessageObjectKey,
        size: u64,
    },
}

/// Checks the Mail Account first, then the Instance, within the write's transaction.
pub(crate) async fn charge(
    transaction: &mut SqliteConnection,
    limits: StorageLimits,
    now: i64,
    mail_account_id: &str,
    addition: StorageAddition<'_>,
) -> Result<Option<StorageQuotaScope>, sqlx::Error> {
    StorageQuotaCharge::new(limits, now, mail_account_id)
        .add(transaction, addition)
        .await
}

/// Accounts for accepted additions to one Mail Account within a guarded write.
///
/// Add entries before inserting their references.
#[derive(Clone, Debug)]
pub(crate) struct StorageQuotaCharge<'a> {
    limits: StorageLimits,
    now: i64,
    mail_account_id: &'a str,
    mail_account_bytes: Option<u64>,
    instance_bytes: Option<u64>,
    objects: HashSet<MessageObjectKey>,
}

impl<'a> StorageQuotaCharge<'a> {
    pub(crate) fn new(limits: StorageLimits, now: i64, mail_account_id: &'a str) -> Self {
        Self {
            limits,
            now,
            mail_account_id,
            mail_account_bytes: None,
            instance_bytes: None,
            objects: HashSet::new(),
        }
    }

    /// Checks an addition and retains its growth only if both limits allow it.
    pub(crate) async fn add(
        &mut self,
        transaction: &mut SqliteConnection,
        addition: StorageAddition<'_>,
    ) -> Result<Option<StorageQuotaScope>, sqlx::Error> {
        let (account, object) = match addition {
            StorageAddition::Message { object, size } => (Some(size), Some((object, size))),
            StorageAddition::Copies { sizes } => (
                Some(sizes.iter().copied().fold(0, u64::saturating_add)),
                None,
            ),
            StorageAddition::Submission {
                sent_copy_size,
                object,
                size,
            } => (Some(sent_copy_size), Some((object, size))),
            StorageAddition::Reference { object, size } => (None, Some((object, size))),
        };

        let mut account_bytes = self.mail_account_bytes;
        if let (Some(added), Some(limit)) = (account, self.limits.mail_account) {
            let used = match account_bytes {
                Some(used) => used,
                None => mail_account_storage_usage(transaction, self.mail_account_id).await?,
            };
            self.mail_account_bytes = Some(used);
            if exceeds_storage_limit(used, added, limit) {
                return Ok(Some(StorageQuotaScope::MailAccount));
            }
            account_bytes = Some(used.saturating_add(added));
        }

        if let Some(limit) = self.limits.instance {
            let used = match self.instance_bytes {
                Some(used) => used,
                None => live_instance_storage_usage(transaction, self.now).await?,
            };
            self.instance_bytes = Some(used);
            let added = match object {
                Some((key, size)) if !self.objects.contains(key) => {
                    message_object_storage_growth(transaction, key, size).await?
                }
                Some(_) | None => 0,
            };
            if exceeds_storage_limit(used, added, limit) {
                return Ok(Some(StorageQuotaScope::Instance));
            }
            self.instance_bytes = Some(used.saturating_add(added));
            if let Some((key, _)) = object {
                self.objects.insert(key.clone());
            }
        }
        self.mail_account_bytes = account_bytes;
        Ok(None)
    }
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
    /// Returns the stored bytes of the Instance's distinct referenced Message Objects.
    ///
    /// Uploads that expired at or before `now` are dropped first, so they no longer count.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or updated to expire uploads.
    pub async fn instance_storage_usage(
        &self,
        instance_id: InstanceId,
        now: i64,
    ) -> Result<u64, ReadStorageUsageError> {
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let used = live_instance_storage_usage(&mut transaction, now).await?;
        transaction.commit().await?;
        Ok(used)
    }

    /// Checks the same Storage Quotas as the guarded Message write before storing its object.
    ///
    /// # Errors
    ///
    /// Returns an error if the Instance Database cannot be opened, migrated or checked.
    pub async fn check_message_storage(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        message: &NewMessage,
        limits: StorageLimits,
        now: i64,
    ) -> Result<Option<StorageQuotaScope>, ReadStorageUsageError> {
        self.check_storage_addition(
            instance_id,
            mail_account_id,
            limits,
            now,
            StorageAddition::Message {
                object: &message.message_object,
                size: message.size,
            },
        )
        .await
    }

    /// Checks the Instance Storage Quota for a blob before storing its object.
    ///
    /// # Errors
    ///
    /// Returns an error if the Instance Database cannot be opened, migrated or checked.
    pub async fn check_upload_storage(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        blob_id: &MessageObjectKey,
        size: u64,
        limits: StorageLimits,
        now: i64,
    ) -> Result<Option<StorageQuotaScope>, ReadStorageUsageError> {
        self.check_storage_addition(
            instance_id,
            mail_account_id,
            // An upload never counts towards the Mail Account, so its limit alone needs no check.
            StorageLimits {
                mail_account: None,
                instance: limits.instance,
            },
            now,
            StorageAddition::Reference {
                object: blob_id,
                size,
            },
        )
        .await
    }

    async fn check_storage_addition(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        limits: StorageLimits,
        now: i64,
        addition: StorageAddition<'_>,
    ) -> Result<Option<StorageQuotaScope>, ReadStorageUsageError> {
        if limits.is_unlimited() {
            return Ok(None);
        }
        let mut connection = self.open(instance_id).await?;
        // Use the same view of expired uploads as the guarded write.
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let scope = charge(
            &mut transaction,
            limits,
            now,
            mail_account_id.as_str(),
            addition,
        )
        .await?;
        transaction.rollback().await?;
        Ok(scope)
    }

    /// Estimates whether a recipient can store the declared message size.
    ///
    /// An absent size counts as one byte. The estimate assumes a new Message Object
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

        let added = declared_size.unwrap_or(1);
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

async fn mail_account_storage_usage(
    connection: &mut SqliteConnection,
    mail_account_id: &str,
) -> Result<u64, sqlx::Error> {
    let bytes = sqlx::query_scalar("SELECT storage_usage FROM mail_accounts WHERE id = ?")
        .bind(mail_account_id)
        .fetch_one(connection)
        .await?;
    counter_u64(bytes)
}

async fn message_object_storage_growth(
    connection: &mut SqliteConnection,
    message_object: &MessageObjectKey,
    size: u64,
) -> Result<u64, sqlx::Error> {
    let referenced: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM message_object_references
                        WHERE message_object = ? AND reference_count > 0)",
    )
    .bind(message_object.as_str())
    .fetch_one(connection)
    .await?;
    Ok(if referenced { 0 } else { size })
}

/// Reads the Instance's usage after dropping the uploads that expired at or before `now`.
async fn live_instance_storage_usage(
    connection: &mut SqliteConnection,
    now: i64,
) -> Result<u64, sqlx::Error> {
    sqlx::query("DELETE FROM uploads WHERE expires_at <= ?")
        .bind(now)
        .execute(&mut *connection)
        .await?;
    let bytes = sqlx::query_scalar("SELECT bytes FROM instance_storage_usage")
        .fetch_one(connection)
        .await?;
    counter_u64(bytes)
}

/// Returns whether adding `added` bytes to `used` would go over `limit`.
///
/// A counter already over its limit, such as after a limit was lowered, refuses every addition.
#[must_use]
const fn exceeds_storage_limit(used: u64, added: u64, limit: u64) -> bool {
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
