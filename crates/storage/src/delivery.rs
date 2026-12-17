//! Storing a received message's metadata in a mail account's INBOX.

use std::ops::ControlFlow;

use haku_core::{
    email_address::EmailAddress,
    message::{MessageId, ThreadId, Uid},
    storage_quota::StorageLimits,
    thread::base_subject,
};
use sqlx::{Connection, SqliteConnection};
use uuid::Uuid;

use crate::{
    DataType, DeliveryFingerprint, InstanceDatabases, InstanceId, MailAccountId, MessageObjectKey,
    mail_account_write::{
        Attempt, ChangeCounter, ChangeKind, MailAccountChange, WriteConflict, retry_conflicts,
    },
    storage_quota_charge::{StorageAddition, charge},
    storage_usage::{ReadStorageUsageError, StorageQuotaScope},
};

/// How long a sender's retry is recognised as the same delivery, in seconds.
///
/// Senders give up after 4 to 5 days (RFC 5321 section 4.5.4.1), so a
/// message with the same fingerprint later than this is a new message.
const RETRY_WINDOW: i64 = 5 * 24 * 60 * 60;

/// A received message to store for one mail account.
#[derive(Clone, Debug)]
pub struct NewMessage {
    /// The ID the stored message keeps; unique within the instance.
    pub id: MessageId,
    /// The message object already stored in the instance's message storage.
    pub message_object: MessageObjectKey,
    /// Recognises the same message when the sender retries a partial delivery.
    pub fingerprint: DeliveryFingerprint,
    /// Size of the message object in octets.
    pub size: u64,
    /// When the message was received, in seconds since the Unix epoch.
    pub received_at: i64,
    /// The decoded `Subject` header.
    pub subject: Option<String>,
    /// The `Message-ID` header, without angle brackets.
    pub header_message_id: Option<String>,
    /// The Message-IDs from `In-Reply-To` and `References`, without angle brackets.
    pub references: Vec<String>,
    /// Decoded headers `(lowercase name, value)` indexed for search.
    pub headers: Vec<(String, String)>,
    /// Encoded IMAP envelope and body structure.
    pub imap_metadata: haku_core::message::ImapMetadata,
    /// Calendar date `YYYY-MM-DD` from the `Date` header, if valid.
    pub sent_date: Option<String>,
}

/// Where a delivered message was stored.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct StoredMessage {
    /// The stored message's ID.
    pub id: MessageId,
    /// The thread the message joined or started.
    pub thread_id: ThreadId,
    /// The message's UID in the INBOX.
    pub uid: Uid,
    /// The mail account's change counter after the delivery.
    pub change: u64,
}

impl Snapshot {
    /// Advances the snapshot's Mail Account to its next change within `transaction`, if no other
    /// write moved it since the snapshot.
    pub(crate) async fn begin_change(
        &self,
        transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    ) -> Result<Option<MailAccountChange>, sqlx::Error> {
        self.counter.begin(transaction).await
    }
}

impl StoredMessage {
    fn from_snapshot(
        snapshot: &Snapshot,
        change: i64,
        message_id: MessageId,
    ) -> Result<Self, sqlx::Error> {
        let uid = u32::try_from(snapshot.uid_next)
            .ok()
            .and_then(Uid::new)
            .ok_or_else(|| sqlx::Error::Protocol("UID outside the IMAP range".into()))?;
        let change = u64::try_from(change).expect("change counter fits in u64");
        Ok(Self {
            id: message_id,
            thread_id: snapshot.thread_id,
            uid,
            change,
        })
    }
}

