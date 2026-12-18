//! Storing, copying, placing and deleting the Messages of a Mail Account.
//!
//! Every write path that adds or removes a Message goes through this module, within the
//! transaction of its Mail Account's change. It writes a Message with its dependent rows and logs
//! the change; the caller has already charged the Storage Quota and reserved the UIDs it places
//! the Message at.

use std::collections::BTreeSet;

use haku_core::{
    message::{ImapMetadata, MessageId, ThreadId},
    thread::base_subject,
};
use sqlx::{Row, Sqlite, SqliteConnection, Transaction};
use uuid::Uuid;

use crate::{
    DataType, DeliveryFingerprint, MailAccountId, MessageObjectKey,
    mail_account_write::{ChangeKind, MailAccountChange},
};

/// The metadata of a Message to store, whichever way it reaches the Mail Account.
#[derive(Clone, Debug)]
pub struct NewMessage {
    /// The ID the stored message keeps; unique within the instance.
    pub id: MessageId,
    /// The message object already stored in the instance's message storage.
    pub message_object: MessageObjectKey,
    /// Size of the message object in octets.
    pub size: u64,
    /// When the message was received, in seconds since the Unix epoch.
    ///
    /// An IMAP or JMAP client can choose it.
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
    pub imap_metadata: ImapMetadata,
    /// Calendar date `YYYY-MM-DD` from the `Date` header, if valid.
    pub sent_date: Option<String>,
}

impl NewMessage {
    /// Every Message-ID the message carries, its own first, which its Thread is found by.
    pub(crate) fn thread_keys(&self) -> impl Iterator<Item = &str> {
        self.header_message_id
            .iter()
            .chain(&self.references)
            .map(String::as_str)
    }

    /// The subject a message must share with a Thread to join it.
    pub(crate) fn base_subject(&self) -> String {
        base_subject(self.subject.as_deref().unwrap_or_default())
    }
}

/// Where a Message goes: a Mailbox and the UID reserved for the Message in it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Placement<'a> {
    pub(crate) mailbox_id: &'a str,
    pub(crate) uid: i64,
    /// Whether the Message carries `\Deleted` in this Mailbox.
    pub(crate) deleted: bool,
}

/// A Message to add to a Mail Account, with what its write path decided about it.
#[derive(Debug)]
pub(crate) struct MessageInsert<'a> {
    pub(crate) message: &'a NewMessage,
    /// The Thread from [`assign_thread`].
    pub(crate) thread_id: ThreadId,
    /// Recognises a sender's retry; only a delivered Message has one.
    pub(crate) fingerprint: Option<&'a DeliveryFingerprint>,
    pub(crate) keywords: &'a [String],
    pub(crate) placements: &'a [Placement<'a>],
}

/// Finds the Thread the message joins: the oldest one with its base subject and one of its
/// Message-IDs, or a Thread of its own.
pub(crate) async fn assign_thread(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    message: &NewMessage,
) -> Result<ThreadId, sqlx::Error> {
    let subject = message.base_subject();
    for key in message.thread_keys() {
        let thread = sqlx::query_scalar::<_, String>(
            "SELECT m.thread_id FROM message_thread_keys k
             JOIN messages m ON m.id = k.message_id
             WHERE k.mail_account_id = ? AND k.header_message_id = ? AND m.base_subject = ?
             ORDER BY m.rowid LIMIT 1",
        )
        .bind(mail_account_id.as_str())
        .bind(key)
        .bind(&subject)
        .fetch_optional(&mut *connection)
        .await?;
        if let Some(thread) = thread {
            let thread =
                Uuid::parse_str(&thread).map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
            return Ok(ThreadId::from(thread));
        }
    }
    Ok(ThreadId::from(message.id))
}

/// Takes the next `count` UIDs of the Mailbox, from `uid_next` as the caller read it.
///
/// Returns false, leaving the caller to report a conflict, if the Mailbox's next UID moved.
pub(crate) async fn reserve_uids(
    transaction: &mut Transaction<'_, Sqlite>,
    mailbox_id: &str,
    uid_next: i64,
    count: i64,
) -> Result<bool, sqlx::Error> {
    let updated =
        sqlx::query("UPDATE mailboxes SET uid_next = uid_next + ? WHERE id = ? AND uid_next = ?")
            .bind(count)
            .bind(mailbox_id)
            .bind(uid_next)
            .execute(&mut **transaction)
            .await?;
    Ok(updated.rows_affected() == 1)
}

