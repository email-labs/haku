//! Mail persistence and storage adapters.

mod delivery;
mod dkim;
mod fingerprint;
mod imap_write;
mod instance_deletion;
mod jmap_write;
mod mail_account_write;
mod mailboxes;
mod message_storage;
mod message_write;
pub mod outbox;
mod read;
mod storage_quota_charge;
mod storage_usage;
mod submissions;

use std::{path::PathBuf, time::Duration};

use haku_core::email_address::EmailAddress;
use haku_id::{InstanceId, MailAccountId, MailboxId};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions, types::Text};

pub use delivery::{DeliverMessageError, MessageDelivery, StoredMessage};
pub use dkim::{
    ActiveSelector, DkimConflict, DkimError, DkimMode, DomainDkim, NewSelector, RetentionSeconds,
    SelectorRecord, SelectorState,
};
pub use fingerprint::DeliveryFingerprint;
pub use imap_write::{AppendMessage, SearchResult, WriteMailError, normalize_mailbox_name};
pub use jmap_write::{
    CreateMailboxInput, EmailImportFailure, EmailImportResult, EmailPatchInput, EmailSetFailure,
    EmailSetRequest, EmailSetResult, ImportEmailInput, ImportedEmail, JmapWriteError,
    MailboxSetFailure, MailboxSetRequest, MailboxSetResult, UPLOAD_RETENTION_SECONDS,
    UpdateEmailInput, UpdateMailboxInput,
};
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
#[derive(Debug)]
pub struct InstanceDatabases {
    directory: PathBuf,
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
#[derive(Debug, thiserror::Error)]
#[error("could not read the mail account")]
pub struct ReadMailAccountError(#[from] sqlx::Error);

/// Outcome of provisioning a Mail Account in an Instance Database.
#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub struct CreatedMailAccount {
    /// Whether this call inserted a new Mail Account row.
    pub created: bool,
    /// The Mail Account's ID in the Instance Database.
    pub id: MailAccountId,
}

/// Migrations in schema-version order, starting at version one.
const MIGRATIONS: &[&str] = &[include_str!("../migrations/0001_instance_database.sql")];

/// How long a write waits for another writer on the same instance file.
const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(10);

impl InstanceDatabases {
    /// Uses an existing directory writable by Compute.
    #[must_use]
    pub fn new(directory: PathBuf) -> Self {
        Self { directory }
    }

    /// Migrates the instance database and inserts a mail account with its INBOX if it is absent.
    ///
    /// An existing mail account retains its credential and returns false.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written.
    pub async fn create_mail_account(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
        password_hash: &str,
    ) -> Result<bool, CreateMailAccountError> {
        self.provision_mail_account(instance_id, None, address, password_hash, false)
            .await
            .map(|outcome| outcome.created)
    }

    /// Migrates the instance database and inserts a mail account with its INBOX if it is absent.
    ///
    /// When `id` is provided, a newly inserted row uses that ID. When the address already exists,
    /// its ID is returned and its password hash is updated only when `replace_password` is true.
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
        replace_password: bool,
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
        } else if replace_password {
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

    /// Deletes the Instance Database durably, and refuses to open it or create it again.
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
        instance_deletion::mark(&self.directory, instance_id).await?;
        self.remove_database(instance_id).await?;
        instance_deletion::sync_directory(&self.directory).await?;
        Ok(())
    }

    async fn remove_database(&self, instance_id: InstanceId) -> std::io::Result<()> {
        let database = self.database_path(instance_id);
        // A crash can leave the rollback journal, which holds pages of the database.
        let journal = self
            .directory
            .join(format!("{instance_id}.sqlite3-journal"));
        for path in [database, journal] {
            instance_deletion::missing_is_ok(tokio::fs::remove_file(path).await)?;
        }
        Ok(())
    }

    fn database_path(&self, instance_id: InstanceId) -> PathBuf {
        self.directory.join(format!("{instance_id}.sqlite3"))
    }

    /// Returns whether the instance has a mail account with this address.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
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
        .fetch_one(&mut connection)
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

    /// Opens the instance database, applying pending migrations.
    pub(crate) async fn open(
        &self,
        instance_id: InstanceId,
    ) -> Result<SqliteConnection, sqlx::Error> {
        self.open_database(instance_id, true).await
    }

    async fn open_database(
        &self,
        instance_id: InstanceId,
        create_if_missing: bool,
    ) -> Result<SqliteConnection, sqlx::Error> {
        let options = SqliteConnectOptions::new()
            .filename(self.database_path(instance_id))
            .create_if_missing(create_if_missing)
            .busy_timeout(SQLITE_BUSY_TIMEOUT);
        let mut connection = SqliteConnection::connect_with(&options).await?;
        if instance_deletion::is_marked(&self.directory, instance_id).await? {
            connection.close().await?;
            self.remove_database(instance_id).await?;
            return Err(instance_deletion::deleted_error().into());
        }
        let version = sqlx::query_scalar::<_, i32>("PRAGMA user_version")
            .fetch_one(&mut connection)
            .await?;
        if usize::try_from(version).is_ok_and(|version| version == MIGRATIONS.len()) {
            return Ok(connection);
        }
        // Reserve the write lock before reading the version again so two
        // Compute processes cannot both apply the same migration.
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let version = sqlx::query_scalar::<_, i32>("PRAGMA user_version")
            .fetch_one(&mut *transaction)
            .await?;
        let pending = usize::try_from(version)
            .ok()
            .and_then(|version| MIGRATIONS.get(version..))
            .ok_or_else(|| sqlx::Error::Protocol("unsupported instance schema version".into()))?;
        for migration in pending {
            sqlx::raw_sql(*migration).execute(&mut *transaction).await?;
        }
        if !pending.is_empty() {
            sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
                "PRAGMA user_version = {}",
                MIGRATIONS.len()
            )))
            .execute(&mut *transaction)
            .await?;
        }
        transaction.commit().await?;
        Ok(connection)
    }
}
