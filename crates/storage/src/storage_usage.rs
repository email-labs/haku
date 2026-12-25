//! Storage counters maintained alongside Message Object references.

use std::collections::BTreeMap;

use haku_core::email_address::EmailAddress;

use crate::{InstanceDatabases, mail_account_write::counter_u64};
use haku_id::{InstanceId, MailAccountId};
use sqlx::{QueryBuilder, Sqlite, types::Text};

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
            .bind(Text(mail_account_id))
            .fetch_one(&mut *connection)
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
        .bind(Text(mail_account_id))
        .fetch_one(&mut *connection)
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
                .fetch_optional(&mut *connection)
                .await?
                .map(counter_u64)
                .transpose()?,
        )
    }

    /// Returns stored Message bytes for each requested Mail Account present in the Instance.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mail_accounts_storage_usage(
        &self,
        instance_id: InstanceId,
        addresses: &[EmailAddress],
    ) -> Result<BTreeMap<String, u64>, ReadStorageUsageError> {
        if addresses.is_empty() {
            return Ok(BTreeMap::new());
        }
        let mut connection = self.open(instance_id).await?;
        let mut query = QueryBuilder::<Sqlite>::new(
            "SELECT address, storage_usage FROM mail_accounts WHERE address IN (",
        );
        let mut separated = query.separated(", ");
        for address in addresses {
            separated.push_bind(address.as_str());
        }
        separated.push_unseparated(")");
        let rows: Vec<(String, i64)> = query.build_query_as().fetch_all(&mut *connection).await?;
        let mut usage = BTreeMap::new();
        for (address, bytes) in rows {
            usage.insert(address, counter_u64(bytes)?);
        }
        Ok(usage)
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
        .bind(Text(mail_account_id))
        .fetch_optional(&mut *connection)
        .await?
        .map(|(address, bytes)| {
            let address = address
                .parse()
                .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
            Ok::<_, sqlx::Error>((address, counter_u64(bytes)?))
        })
        .transpose()?)
    }
}