/// Adds the Message to its Mailboxes and Thread, and logs the Email, Thread and Mailbox changes.
pub(crate) async fn insert_message(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &mut MailAccountChange,
    insert: &MessageInsert<'_>,
) -> Result<(), sqlx::Error> {
    let message = insert.message;
    let message_id = message.id.to_string();
    let thread_id = insert.thread_id.to_string();
    insert_message_row(
        transaction,
        &MessageRow {
            id: &message_id,
            mail_account_id: change.mail_account_id().as_str(),
            thread_id: &thread_id,
            message_object: message.message_object.as_str(),
            size: i64::try_from(message.size)
                .map_err(|error| sqlx::Error::Encode(Box::new(error)))?,
            received_at: message.received_at,
            subject: message.subject.as_deref(),
            base_subject: &message.base_subject(),
            header_message_id: message.header_message_id.as_deref(),
            fingerprint: insert.fingerprint.map(DeliveryFingerprint::as_str),
            imap_envelope: Some(&message.imap_metadata.envelope),
            imap_body_structure: Some(&message.imap_metadata.body_structure),
        },
    )
    .await?;
    insert_thread_keys(transaction, change.mail_account_id(), &message_id, message).await?;
    insert_headers(transaction, &message_id, &message.headers).await?;
    if let Some(sent_date) = &message.sent_date {
        sqlx::query("INSERT INTO message_sent_dates (message_id, sent_date) VALUES (?, ?)")
            .bind(&message_id)
            .bind(sent_date)
            .execute(&mut **transaction)
            .await?;
    }
    insert_keywords(transaction, &message_id, insert.keywords).await?;
    for placement in insert.placements {
        place_message(transaction, change, &message_id, *placement).await?;
        change.record(DataType::Mailbox, placement.mailbox_id, ChangeKind::Counts);
    }
    change.record(DataType::Email, message_id, ChangeKind::Created);
    let thread_kind = if insert.thread_id == ThreadId::from(message.id) {
        ChangeKind::Created
    } else {
        ChangeKind::Updated
    };
    change.record(DataType::Thread, thread_id, thread_kind);
    Ok(())
}

/// Adds a copy of the Message `source_id` in the same Thread, in no Mailbox yet, and logs the
/// Email and Thread changes.
pub(crate) async fn copy_message(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &mut MailAccountChange,
    source_id: &str,
    copy_id: &str,
) -> Result<(), sqlx::Error> {
    let source = sqlx::query(
        "SELECT thread_id, message_object, size, received_at, subject, base_subject,
                header_message_id, imap_envelope, imap_body_structure
         FROM messages WHERE id = ? AND mail_account_id = ?",
    )
    .bind(source_id)
    .bind(change.mail_account_id().as_str())
    .fetch_one(&mut **transaction)
    .await?;
    let thread_id: &str = source.try_get("thread_id")?;
    insert_message_row(
        transaction,
        &MessageRow {
            id: copy_id,
            mail_account_id: change.mail_account_id().as_str(),
            thread_id,
            message_object: source.try_get("message_object")?,
            size: source.try_get("size")?,
            received_at: source.try_get("received_at")?,
            subject: source.try_get("subject")?,
            base_subject: source.try_get("base_subject")?,
            header_message_id: source.try_get("header_message_id")?,
            fingerprint: None,
            imap_envelope: source.try_get("imap_envelope")?,
            imap_body_structure: source.try_get("imap_body_structure")?,
        },
    )
    .await?;
    for sql in [
        "INSERT INTO message_keywords (message_id, keyword)
         SELECT ?, keyword FROM message_keywords WHERE message_id = ?",
        "INSERT INTO message_headers (message_id, position, name, value)
         SELECT ?, position, name, value FROM message_headers WHERE message_id = ?",
        "INSERT INTO message_sent_dates (message_id, sent_date)
         SELECT ?, sent_date FROM message_sent_dates WHERE message_id = ?",
        "INSERT INTO message_thread_keys (message_id, mail_account_id, header_message_id)
         SELECT ?, mail_account_id, header_message_id
         FROM message_thread_keys WHERE message_id = ?",
    ] {
        sqlx::query(sql)
            .bind(copy_id)
            .bind(source_id)
            .execute(&mut **transaction)
            .await?;
    }
    change.record(DataType::Email, copy_id, ChangeKind::Created);
    change.record(DataType::Thread, thread_id, ChangeKind::Updated);
    Ok(())
}

