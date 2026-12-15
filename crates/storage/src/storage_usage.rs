//! Storage counters maintained alongside Message Object references.

use haku_core::email_address::EmailAddress;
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

impl InstanceDatabases {
    /// Reads the storage usage and Change Counter together for a Mail Account.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be read or the account no longer exists.
    pub async fn mail_account_storage_snapshot(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<MailAccountStorageSnapshot, sqlx::Error> {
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
    ) -> Result<Option<u64>, sqlx::Error> {
        let mut connection = self.open(instance_id).await?;
        sqlx::query_scalar("SELECT storage_usage FROM mail_accounts WHERE address = ?")
            .bind(address.as_str())
            .fetch_optional(&mut connection)
            .await?
            .map(counter_u64)
            .transpose()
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
    ) -> Result<Option<(EmailAddress, u64)>, sqlx::Error> {
        let mut connection = self.open(instance_id).await?;
        sqlx::query_as::<_, (String, i64)>(
            "SELECT address, storage_usage FROM mail_accounts WHERE id = ?",
        )
        .bind(mail_account_id.as_str())
        .fetch_optional(&mut connection)
        .await?
        .map(|(address, bytes)| {
            let address = address
                .parse()
                .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
            Ok((address, counter_u64(bytes)?))
        })
        .transpose()
    }

    /// Returns the stored bytes of the Instance's distinct referenced Message Objects.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or updated to expire uploads.
    pub async fn instance_storage_usage(
        &self,
        instance_id: InstanceId,
    ) -> Result<u64, sqlx::Error> {
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let used = live_instance_storage_usage(&mut transaction).await?;
        transaction.commit().await?;
        Ok(used)
    }
}

pub(crate) async fn account_storage_usage(
    connection: &mut SqliteConnection,
    mail_account_id: &str,
) -> Result<u64, sqlx::Error> {
    let bytes = sqlx::query_scalar("SELECT storage_usage FROM mail_accounts WHERE id = ?")
        .bind(mail_account_id)
        .fetch_one(connection)
        .await?;
    counter_u64(bytes)
}

pub(crate) fn exceeds_storage_limit(used: u64, added: u64, limit: u64) -> bool {
    used > limit || added > limit - used
}

/// Reads the live usage and the extra bytes a reference would add within a guarded write.
pub(crate) async fn instance_storage_growth(
    connection: &mut SqliteConnection,
    message_object: &MessageObjectKey,
    size: u64,
) -> Result<(u64, u64), sqlx::Error> {
    let used = live_instance_storage_usage(connection).await?;
    let referenced: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM message_object_references
                        WHERE message_object = ? AND reference_count > 0)",
    )
    .bind(message_object.as_str())
    .fetch_one(connection)
    .await?;
    Ok((used, if referenced { 0 } else { size }))
}

async fn live_instance_storage_usage(
    connection: &mut SqliteConnection,
) -> Result<u64, sqlx::Error> {
    sqlx::query("DELETE FROM uploads WHERE expires_at <= unixepoch()")
        .execute(&mut *connection)
        .await?;
    let bytes = sqlx::query_scalar("SELECT bytes FROM instance_storage_usage")
        .fetch_one(connection)
        .await?;
    counter_u64(bytes)
}
