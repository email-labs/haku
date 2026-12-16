//! Mail persistence and storage adapters.

mod delivery;
mod dkim;
mod fingerprint;
mod imap_write;
mod jmap_write;
mod mail_account_write;
mod mailboxes;
mod message_storage;
pub mod outbox;
mod read;
mod storage_usage;
mod submissions;

use std::{fmt, path::PathBuf, time::Duration};

use haku_core::email_address::EmailAddress;
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};
use uuid::Uuid;

pub use delivery::{DeliverMessageError, NewMessage, StoredMessage};
pub use dkim::{
    ActiveSelector, DkimConflict, DkimError, DkimMode, DomainDkim, NewSelector, RetentionSeconds,
    SelectorRecord, SelectorState,
};
pub use fingerprint::DeliveryFingerprint;
pub use imap_write::{
    AppendMessage, AppendResult, ExpungeResult, FlagUpdateMode, MailboxMutationOutcome,
    MailboxSearch, SearchResult, StoreFlagsResult, StoredMessageFlags, SubscribedMailbox,
    TransferOutcome, WriteMailError, normalize_mailbox_name,
};
pub use jmap_write::{
    CreateMailboxInput, EmailImportFailure, EmailImportResult, EmailPatchInput, EmailSetFailure,
    EmailSetRequest, EmailSetResult, ImportEmailInput, ImportedEmail, JmapWriteError,
    MailboxSetFailure, MailboxSetRequest, MailboxSetResult, UPLOAD_RETENTION_SECONDS,
    UpdateEmailInput, UpdateMailboxInput,
};
pub use mailboxes::{MailboxContents, MailboxEntry, ReadMailboxError};
pub use message_storage::{
    InvalidMessageObjectKey, MessageObjectKey, MessageStorage, MessageStorageError,
};
pub use read::{
    ChangeLog, DataType, EmailFilter, EmailQuery, EmailQueryResult, EmailRow, EmailSnapshot,
    EmailSort, EmailSortProperty, LoggedChangeRow, MailAccountCredential, MailAccountId,
    MailboxRow, MailboxSnapshot, ReadMailError, ThreadSnapshot,
};

pub use storage_usage::{MailAccountStorageSnapshot, ReadStorageUsageError, StorageQuotaScope};
pub use submissions::{
    AppliedSubmissionStatus, ExpiredSubmissions, NewSubmission, RecordSubmissionError,
    SendingLimits, StatusChange, SubmissionQuota, SubmissionRecipient, SubmissionStatus,
    jmap::{
        JmapSubmissionCommit, JmapSubmissionRow, NewJmapSubmission, SubmissionGuard,
        SubmissionSource,
    },
};

/// Registry identity used to select a local instance database.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct InstanceId(Uuid);

impl From<Uuid> for InstanceId {
    fn from(id: Uuid) -> Self {
        Self(id)
    }
}

impl From<InstanceId> for Uuid {
    fn from(id: InstanceId) -> Self {
        id.0
    }
}

impl fmt::Display for InstanceId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(formatter)
    }
}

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

