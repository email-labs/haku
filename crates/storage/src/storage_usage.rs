//! Storage counters maintained alongside Message Object references.

use haku_core::{email_address::EmailAddress, storage_quota::StorageLimits};
use sqlx::{Connection, SqliteConnection};

use crate::{
    InstanceDatabases, InstanceId, MailAccountId, MessageObjectKey, delivery::counter_u64,
};

/// A Mail Account's storage usage and the Change Counter at which it was read.
#[derive(Debug)]
pub struct MailAccountStorageSnapshot {
    /// The canonical address used to find the limit in the Platform Registry.
    pub address: EmailAddress,
    /// The stored Message bytes.
    pub used: u64,
    /// The Mail Account's Change Counter.
    pub change_counter: u64,
}

/// Storage usage could not be read from the Instance Database.
#[derive(Debug, thiserror::Error)]
#[error("could not read storage usage")]
pub struct ReadStorageUsageError(#[from] sqlx::Error);

pub(crate) async fn mail_account_exceeded(
    connection: &mut SqliteConnection,
    limits: StorageLimits,
    mail_account_id: &str,
    added: u64,
) -> Result<bool, sqlx::Error> {
    let Some(limit) = limits.mail_account else {
        return Ok(false);
    };
    let used = mail_account_storage_usage(connection, mail_account_id).await?;
    Ok(exceeds_storage_limit(used, added, limit))
}

impl InstanceDatabases {
    /// Returns the canonical address for an existing Mail Account ID.
    ///
    /// # Errors
    ///
    /// Returns an error if the Mail Account is missing, its address is invalid, or the database cannot be read.
    pub async fn mail_account_address(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<EmailAddress, ReadStorageUsageError> {
        let mut connection = self.open(instance_id).await?;
        let address: String = sqlx::query_scalar("SELECT address FROM mail_accounts WHERE id = ?")
            .bind(mail_account_id.as_str())
            .fetch_one(&mut connection)
            .await?;
        Ok(address
            .parse()
            .map_err(|error| sqlx::Error::Decode(Box::new(error)))?)
    }

    /// Reads the storage usage and Change Counter together for a Mail Account.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be read or the account no longer exists.
    pub async fn mail_account_storage_snapshot(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<MailAccountStorageSnapshot, ReadStorageUsageError> {
        let mut connection = self.open(instance_id).await?;
        let (address, used, change_counter): (String, i64, i64) = sqlx::query_as(
            "SELECT address, storage_usage, change_counter FROM mail_accounts WHERE id = ?",
        )
        .bind(mail_account_id.as_str())
        .fetch_one(&mut connection)
        .await?;
        Ok(MailAccountStorageSnapshot {
            address: address
                .parse()
                .map_err(|error| sqlx::Error::Decode(Box::new(error)))?,
            used: counter_u64(used)?,
            change_counter: counter_u64(change_counter)?,
        })
    }

    /// Returns the Mail Account's stored Message bytes, or `None` if it does not exist.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mail_account_storage_usage(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
    ) -> Result<Option<u64>, ReadStorageUsageError> {
        let mut connection = self.open(instance_id).await?;
        Ok(
            sqlx::query_scalar("SELECT storage_usage FROM mail_accounts WHERE address = ?")
                .bind(address.as_str())
                .fetch_optional(&mut connection)
                .await?
                .map(counter_u64)
                .transpose()?,
        )
    }

    /// Returns the address and stored Message bytes of the authenticated Mail Account.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mail_account_storage_usage_by_id(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<Option<(EmailAddress, u64)>, ReadStorageUsageError> {
        let mut connection = self.open(instance_id).await?;
        Ok(sqlx::query_as::<_, (String, i64)>(
            "SELECT address, storage_usage FROM mail_accounts WHERE id = ?",
        )
        .bind(mail_account_id.as_str())
        .fetch_optional(&mut connection)
        .await?
        .map(|(address, bytes)| {
            let address = address
                .parse()
                .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
            Ok::<_, sqlx::Error>((address, counter_u64(bytes)?))
        })
        .transpose()?)
    }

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
}

pub(crate) async fn mail_account_storage_usage(
    connection: &mut SqliteConnection,
    mail_account_id: &str,
) -> Result<u64, sqlx::Error> {
    let bytes = sqlx::query_scalar("SELECT storage_usage FROM mail_accounts WHERE id = ?")
        .bind(mail_account_id)
        .fetch_one(connection)
        .await?;
    counter_u64(bytes)
}

pub(crate) async fn message_object_storage_growth(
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
pub(crate) async fn live_instance_storage_usage(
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
pub(crate) const fn exceeds_storage_limit(used: u64, added: u64, limit: u64) -> bool {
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
