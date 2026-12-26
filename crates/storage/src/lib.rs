//! Mail persistence and storage adapters.

mod delivery;
mod dkim;
mod fingerprint;
mod imap_write;
mod instance_deletion;
mod jmap_write;
mod mail_account_write;
mod mailbox_tree;
mod mailboxes;
mod message_storage;
mod message_write;
pub mod outbox;
mod pool_cache;
mod read;
mod storage_quota_charge;
mod storage_usage;
mod submissions;

use std::{
    num::NonZeroUsize,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

use haku_core::email_address::EmailAddress;
use haku_id::{InstanceId, MailAccountId, MailboxId};
use sqlx::{Connection, Sqlite, pool::PoolConnection, types::Text};

use pool_cache::{DEFAULT_IDLE_EVICTION_TIMEOUT, DEFAULT_MAX_CACHED_INSTANCES, PoolCache};

pub use delivery::{DeliverMessageError, MessageDelivery, StoredMessage};
pub use dkim::{
    ActiveSelector, DkimConflict, DkimError, DkimMode, DomainDkim, NewSelector, RetentionSeconds,
    SelectorRecord, SelectorState,
};
pub use fingerprint::DeliveryFingerprint;
pub use imap_write::{AppendMessage, FlagUpdate, MessageTransfer, SearchResult, WriteMailError};
pub use jmap_write::{
    CreateMailboxInput, CreatedMailbox, EmailImportFailure, EmailImportResult, EmailPatchInput,
    EmailSetFailure, EmailSetRequest, EmailSetResult, ImportEmailInput, ImportedEmail,
    JmapWriteError, MailboxSetFailure, MailboxSetRequest, MailboxSetResult, NewUpload,
    UPLOAD_RETENTION_SECONDS, UpdateEmailInput, UpdateMailboxInput,
};
pub use mailbox_tree::normalize_mailbox_name;
pub use mailboxes::ReadMailboxError;
pub use message_storage::{
    InvalidMessageObjectKey, MessageObjectKey, MessageStorage, MessageStorageError,
};
pub use message_write::NewMessage;
pub use read::{
    ChangeLog, DataType, EmailFilter, EmailQuery, EmailQueryResult, EmailRow, EmailSnapshot,
    EmailSort, EmailSortProperty, LoggedChangeRow, MailAccountCredential, MailboxRow,
    MailboxSnapshot, ReadMailError, ThreadSnapshot,
};

pub use storage_quota_charge::RecipientStorageEstimate;
pub use storage_usage::{MailAccountStorageSnapshot, ReadStorageUsageError};
pub use submissions::{
    AppliedSubmissionStatus, ExpiredSubmissions, NewSubmission, RecordSubmissionError,
    SendingLimits, StatusChange, SubmissionQuota, SubmissionRecipient, SubmissionStatus,
    SubmissionStorageCheck,
    jmap::{
        JmapSubmissionCommit, JmapSubmissionRow, NewJmapSubmission, SubmissionGuard,
        SubmissionSource,
    },
};

/// Local SQLite instance databases rooted in Compute's data directory.
#[derive(Clone, Debug)]
pub struct InstanceDatabases {
    directory: PathBuf,
    pool_cache: Arc<PoolCache>,
}

/// A mail account write could not be completed.
#[derive(Debug, thiserror::Error)]
#[error("could not write the mail account")]
pub struct CreateMailAccountError(#[from] sqlx::Error);

/// A mail account removal could not be completed.
#[derive(Debug, thiserror::Error)]
#[error("could not remove the mail account")]
pub struct RemoveMailAccountError(#[from] sqlx::Error);

/// An Instance Database could not be deleted.
#[derive(Debug, thiserror::Error)]
#[error("could not delete the Instance Database")]
pub struct DeleteInstanceError(#[from] std::io::Error);

/// A mail account could not be looked up.
#[cfg(feature = "test-util")]
#[derive(Debug, thiserror::Error)]
#[error("could not read the mail account")]
pub struct ReadMailAccountError(#[from] sqlx::Error);

/// What provisioning does with the password of a Mail Account that already has the address.
#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub enum ExistingPassword {
    /// Its password stays as it is.
    Keep,
    /// The given password replaces it.
    Replace,
}

/// Outcome of provisioning a Mail Account in an Instance Database.
#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub struct CreatedMailAccount {
    /// Whether this call inserted a new Mail Account row.
    pub created: bool,
    /// The Mail Account's ID in the Instance Database.
    pub id: MailAccountId,
}

/// Migrations in schema-version order, starting at version one.
const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/0001_instance_database.sql"),
    include_str!("../migrations/0002_query_indexes.sql"),
];

impl InstanceDatabases {
    /// Default maximum number of Instance Database pools held warm in the cache.
    pub const DEFAULT_MAX_CACHED_INSTANCES: NonZeroUsize = DEFAULT_MAX_CACHED_INSTANCES;

    /// Default idle duration after which an unused Instance Database pool is evicted.
    pub const DEFAULT_IDLE_EVICTION_TIMEOUT: Duration = DEFAULT_IDLE_EVICTION_TIMEOUT;

    /// Uses an existing directory writable by Compute with default pool cache limits.
    #[must_use]
    pub fn new(directory: PathBuf) -> Self {
        Self::with_cache_limits(
            directory,
            Self::DEFAULT_MAX_CACHED_INSTANCES,
            Self::DEFAULT_IDLE_EVICTION_TIMEOUT,
        )
    }

    /// Uses an existing directory writable by Compute with explicit pool cache limits.
    #[must_use]
    pub fn with_cache_limits(
        directory: PathBuf,
        max_cached_instances: NonZeroUsize,
        idle_eviction_timeout: Duration,
    ) -> Self {
        Self::with_cache_limits_and_clock(
            directory,
            max_cached_instances,
            idle_eviction_timeout,
            Instant::now,
        )
    }

    /// Uses an existing directory writable by Compute with explicit cache limits and clock source.
    #[must_use]
    pub fn with_cache_limits_and_clock(
        directory: PathBuf,
        max_cached_instances: NonZeroUsize,
        idle_eviction_timeout: Duration,
        clock: impl Fn() -> Instant + Send + Sync + 'static,
    ) -> Self {
        let pool_cache = Arc::new(PoolCache::new(
            directory.clone(),
            max_cached_instances,
            idle_eviction_timeout,
            Arc::new(clock),
        ));
        Self {
            directory,
            pool_cache,
        }
    }

    /// Returns the number of Instance Database pools currently held in the cache.
    #[must_use]
    pub fn cached_instance_count(&self) -> usize {
        self.pool_cache.cached_instance_count()
    }

    /// Closes and removes cached Instance Database pools that have been idle for at least the
    /// configured idle eviction timeout, returning how many pools were evicted.
    pub async fn evict_idle(&self) -> usize {
        self.pool_cache.evict_idle().await
    }

    /// Migrates the instance database and inserts a mail account with its INBOX if it is absent.
    ///
    /// When `id` is provided, a newly inserted row uses that ID. When the address already exists,
    /// its ID is returned and `existing_password` decides what happens to its password hash.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written.
    pub async fn provision_mail_account(
        &self,
        instance_id: InstanceId,
        id: Option<MailAccountId>,
        address: &EmailAddress,
        password_hash: &str,
        existing_password: ExistingPassword,
    ) -> Result<CreatedMailAccount, CreateMailAccountError> {
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let candidate_id = id.unwrap_or_else(MailAccountId::generate);
        let result = sqlx::query(
            "INSERT INTO mail_accounts (id, address, password_hash) VALUES (?, ?, ?)
             ON CONFLICT (address) DO NOTHING",
        )
        .bind(Text(candidate_id))
        .bind(address.as_str())
        .bind(password_hash)
        .execute(&mut *transaction)
        .await?;
        let created = result.rows_affected() == 1;
        let account_id = if created {
            sqlx::query(
                "INSERT INTO mailboxes (id, mail_account_id, name, role)
                 VALUES (?, ?, 'INBOX', 'inbox')",
            )
            .bind(Text(MailboxId::generate()))
            .bind(Text(candidate_id))
            .execute(&mut *transaction)
            .await?;
            sqlx::query(
                "UPDATE mail_accounts
                 SET last_uid_validity = (
                     SELECT uid_validity FROM mailboxes
                     WHERE mail_account_id = mail_accounts.id AND role = 'inbox'
                 )
                 WHERE id = ?",
            )
            .bind(Text(candidate_id))
            .execute(&mut *transaction)
            .await?;
            sqlx::query(
                "INSERT OR IGNORE INTO subscriptions (mail_account_id, name) VALUES (?, 'INBOX')",
            )
            .bind(Text(candidate_id))
            .execute(&mut *transaction)
            .await?;
            candidate_id
        } else if existing_password == ExistingPassword::Replace {
            sqlx::query_scalar::<_, Text<MailAccountId>>(
                "UPDATE mail_accounts SET password_hash = ? WHERE address = ? RETURNING id",
            )
            .bind(password_hash)
            .bind(address.as_str())
            .fetch_one(&mut *transaction)
            .await?
            .0
        } else {
            sqlx::query_scalar::<_, Text<MailAccountId>>(
                "SELECT id FROM mail_accounts WHERE address = ?",
            )
            .bind(address.as_str())
            .fetch_one(&mut *transaction)
            .await?
            .0
        };
        transaction.commit().await?;
        Ok(CreatedMailAccount {
            created,
            id: account_id,
        })
    }

    /// Replaces the password hash of an existing mail account without changing its mail or settings.
    ///
    /// Returns false if the instance has no mail account with this ID, including when its address
    /// now belongs to a newer one.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written.
    pub async fn reset_mail_account_password(
        &self,
        instance_id: InstanceId,
        id: MailAccountId,
        password_hash: &str,
    ) -> Result<bool, CreateMailAccountError> {
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let result = sqlx::query("UPDATE mail_accounts SET password_hash = ? WHERE id = ?")
            .bind(password_hash)
            .bind(Text(id))
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await?;
        Ok(result.rows_affected() > 0)
    }

    /// Removes the mail account and its database records in one transaction.
    ///
    /// Returns false if the instance has no mail account with this ID, including when its address
    /// now belongs to a newer one, or if the instance was deleted.
    ///
    /// Shared message objects remain available to other mail accounts.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written.
    pub async fn remove_mail_account(
        &self,
        instance_id: InstanceId,
        id: MailAccountId,
    ) -> Result<bool, RemoveMailAccountError> {
        if instance_deletion::is_marked(&self.directory, instance_id)
            .await
            .map_err(sqlx::Error::from)?
        {
            return Ok(false);
        }
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let exists = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM mail_accounts WHERE id = ?)",
        )
        .bind(Text(id))
        .fetch_one(&mut *transaction)
        .await?;
        if exists {
            for sql in [
                "DELETE FROM mailbox_messages WHERE mailbox_id IN (SELECT id FROM mailboxes WHERE mail_account_id = ?)",
                "DELETE FROM message_keywords WHERE message_id IN (SELECT id FROM messages WHERE mail_account_id = ?)",
                "DELETE FROM message_headers WHERE message_id IN (SELECT id FROM messages WHERE mail_account_id = ?)",
                "DELETE FROM message_sent_dates WHERE message_id IN (SELECT id FROM messages WHERE mail_account_id = ?)",
                "DELETE FROM message_thread_keys WHERE mail_account_id = ?",
                "DELETE FROM messages WHERE mail_account_id = ?",
                "DELETE FROM mailboxes WHERE mail_account_id = ?",
                "DELETE FROM changes WHERE mail_account_id = ?",
                "DELETE FROM subscriptions WHERE mail_account_id = ?",
                "DELETE FROM uploads WHERE mail_account_id = ?",
                // The Submissions stay for delivery and quota, without what named their Messages.
                "UPDATE submissions SET original_message_id = NULL, original_subject = NULL WHERE mail_account_id = ?",
                "DELETE FROM mail_accounts WHERE id = ?",
            ] {
                sqlx::query(sql)
                    .bind(Text(id))
                    .execute(&mut *transaction)
                    .await?;
            }
        }
        transaction.commit().await?;
        Ok(exists)
    }

    /// Deletes the Instance Database durably, evicting and closing any cached pool, and refuses to
    /// open it or create it again.
    ///
    /// Repeating it succeeds, so an interrupted deletion can be finished.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be removed or its removal cannot be flushed.
    pub async fn delete_instance(
        &self,
        instance_id: InstanceId,
    ) -> Result<(), DeleteInstanceError> {
        self.pool_cache.delete_instance(instance_id).await?;
        Ok(())
    }

    /// Returns whether the instance has a mail account with this address.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    #[cfg(feature = "test-util")]
    pub async fn mail_account_exists(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
    ) -> Result<bool, ReadMailAccountError> {
        let mut connection = self.open(instance_id).await?;
        let exists = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM mail_accounts WHERE address = ?)",
        )
        .bind(address.as_str())
        .fetch_one(&mut *connection)
        .await?;
        Ok(exists)
    }

    /// Lists the Instances that have a database here.
    ///
    /// # Errors
    ///
    /// Returns an error if the directory cannot be read.
    pub async fn instance_ids(&self) -> std::io::Result<Vec<InstanceId>> {
        let mut entries = tokio::fs::read_dir(&self.directory).await?;
        let mut instances = Vec::new();
        while let Some(entry) = entries.next_entry().await? {
            let path = entry.path();
            if path
                .extension()
                .is_some_and(|extension| extension == "sqlite3")
                && let Some(id) = path
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .and_then(|stem| stem.parse().ok())
            {
                instances.push(id);
            }
        }
        Ok(instances)
    }

    /// Acquires a pooled connection to the instance database, migrating it on first cache load.
    pub(crate) async fn open(
        &self,
        instance_id: InstanceId,
    ) -> Result<PoolConnection<Sqlite>, sqlx::Error> {
        self.open_database(instance_id, true).await
    }

    async fn open_database(
        &self,
        instance_id: InstanceId,
        create_if_missing: bool,
    ) -> Result<PoolConnection<Sqlite>, sqlx::Error> {
        self.pool_cache
            .acquire(instance_id, create_if_missing)
            .await
    }
}