/// A mail account could not be looked up.
#[derive(Debug, thiserror::Error)]
#[error("could not read the mail account")]
pub struct ReadMailAccountError(#[from] sqlx::Error);

/// Migrations in schema-version order, starting at version one.
const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/0001_mail_accounts.sql"),
    include_str!("../migrations/0002_messages.sql"),
    include_str!("../migrations/0003_delivery_fingerprints.sql"),
    include_str!("../migrations/0004_change_kinds.sql"),
    include_str!("../migrations/0005_jmap_organise.sql"),
    include_str!("../migrations/0006_imap_organise.sql"),
    include_str!("../migrations/0007_imap_metadata.sql"),
    include_str!("../migrations/0008_dkim_selectors.sql"),
    include_str!("../migrations/0009_submissions.sql"),
    include_str!("../migrations/0010_jmap_submissions.sql"),
    include_str!("../migrations/0011_submission_status.sql"),
    include_str!("../migrations/0012_submission_expiry.sql"),
    include_str!("../migrations/0013_submission_dkim.sql"),
    include_str!("../migrations/0014_storage_usage.sql"),
];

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
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let result = sqlx::query(
            "INSERT INTO mail_accounts (address, password_hash) VALUES (?, ?)
             ON CONFLICT (address) DO NOTHING",
        )
        .bind(address.as_str())
        .bind(password_hash)
        .execute(&mut *transaction)
        .await?;
        let created = result.rows_affected() == 1;
        if created {
            sqlx::query(
                "INSERT INTO mailboxes (mail_account_id, name, role)
                 SELECT id, 'INBOX', 'inbox' FROM mail_accounts WHERE address = ?",
            )
            .bind(address.as_str())
            .execute(&mut *transaction)
            .await?;
            sqlx::query(
                "UPDATE mail_accounts
                 SET last_uid_validity = (
                     SELECT uid_validity FROM mailboxes
                     WHERE mail_account_id = mail_accounts.id AND role = 'inbox'
                 )
                 WHERE address = ?",
            )
            .bind(address.as_str())
            .execute(&mut *transaction)
            .await?;
            sqlx::query(
                "INSERT OR IGNORE INTO subscriptions (mail_account_id, name)
                 SELECT id, 'INBOX' FROM mail_accounts WHERE address = ?",
            )
            .bind(address.as_str())
            .execute(&mut *transaction)
            .await?;
        }
        transaction.commit().await?;
        Ok(created)
    }

    /// Removes the mail account and its database records in one transaction.
    ///
    /// Shared message objects remain available to other mail accounts.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written.
    pub async fn remove_mail_account(
        &self,
        instance_id: InstanceId,
        address: &EmailAddress,
    ) -> Result<bool, RemoveMailAccountError> {
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let id = sqlx::query_scalar::<_, String>("SELECT id FROM mail_accounts WHERE address = ?")
            .bind(address.as_str())
            .fetch_optional(&mut *transaction)
            .await?;
        if let Some(id) = &id {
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
                sqlx::query(sql).bind(id).execute(&mut *transaction).await?;
            }
        }
        transaction.commit().await?;
        Ok(id.is_some())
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
                    .and_then(|stem| stem.parse::<uuid::Uuid>().ok())
            {
                instances.push(InstanceId::from(id));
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
            .filename(self.directory.join(format!("{instance_id}.sqlite3")))
            .create_if_missing(create_if_missing)
            .busy_timeout(SQLITE_BUSY_TIMEOUT);
        let mut connection = SqliteConnection::connect_with(&options).await?;
        if read_recorded_schema_version(&mut connection)
            .await?
            .and_then(|version| usize::try_from(version).ok())
            .is_some_and(|version| version == MIGRATIONS.len())
        {
            return Ok(connection);
        }
        // Reserve the write lock before reading the version again so two
        // Compute processes cannot both apply the same migration.
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS _haku_schema_version (
                 id INTEGER PRIMARY KEY CHECK (id = 1),
                 version INTEGER NOT NULL
             )",
        )
        .execute(&mut *transaction)
        .await?;
        let recorded =
            sqlx::query_scalar::<_, i32>("SELECT version FROM _haku_schema_version WHERE id = 1")
                .fetch_optional(&mut *transaction)
                .await?;
        let version = match recorded {
            Some(version) => version,
            None => legacy_schema_version(&mut transaction).await?,
        };
        let pending = usize::try_from(version)
            .ok()
            .and_then(|version| MIGRATIONS.get(version..))
            .ok_or_else(|| sqlx::Error::Protocol("unsupported instance schema version".into()))?;
        for migration in pending {
            sqlx::raw_sql(*migration).execute(&mut *transaction).await?;
        }
        if recorded.is_none() || !pending.is_empty() {
            let target = i32::try_from(MIGRATIONS.len()).map_err(|_overflow| {
                sqlx::Error::Protocol("migration count exceeds SQLite integer range".into())
            })?;
            sqlx::query(
                "INSERT INTO _haku_schema_version (id, version) VALUES (1, ?)
                 ON CONFLICT (id) DO UPDATE SET version = excluded.version",
            )
            .bind(target)
            .execute(&mut *transaction)
            .await?;
        }
        transaction.commit().await?;
        Ok(connection)
    }
}