/// Puts a stored Message in a Mailbox. The caller logs what that changes.
pub(crate) async fn place_message(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &MailAccountChange,
    message_id: &str,
    placement: Placement<'_>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO mailbox_messages (mailbox_id, message_id, uid, change, deleted)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(placement.mailbox_id)
    .bind(message_id)
    .bind(placement.uid)
    .bind(change.number())
    .bind(i64::from(placement.deleted))
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

/// Adds the keywords to a stored Message, keeping those it has.
pub(crate) async fn insert_keywords(
    transaction: &mut Transaction<'_, Sqlite>,
    message_id: &str,
    keywords: &[String],
) -> Result<(), sqlx::Error> {
    for keyword in keywords {
        sqlx::query(
            "INSERT INTO message_keywords (message_id, keyword) VALUES (?, ?)
             ON CONFLICT DO NOTHING",
        )
        .bind(message_id)
        .bind(keyword)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

/// Settles Messages just taken out of a Mailbox, each given as `(message ID, thread ID)`.
///
/// One that no Mailbox holds any more is deleted; the others are logged as updated.
pub(crate) async fn delete_unplaced_messages(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &mut MailAccountChange,
    removed: Vec<(String, String)>,
) -> Result<(), sqlx::Error> {
    let mut unplaced = Vec::new();
    for (message_id, thread_id) in removed {
        let still_in_mailbox = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM mailbox_messages WHERE message_id = ?)",
        )
        .bind(&message_id)
        .fetch_one(&mut **transaction)
        .await?;
        if still_in_mailbox {
            change.record(DataType::Email, message_id, ChangeKind::Updated);
        } else {
            unplaced.push((message_id, thread_id));
        }
    }
    delete_messages(transaction, change, &unplaced).await
}

/// Deletes Messages, each given as `(message ID, thread ID)`, from every Mailbox with all their
/// rows, and logs the Email and Thread changes.
///
/// The caller logs the Mailboxes whose counts change.
pub(crate) async fn delete_messages(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &mut MailAccountChange,
    messages: &[(String, String)],
) -> Result<(), sqlx::Error> {
    for (message_id, _) in messages {
        for sql in [
            "DELETE FROM mailbox_messages WHERE message_id = ?",
            "DELETE FROM message_keywords WHERE message_id = ?",
            "DELETE FROM message_headers WHERE message_id = ?",
            "DELETE FROM message_sent_dates WHERE message_id = ?",
            "DELETE FROM message_thread_keys WHERE message_id = ?",
            "DELETE FROM messages WHERE id = ?",
        ] {
            sqlx::query(sql)
                .bind(message_id)
                .execute(&mut **transaction)
                .await?;
        }
        change.record(DataType::Email, message_id, ChangeKind::Destroyed);
    }
    let threads: BTreeSet<&str> = messages
        .iter()
        .map(|(_, thread_id)| thread_id.as_str())
        .collect();
    for thread_id in threads {
        let remains = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM messages WHERE mail_account_id = ? AND thread_id = ?)",
        )
        .bind(change.mail_account_id().as_str())
        .bind(thread_id)
        .fetch_one(&mut **transaction)
        .await?;
        let kind = if remains {
            ChangeKind::Updated
        } else {
            ChangeKind::Destroyed
        };
        change.record(DataType::Thread, thread_id, kind);
    }
    Ok(())
}

/// The columns of one `messages` row.
struct MessageRow<'a> {
    id: &'a str,
    mail_account_id: &'a str,
    thread_id: &'a str,
    message_object: &'a str,
    size: i64,
    received_at: i64,
    subject: Option<&'a str>,
    base_subject: &'a str,
    header_message_id: Option<&'a str>,
    fingerprint: Option<&'a str>,
    /// `None` for a Message stored before IMAP metadata was.
    imap_envelope: Option<&'a [u8]>,
    /// `None` for a Message stored before IMAP metadata was.
    imap_body_structure: Option<&'a [u8]>,
}

async fn insert_message_row(
    transaction: &mut Transaction<'_, Sqlite>,
    row: &MessageRow<'_>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO messages (id, mail_account_id, thread_id, message_object, size,
                               received_at, subject, base_subject, header_message_id,
                               delivery_fingerprint, imap_envelope, imap_body_structure)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(row.id)
    .bind(row.mail_account_id)
    .bind(row.thread_id)
    .bind(row.message_object)
    .bind(row.size)
    .bind(row.received_at)
    .bind(row.subject)
    .bind(row.base_subject)
    .bind(row.header_message_id)
    .bind(row.fingerprint)
    .bind(row.imap_envelope)
    .bind(row.imap_body_structure)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn insert_thread_keys(
    transaction: &mut Transaction<'_, Sqlite>,
    mail_account_id: &MailAccountId,
    message_id: &str,
    message: &NewMessage,
) -> Result<(), sqlx::Error> {
    for key in message.thread_keys() {
        sqlx::query(
            "INSERT INTO message_thread_keys (mail_account_id, header_message_id, message_id)
             VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(mail_account_id.as_str())
        .bind(key)
        .bind(message_id)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

async fn insert_headers(
    transaction: &mut Transaction<'_, Sqlite>,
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
