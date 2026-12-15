//! Storage counters maintained alongside Message Object references.

use haku_core::email_address::EmailAddress;
use sqlx::{Connection, SqliteConnection};

use crate::{InstanceDatabases, InstanceId, delivery::counter_u64};

impl InstanceDatabases {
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
        sqlx::query("DELETE FROM uploads WHERE expires_at <= unixepoch()")
            .execute(&mut *transaction)
            .await?;
        let bytes = sqlx::query_scalar("SELECT bytes FROM instance_storage_usage")
            .fetch_one(&mut *transaction)
            .await?;
        transaction.commit().await?;
        counter_u64(bytes)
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