/// Reads the schema version from `_haku_schema_version` if that table exists.
async fn read_recorded_schema_version(
    connection: &mut SqliteConnection,
) -> Result<Option<i32>, sqlx::Error> {
    let has_table = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (
             SELECT 1 FROM sqlite_master
             WHERE type = 'table' AND name = '_haku_schema_version'
         )",
    )
    .fetch_one(&mut *connection)
    .await?;
    if !has_table {
        return Ok(None);
    }
    sqlx::query_scalar::<_, i32>("SELECT version FROM _haku_schema_version WHERE id = 1")
        .fetch_optional(connection)
        .await
}

/// Returns the starting schema version when `_haku_schema_version` has no row yet.
///
/// Fresh databases start at version 0 without touching `PRAGMA user_version`
/// (which managed SQLite providers like Cloudflare D1 block). Existing local
/// SQLite databases created before the version table was introduced already
/// have `mail_accounts` and fall back once to `PRAGMA user_version`.
async fn legacy_schema_version(connection: &mut SqliteConnection) -> Result<i32, sqlx::Error> {
    let has_existing_schema = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (
             SELECT 1 FROM sqlite_master
             WHERE type = 'table' AND name = 'mail_accounts'
         )",
    )
    .fetch_one(&mut *connection)
    .await?;
    if !has_existing_schema {
        return Ok(0);
    }
    sqlx::query_scalar::<_, i32>("PRAGMA user_version")
        .fetch_one(connection)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn fresh_database_tracks_schema_version_in_table_without_user_version()
    -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let databases = InstanceDatabases::new(directory.path().to_path_buf());
        let instance_id = InstanceId::from(Uuid::new_v4());

        let mut connection = databases.open(instance_id).await?;
        let recorded =
            sqlx::query_scalar::<_, i32>("SELECT version FROM _haku_schema_version WHERE id = 1")
                .fetch_one(&mut connection)
                .await?;
        let user_version = sqlx::query_scalar::<_, i32>("PRAGMA user_version")
            .fetch_one(&mut connection)
            .await?;
        assert_eq!(usize::try_from(recorded)?, MIGRATIONS.len());
        assert_eq!(user_version, 0);
        drop(connection);

        // Re-opening takes the fast path and preserves the version row.
        let mut reopened = databases.open(instance_id).await?;
        let recorded_again =
            sqlx::query_scalar::<_, i32>("SELECT version FROM _haku_schema_version WHERE id = 1")
                .fetch_one(&mut reopened)
                .await?;
        assert_eq!(usize::try_from(recorded_again)?, MIGRATIONS.len());
        Ok(())
    }

    #[tokio::test]
    async fn legacy_user_version_database_backfills_schema_version_table()
    -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let databases = InstanceDatabases::new(directory.path().to_path_buf());
        let instance_id = InstanceId::from(Uuid::new_v4());

        let options = SqliteConnectOptions::new()
            .filename(directory.path().join(format!("{instance_id}.sqlite3")))
            .create_if_missing(true);
        let mut legacy = SqliteConnection::connect_with(&options).await?;
        sqlx::raw_sql(MIGRATIONS[0]).execute(&mut legacy).await?;
        sqlx::raw_sql("PRAGMA user_version = 1")
            .execute(&mut legacy)
            .await?;
        drop(legacy);

        let mut upgraded = databases.open(instance_id).await?;
        let recorded =
            sqlx::query_scalar::<_, i32>("SELECT version FROM _haku_schema_version WHERE id = 1")
                .fetch_one(&mut upgraded)
                .await?;
        assert_eq!(usize::try_from(recorded)?, MIGRATIONS.len());
        Ok(())
    }
}