/// A message could not be stored in the instance database.
#[derive(Debug, thiserror::Error)]
#[error(transparent)]
pub struct DeliverMessageError(#[from] DeliverErrorKind);

#[derive(Debug, thiserror::Error)]
enum DeliverErrorKind {
    #[error("other writes to the mail account kept the message from being stored")]
    Conflict(#[from] WriteConflict),
    #[error("mail account storage quota exceeded")]
    MailAccountOverStorageQuota,
    #[error("instance storage quota exceeded")]
    InstanceOverStorageQuota,
    #[error("could not store the message")]
    Storage(#[from] sqlx::Error),
}

impl From<sqlx::Error> for DeliverMessageError {
    fn from(error: sqlx::Error) -> Self {
        Self(DeliverErrorKind::Storage(error))
    }
}

impl From<WriteConflict> for DeliverMessageError {
    fn from(conflict: WriteConflict) -> Self {
        Self(DeliverErrorKind::Conflict(conflict))
    }
}

impl DeliverMessageError {
    /// Returns whether this delivery exceeded the Mail Account storage limit.
    #[must_use]
    pub fn is_mail_account_over_storage_quota(&self) -> bool {
        matches!(self.0, DeliverErrorKind::MailAccountOverStorageQuota)
    }

    /// Returns whether this delivery exceeded the Instance storage limit.
    #[must_use]
    pub fn is_instance_over_storage_quota(&self) -> bool {
        matches!(self.0, DeliverErrorKind::InstanceOverStorageQuota)
    }

    /// Returns whether other writes to the mail account kept winning on every attempt.
    ///
    /// The failure is transient: delivering the same message again later can succeed.
    #[must_use]
    pub fn is_conflict(&self) -> bool {
        matches!(self.0, DeliverErrorKind::Conflict(_))
    }
}

/// What a delivery reads before writing, guarded by the change counter.
pub(crate) struct Snapshot {
    counter: ChangeCounter,
    inbox_id: String,
    uid_next: i64,
    thread_id: ThreadId,
}

impl InstanceDatabases {
    /// Stores the message in the mail account's INBOX, in its thread, with the next UID.
    ///
    /// The UID, the message rows and the change log entry are written in one
    /// atomic batch guarded by the change counter, and the batch is retried
    /// with fresh reads if another write committed first. The same write
    /// checks `storage_limits` against the Mail Account's and the Instance's
    /// usage, and charges the message. A message with the same fingerprint
    /// received within the retry window is a sender's retry: the earlier copy
    /// is returned and nothing is written or charged again. Returns `None`
    /// when the instance has no mail account with this address.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened or written, one for
    /// which [`DeliverMessageError::is_conflict`] holds if other writes to the
    /// mail account kept winning, or one for which
    /// [`DeliverMessageError::is_mail_account_over_storage_quota`] or
    /// [`DeliverMessageError::is_instance_over_storage_quota`] holds if a limit
    /// was reached.
    pub async fn deliver_message(
        &self,
        instance_id: InstanceId,
        recipient: &EmailAddress,
        message: &NewMessage,
        storage_limits: StorageLimits,
    ) -> Result<Option<StoredMessage>, DeliverMessageError> {
        let mut connection = self.open(instance_id).await?;
        retry_conflicts(&mut connection, "delivery", || {
            async |connection| {
                let Some(snapshot) = read_snapshot(connection, recipient.as_str(), message).await?
                else {
                    return Ok(Some(None));
                };
                let mail_account_id = snapshot.counter.mail_account_id();
                let stored = snapshot
                    .counter
                    .write_unless(
                        connection,
                        async |transaction| {
                            if let Some(stored) =
                                find_earlier_attempt(transaction, mail_account_id, message).await?
                            {
                                return Ok(ControlFlow::Break(Ok(Some(stored))));
                            }
                            if let Some(scope) = charge(
                                transaction,
                                storage_limits,
                                message.received_at,
                                StorageAddition::Message {
                                    mail_account_id: mail_account_id.as_str(),
                                    object: &message.message_object,
                                    size: message.size,
                                },
                            )
                            .await?
                            {
                                return Ok(ControlFlow::Break(Err(DeliverMessageError(
                                    match scope {
                                        StorageQuotaScope::MailAccount => {
                                            DeliverErrorKind::MailAccountOverStorageQuota
                                        }
                                        StorageQuotaScope::Instance => {
                                            DeliverErrorKind::InstanceOverStorageQuota
                                        }
                                    },
                                ))));
                            }
                            Ok(ControlFlow::Continue(()))
                        },
                        async |transaction, change, ()| {
                            Ok(
                                match insert_into_inbox(transaction, change, &snapshot, message)
                                    .await?
                                {
                                    Attempt::Commit(stored) => Attempt::Commit(Ok(Some(stored))),
                                    Attempt::Abandon(stored) => Attempt::Abandon(Ok(Some(stored))),
                                    Attempt::Conflict => Attempt::Conflict,
                                },
                            )
                        },
                    )
                    .await?;
                stored.transpose()
            }
        })
        .await
    }

    /// Checks whether delivering `message` to `recipient` fits `storage_limits`, before its
    /// Message Object is written.
    ///
    /// Returns the scope that refuses it. The check reads what [`Self::deliver_message`] reads
    /// and charges nothing, and a sender's retry of a message already stored passes, as it does
    /// in the guarded write. The write checks again, since other writes can land in between. A
    /// missing Mail Account passes, for the write to report.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened or read.
    pub async fn check_delivery_storage(
        &self,
        instance_id: InstanceId,
        recipient: &EmailAddress,
        message: &NewMessage,
        storage_limits: StorageLimits,
    ) -> Result<Option<StorageQuotaScope>, ReadStorageUsageError> {
        if storage_limits.is_unlimited() {
            return Ok(None);
        }
        let mut connection = self.open(instance_id).await?;
        // The write lock lets the usage read expire uploads.
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let mail_account_id: Option<String> =
            sqlx::query_scalar("SELECT id FROM mail_accounts WHERE address = ?")
                .bind(recipient.as_str())
                .fetch_optional(&mut *transaction)
                .await?;
        let scope = match mail_account_id {
            Some(mail_account_id) => {
                let id = mail_account_id
                    .parse()
                    .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
                if find_earlier_attempt(&mut transaction, &id, message)
                    .await?
                    .is_some()
                {
                    None
                } else {
                    charge(
                        &mut transaction,
                        storage_limits,
                        message.received_at,
                        StorageAddition::Message {
                            mail_account_id: &mail_account_id,
                            object: &message.message_object,
                            size: message.size,
                        },
                    )
                    .await?
                }
            }
            None => None,
        };
        transaction.commit().await?;
        Ok(scope)
    }
}

/// Reads what a delivery to `recipient` writes against, the Change Counter first so its guard
/// covers the rest; `None` when the instance has no such Mail Account or it has no INBOX.
pub(crate) async fn read_snapshot(
    connection: &mut SqliteConnection,
    recipient: &str,
    message: &NewMessage,
) -> Result<Option<Snapshot>, sqlx::Error> {
    let Some(mail_account_id) =
        sqlx::query_scalar::<_, String>("SELECT id FROM mail_accounts WHERE address = ?")
            .bind(recipient)
            .fetch_optional(&mut *connection)
            .await?
    else {
        return Ok(None);
    };
    let mail_account_id: MailAccountId = mail_account_id
        .parse()
        .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
    let Some(counter) = ChangeCounter::read(connection, &mail_account_id).await? else {
        return Ok(None);
    };
    let Some((inbox_id, uid_next)) = sqlx::query_as::<_, (String, i64)>(
        "SELECT id, uid_next FROM mailboxes WHERE mail_account_id = ? AND role = 'inbox'",
    )
    .bind(mail_account_id.as_str())
    .fetch_optional(&mut *connection)
    .await?
    else {
        return Ok(None);
    };
    let thread_id = find_thread(connection, mail_account_id.as_str(), message)
        .await?
        .unwrap_or_else(|| ThreadId::from(message.id));
    Ok(Some(Snapshot {
        counter,
        inbox_id,
        uid_next,
        thread_id,
    }))
}

/// Finds the copy an earlier attempt at delivering this message stored.
async fn find_earlier_attempt(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    message: &NewMessage,
) -> Result<Option<StoredMessage>, sqlx::Error> {
    let Some((id, thread_id, uid, change)) = sqlx::query_as::<_, (String, String, i64, i64)>(
        "SELECT m.id, m.thread_id, b.uid, b.change
         FROM messages m
         JOIN mailbox_messages b ON b.message_id = m.id
         JOIN mailboxes x ON x.id = b.mailbox_id AND x.role = 'inbox'
         WHERE m.mail_account_id = ? AND m.delivery_fingerprint = ? AND m.received_at >= ?
         ORDER BY m.rowid LIMIT 1",
    )
    .bind(mail_account_id.as_str())
    .bind(message.fingerprint.as_str())
    .bind(message.received_at.saturating_sub(RETRY_WINDOW))
    .fetch_optional(&mut *connection)
    .await?
    else {
        return Ok(None);
    };
    let decode = |error| sqlx::Error::Decode(Box::new(error));
    let id = MessageId::from(Uuid::parse_str(&id).map_err(decode)?);
    let thread_id = ThreadId::from(Uuid::parse_str(&thread_id).map_err(decode)?);
    let uid = u32::try_from(uid)
        .ok()
        .and_then(Uid::new)
        .ok_or_else(|| sqlx::Error::Protocol("UID outside the IMAP range".into()))?;
    let change = u64::try_from(change).map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
    Ok(Some(StoredMessage {
        id,
        thread_id,
        uid,
        change,
    }))
}

pub(crate) async fn find_thread_for_message(
    connection: &mut SqliteConnection,
    mail_account_id: &str,
    subject: Option<&str>,
    header_message_id: Option<&str>,
    references: &[String],
) -> Result<Option<ThreadId>, sqlx::Error> {
    let keys: Vec<&str> = header_message_id
        .into_iter()
        .chain(references.iter().map(String::as_str))
        .collect();
    find_thread_by_keys(connection, mail_account_id, subject, &keys).await
}

pub(crate) async fn find_thread_by_keys(
    connection: &mut SqliteConnection,
    mail_account_id: &str,
    subject: Option<&str>,
    keys: &[&str],
) -> Result<Option<ThreadId>, sqlx::Error> {
    let subject = base_subject(subject.unwrap_or_default());
    for key in keys {
        let thread = sqlx::query_scalar::<_, String>(
            "SELECT m.thread_id FROM message_thread_keys k
             JOIN messages m ON m.id = k.message_id
             WHERE k.mail_account_id = ? AND k.header_message_id = ? AND m.base_subject = ?
             ORDER BY m.rowid LIMIT 1",
        )
        .bind(mail_account_id)
        .bind(*key)
        .bind(&subject)
        .fetch_optional(&mut *connection)
        .await?;
        if let Some(thread) = thread {
            let thread =
                Uuid::parse_str(&thread).map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
            return Ok(Some(ThreadId::from(thread)));
        }
    }
    Ok(None)
}

async fn find_thread(
    connection: &mut SqliteConnection,
    mail_account_id: &str,
    message: &NewMessage,
) -> Result<Option<ThreadId>, sqlx::Error> {
    find_thread_for_message(
        connection,
        mail_account_id,
        message.subject.as_deref(),
        message.header_message_id.as_deref(),
        &message.references,
    )
    .await
}

fn thread_keys(message: &NewMessage) -> impl Iterator<Item = &str> {
    message
        .header_message_id
        .iter()
        .chain(&message.references)
        .map(String::as_str)
}

/// Adds the message to the snapshot's INBOX at `change`, the Mail Account's next change.
/// Returns `Conflict`, leaving the caller to roll back, if the INBOX's next UID moved since the
/// snapshot.
pub(crate) async fn insert_into_inbox(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    change: &mut MailAccountChange,
    snapshot: &Snapshot,
    message: &NewMessage,
) -> Result<Attempt<StoredMessage>, sqlx::Error> {
    let stored = StoredMessage::from_snapshot(snapshot, change.number(), message.id)?;
    let message_id = message.id.to_string();

    let uid_updated =
        increment_uid_next(transaction, &snapshot.inbox_id, snapshot.uid_next).await?;
    if uid_updated.rows_affected() != 1 {
        return Ok(Attempt::Conflict);
    }

    insert_message(transaction, snapshot, message, &message_id).await?;
    insert_thread_key_list(
        transaction,
        snapshot.counter.mail_account_id().as_str(),
        &message_id,
        &thread_keys(message).collect::<Vec<_>>(),
    )
    .await?;
    insert_message_headers(transaction, &message_id, &message.headers).await?;
    insert_sent_date(transaction, &message_id, message.sent_date.as_deref()).await?;
    insert_mailbox_message(
        transaction,
        &snapshot.inbox_id,
        &message_id,
        snapshot.uid_next,
        change.number(),
    )
    .await?;
    record_delivery_changes(change, message.id, snapshot);
    Ok(Attempt::Commit(stored))
}

pub(crate) fn counter_u64(value: i64) -> Result<u64, sqlx::Error> {
    u64::try_from(value).map_err(|error| sqlx::Error::Decode(Box::new(error)))
}

pub(crate) async fn next_uid_validity(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &str,
    last_uid_validity: &mut i64,
) -> Result<Option<i64>, sqlx::Error> {
    let now = sqlx::query_scalar::<_, i64>("SELECT unixepoch()")
        .fetch_one(&mut **transaction)
        .await?;
    let next = now.max(*last_uid_validity + 1).max(1);
    let updated = sqlx::query(
        "UPDATE mail_accounts SET last_uid_validity = ?
         WHERE id = ? AND last_uid_validity = ?",
    )
    .bind(next)
    .bind(mail_account_id)
    .bind(*last_uid_validity)
    .execute(&mut **transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Ok(None);
    }
    *last_uid_validity = next;
    Ok(Some(next))
}

pub(crate) async fn increment_uid_next(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mailbox_id: &str,
    expected_uid: i64,
) -> Result<sqlx::sqlite::SqliteQueryResult, sqlx::Error> {
    increment_uid_next_by(transaction, mailbox_id, expected_uid, 1).await
}

pub(crate) async fn increment_uid_next_by(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mailbox_id: &str,
    expected_uid: i64,
    count: i64,
) -> Result<sqlx::sqlite::SqliteQueryResult, sqlx::Error> {
    sqlx::query("UPDATE mailboxes SET uid_next = uid_next + ? WHERE id = ? AND uid_next = ?")
        .bind(count)
        .bind(mailbox_id)
        .bind(expected_uid)
        .execute(&mut **transaction)
        .await
}

async fn insert_message(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    snapshot: &Snapshot,
    message: &NewMessage,
    message_id: &str,
) -> Result<(), sqlx::Error> {
    let size = i64::try_from(message.size).map_err(|error| sqlx::Error::Encode(Box::new(error)))?;
    sqlx::query(
        "INSERT INTO messages (id, mail_account_id, thread_id, message_object, size,
                               received_at, subject, base_subject, header_message_id,
                               delivery_fingerprint, imap_envelope, imap_body_structure)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(message_id)
    .bind(snapshot.counter.mail_account_id().as_str())
    .bind(snapshot.thread_id.to_string())
    .bind(message.message_object.as_str())
    .bind(size)
    .bind(message.received_at)
    .bind(message.subject.as_deref())
    .bind(base_subject(message.subject.as_deref().unwrap_or_default()))
    .bind(message.header_message_id.as_deref())
    .bind(message.fingerprint.as_str())
    .bind(&message.imap_metadata.envelope)
    .bind(&message.imap_metadata.body_structure)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

pub(crate) async fn insert_thread_key_list(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &str,
    message_id: &str,
    keys: &[&str],
) -> Result<(), sqlx::Error> {
    for key in keys {
        sqlx::query(
            "INSERT INTO message_thread_keys (mail_account_id, header_message_id, message_id)
             VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(mail_account_id)
        .bind(*key)
        .bind(message_id)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

pub(crate) async fn insert_message_headers(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    message_id: &str,
    headers: &[(String, String)],
) -> Result<(), sqlx::Error> {
    for (position, (name, value)) in headers.iter().enumerate() {
        let position = i64::try_from(position).unwrap_or(i64::MAX);
        sqlx::query(
            "INSERT INTO message_headers (message_id, position, name, value)
             VALUES (?, ?, ?, ?)",
        )
        .bind(message_id)
        .bind(position)
        .bind(name)
        .bind(value)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

pub(crate) async fn insert_sent_date(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    message_id: &str,
    sent_date: Option<&str>,
) -> Result<(), sqlx::Error> {
    if let Some(sent_date) = sent_date {
        sqlx::query("INSERT INTO message_sent_dates (message_id, sent_date) VALUES (?, ?)")
            .bind(message_id)
            .bind(sent_date)
            .execute(&mut **transaction)
            .await?;
    }
    Ok(())
}

pub(crate) async fn insert_mailbox_message(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    inbox_id: &str,
    message_id: &str,
    uid_next: i64,
    change: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO mailbox_messages (mailbox_id, message_id, uid, change) VALUES (?, ?, ?, ?)",
    )
    .bind(inbox_id)
    .bind(message_id)
    .bind(uid_next)
    .bind(change)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

fn record_delivery_changes(
    change: &mut MailAccountChange,
    message_id: MessageId,
    snapshot: &Snapshot,
) {
    let thread_kind = if snapshot.thread_id == ThreadId::from(message_id) {
        ChangeKind::Created
    } else {
        ChangeKind::Updated
    };
    change.record(DataType::Email, message_id.to_string(), ChangeKind::Created);
    change.record(
        DataType::Thread,
        snapshot.thread_id.to_string(),
        thread_kind,
    );
    change.record(
        DataType::Mailbox,
        snapshot.inbox_id.clone(),
        ChangeKind::Counts,
    );
}
