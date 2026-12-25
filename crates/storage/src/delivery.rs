//! Storing a received message's metadata in a mail account's INBOX.

use std::ops::ControlFlow;

use haku_core::storage_quota::StorageQuotaScope;
use haku_core::{email_address::EmailAddress, message::Uid, storage_quota::StorageLimits};
use haku_id::{InstanceId, MailAccountId, MessageId, ThreadId};
use sqlx::{Connection, SqliteConnection, types::Text};

use crate::{
    DeliveryFingerprint, InstanceDatabases, NewMessage,
    mail_account_write::{
        Attempt, ChangeCounter, MailAccountChange, WriteConflict, retry_conflicts,
    },
    message_write::{MessageInsert, Placement, assign_thread, insert_message, reserve_uids},
    storage_quota_charge::{StorageAddition, charge},
    storage_usage::ReadStorageUsageError,
};

/// How long a sender's retry is recognised as the same delivery, in seconds.
///
/// Senders give up after 4 to 5 days (RFC 5321 section 4.5.4.1), so a
/// message with the same fingerprint later than this is a new message.
const RETRY_WINDOW: i64 = 5 * 24 * 60 * 60;

/// A Message to deliver to one Mail Account's INBOX.
#[derive(Clone, Debug)]
pub struct MessageDelivery {
    /// The message to store.
    pub message: NewMessage,
    /// Recognises the same message when the sender retries a partial delivery.
    pub fingerprint: DeliveryFingerprint,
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
    #[error(transparent)]
    OverStorageQuota(StorageQuotaScope),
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
    /// Returns the scope if the delivery exceeded a storage quota.
    #[must_use]
    pub fn storage_quota_scope(&self) -> Option<StorageQuotaScope> {
        match self.0 {
            DeliverErrorKind::OverStorageQuota(scope) => Some(scope),
            DeliverErrorKind::Conflict(_) | DeliverErrorKind::Storage(_) => None,
        }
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
    /// [`DeliverMessageError::storage_quota_scope`] identifies the limit reached.
    pub async fn deliver_message(
        &self,
        instance_id: InstanceId,
        recipient: &EmailAddress,
        delivery: &MessageDelivery,
        storage_limits: StorageLimits,
    ) -> Result<Option<StoredMessage>, DeliverMessageError> {
        let mut connection = self.open(instance_id).await?;
        retry_conflicts(&mut connection, "delivery", || {
            async |connection| {
                let Some(snapshot) =
                    read_snapshot(connection, recipient.as_str(), &delivery.message).await?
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
                                find_earlier_attempt(transaction, mail_account_id, delivery).await?
                            {
                                return Ok(ControlFlow::Break(Ok(Some(stored))));
                            }
                            if let Some(scope) = charge(
                                transaction,
                                storage_limits,
                                delivery.message.received_at,
                                mail_account_id,
                                StorageAddition::Message {
                                    object: &delivery.message.message_object,
                                    size: delivery.message.size,
                                },
                            )
                            .await?
                            {
                                return Ok(ControlFlow::Break(Err(DeliverMessageError(
                                    DeliverErrorKind::OverStorageQuota(scope),
                                ))));
                            }
                            Ok(ControlFlow::Continue(()))
                        },
                        async |transaction, change, ()| {
                            Ok(
                                match insert_into_inbox(transaction, change, &snapshot, delivery)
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

    /// Checks whether delivering the message to `recipient` fits `storage_limits`, before its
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
        delivery: &MessageDelivery,
        storage_limits: StorageLimits,
    ) -> Result<Option<StorageQuotaScope>, ReadStorageUsageError> {
        if storage_limits.is_unlimited() {
            return Ok(None);
        }
        let mut connection = self.open(instance_id).await?;
        // The write lock lets the usage read expire uploads.
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let mail_account_id: Option<Text<MailAccountId>> =
            sqlx::query_scalar("SELECT id FROM mail_accounts WHERE address = ?")
                .bind(recipient.as_str())
                .fetch_optional(&mut *transaction)
                .await?;
        let scope = match mail_account_id {
            Some(Text(mail_account_id)) => {
                if find_earlier_attempt(&mut transaction, &mail_account_id, delivery)
                    .await?
                    .is_some()
                {
                    None
                } else {
                    charge(
                        &mut transaction,
                        storage_limits,
                        delivery.message.received_at,
                        &mail_account_id,
                        StorageAddition::Message {
                            object: &delivery.message.message_object,
                            size: delivery.message.size,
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
    let Some(Text(mail_account_id)) = sqlx::query_scalar::<_, Text<MailAccountId>>(
        "SELECT id FROM mail_accounts WHERE address = ?",
    )
    .bind(recipient)
    .fetch_optional(&mut *connection)
    .await?
    else {
        return Ok(None);
    };
    let Some(counter) = ChangeCounter::read(connection, &mail_account_id).await? else {
        return Ok(None);
    };
    let Some((inbox_id, uid_next)) = sqlx::query_as::<_, (String, i64)>(
        "SELECT id, uid_next FROM mailboxes WHERE mail_account_id = ? AND role = 'inbox'",
    )
    .bind(Text(mail_account_id))
    .fetch_optional(&mut *connection)
    .await?
    else {
        return Ok(None);
    };
    let thread_id = assign_thread(connection, &mail_account_id, message).await?;
    Ok(Some(Snapshot {
        counter,
        inbox_id,
        uid_next,
        thread_id,
    }))
}

/// Finds an earlier copy of the same message delivered within the retry window.
const FIND_EARLIER_ATTEMPT_SQL: &str = "SELECT m.id, m.thread_id, b.uid, b.change
         FROM messages m
         JOIN mailbox_messages b ON b.message_id = m.id
         JOIN mailboxes x ON x.id = b.mailbox_id AND x.role = 'inbox'
         WHERE m.mail_account_id = ? AND m.delivery_fingerprint = ? AND m.received_at >= ?
         ORDER BY m.received_at, m.rowid LIMIT 1";

/// Finds the copy an earlier attempt at delivering this message stored.
async fn find_earlier_attempt(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    delivery: &MessageDelivery,
) -> Result<Option<StoredMessage>, sqlx::Error> {
    let Some((Text(id), Text(thread_id), uid, change)) =
        sqlx::query_as::<_, (Text<MessageId>, Text<ThreadId>, i64, i64)>(FIND_EARLIER_ATTEMPT_SQL)
            .bind(Text(mail_account_id))
            .bind(delivery.fingerprint.as_str())
            .bind(delivery.message.received_at.saturating_sub(RETRY_WINDOW))
            .fetch_optional(&mut *connection)
            .await?
    else {
        return Ok(None);
    };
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

/// Adds the message to the snapshot's INBOX at `change`, the Mail Account's next change.
/// Returns `Conflict`, leaving the caller to roll back, if the INBOX's next UID moved since the
/// snapshot.
pub(crate) async fn insert_into_inbox(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    change: &mut MailAccountChange,
    snapshot: &Snapshot,
    delivery: &MessageDelivery,
) -> Result<Attempt<StoredMessage>, sqlx::Error> {
    let stored = StoredMessage::from_snapshot(snapshot, change.number(), delivery.message.id)?;
    if !reserve_uids(transaction, &snapshot.inbox_id, snapshot.uid_next, 1).await? {
        return Ok(Attempt::Conflict);
    }
    insert_message(
        transaction,
        change,
        &MessageInsert {
            message: &delivery.message,
            thread_id: snapshot.thread_id,
            fingerprint: Some(&delivery.fingerprint),
            keywords: &[],
            placements: &[Placement {
                mailbox_id: &snapshot.inbox_id,
                uid: snapshot.uid_next,
                deleted: false,
            }],
        },
    )
    .await?;
    Ok(Attempt::Commit(stored))
}

#[cfg(test)]
mod query_plan_tests {
    use haku_core::email_address::EmailAddress;
    use haku_id::InstanceId;
    use sqlx::{Row, types::Text};

    use super::FIND_EARLIER_ATTEMPT_SQL;
    use crate::{ExistingPassword, InstanceDatabases};

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    #[tokio::test]
    async fn delivery_retry_lookup_uses_fingerprint_and_mailbox_message_indexes() -> TestResult {
        let directory = tempfile::tempdir()?;
        let databases = InstanceDatabases::new(directory.path().to_owned());
        let instance_id = InstanceId::from_u128(1);
        let address: EmailAddress = "mail@example.test".parse()?;
        let account = databases
            .provision_mail_account(instance_id, None, &address, "hash", ExistingPassword::Keep)
            .await?
            .id;
        let mut connection = databases.open(instance_id).await?;
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            "EXPLAIN QUERY PLAN {FIND_EARLIER_ATTEMPT_SQL}"
        )))
        .bind(Text(account))
        .bind("fp")
        .bind(1_700_000_000_i64)
        .fetch_all(&mut *connection)
        .await?;
        let details: Vec<String> = rows
            .into_iter()
            .map(|row| row.try_get(3))
            .collect::<Result<_, _>>()?;
        assert!(
            details.iter().any(|detail| detail.contains(
                "SEARCH m USING INDEX messages_by_delivery_fingerprint (mail_account_id=? AND delivery_fingerprint=? AND received_at>?)"
            )),
            "expected delivery retry lookup to use messages_by_delivery_fingerprint, got: {details:?}"
        );
        assert!(
            details.iter().any(|detail| detail.contains(
                "SEARCH b USING COVERING INDEX mailbox_messages_by_message (message_id=?)"
            )),
            "expected delivery retry lookup to use mailbox_messages_by_message, got: {details:?}"
        );
        assert!(
            details
                .iter()
                .all(|detail| !detail.contains("TEMP B-TREE") && !detail.contains("SCAN")),
            "expected no temp sort or full table scan in delivery retry lookup, got: {details:?}"
        );
        Ok(())
    }
}
