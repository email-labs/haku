//! Reading a mail account's credential, mailboxes and their messages.

use std::{
    collections::{BTreeSet, HashMap},
    num::NonZeroU32,
};

use haku_core::{
    imap::{CachedImapMetadata, MailboxContents, MailboxMessage, MessageImapMetadata},
    message::Uid,
};
use haku_id::{InstanceId, MailAccountId, MailboxId};
use sqlx::types::Text;

use crate::{
    InstanceDatabases, MessageObjectKey,
    mailbox_tree::{MailboxPath, MailboxTree},
};

/// Maximum UIDs bound in one SQLite `IN (...)` query, staying below SQLite's
/// default `SQLITE_MAX_VARIABLE_NUMBER` limit (999 on older builds, 32766 on newer builds).
const UID_QUERY_BATCH_SIZE: usize = 500;

/// A mailbox could not be read.
#[derive(Debug, thiserror::Error)]
#[error("could not read the mailbox")]
pub struct ReadMailboxError(#[from] sqlx::Error);

impl InstanceDatabases {
    /// Returns the paths of the mail account's mailboxes, INBOX first and then in order.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mailbox_names(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<Vec<String>, ReadMailboxError> {
        let mut connection = self.open(instance_id).await?;
        Ok(MailboxTree::read(&mut connection, mail_account_id)
            .await?
            .paths()
            .into_iter()
            .map(String::from)
            .collect())
    }

    /// Returns the mailbox at this full path and its messages, read in one transaction.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mailbox_contents(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        path: &str,
    ) -> Result<Option<MailboxContents>, ReadMailboxError> {
        let mut connection = self.open(instance_id).await?;
        let mut transaction = sqlx::Connection::begin(&mut *connection).await?;
        let change_counter =
            sqlx::query_scalar::<_, i64>("SELECT change_counter FROM mail_accounts WHERE id = ?")
                .bind(Text(mail_account_id))
                .fetch_optional(&mut *transaction)
                .await?;
        let tree = MailboxTree::read(&mut transaction, mail_account_id).await?;
        // Only a path already in its normal form names a Mailbox here.
        let mailbox = path
            .parse::<MailboxPath>()
            .ok()
            .filter(|normalized| normalized.as_str() == path)
            .and_then(|path| tree.at_path(&path));
        let (Some(change_counter), Some(mailbox)) = (change_counter, mailbox) else {
            return Ok(None);
        };
        let id = mailbox.id;
        let uid_validity = decode_nonzero(mailbox.uid_validity)?.into();
        let uid_next = decode_nonzero(mailbox.uid_next)?.into();
        let rows = sqlx::query_as::<_, (String, i64, i64, i64, bool)>(
            "SELECT mm.message_id, mm.uid, m.size, m.received_at, mm.deleted != 0
             FROM mailbox_messages mm JOIN messages m ON m.id = mm.message_id
             WHERE mm.mailbox_id = ? ORDER BY mm.uid",
        )
        .bind(Text(id))
        .fetch_all(&mut *transaction)
        .await?;
        let keyword_rows = sqlx::query_as::<_, (String, String)>(
            "SELECT mk.message_id, mk.keyword
             FROM message_keywords mk
             JOIN mailbox_messages mm ON mm.message_id = mk.message_id
             WHERE mm.mailbox_id = ?
             ORDER BY mk.keyword",
        )
        .bind(Text(id))
        .fetch_all(&mut *transaction)
        .await?;
        transaction.commit().await?;
        let mut keywords_by_message: HashMap<String, Vec<String>> = HashMap::new();
        for (message_id, keyword) in keyword_rows {
            keywords_by_message
                .entry(message_id)
                .or_default()
                .push(keyword);
        }
        let messages = rows
            .into_iter()
            .map(|(message_id, uid, size, received_at, deleted)| {
                Ok(MailboxMessage {
                    uid: Uid::from(decode_nonzero(uid)?),
                    size: u64::try_from(size).map_err(|_size_error| invalid())?,
                    received_at,
                    deleted,
                    keywords: keywords_by_message.remove(&message_id).unwrap_or_default(),
                })
            })
            .collect::<Result<Vec<_>, sqlx::Error>>()?;
        Ok(Some(MailboxContents {
            id,
            uid_validity,
            uid_next,
            change_counter: u64::try_from(change_counter).map_err(|_invalid| invalid())?,
            messages,
        }))
    }

    /// Returns cached IMAP envelope and body structure metadata for the given UIDs in one of the
    /// mail account's mailboxes, in ascending UID order.
    ///
    /// UIDs that do not exist in the mailbox or belong to another mail account are omitted.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mailbox_message_metadata(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        mailbox_id: MailboxId,
        uids: &[Uid],
    ) -> Result<Vec<MessageImapMetadata>, ReadMailboxError> {
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        let sorted_uids: Vec<u32> = uids
            .iter()
            .map(|uid| uid.get())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        let mut connection = self.open(instance_id).await?;
        let mut transaction = sqlx::Connection::begin(&mut *connection).await?;
        let mut metadata = Vec::with_capacity(sorted_uids.len());
        for chunk in sorted_uids.chunks(UID_QUERY_BATCH_SIZE) {
            let placeholders = placeholders(chunk.len());
            let mut query = sqlx::query_as::<_, (i64, Option<Vec<u8>>, Option<Vec<u8>>)>(
                sqlx::AssertSqlSafe(format!(
                    "SELECT mm.uid, m.imap_envelope, m.imap_body_structure
                     FROM mailbox_messages mm
                     JOIN mailboxes b ON b.id = mm.mailbox_id
                     JOIN messages m ON m.id = mm.message_id
                     WHERE b.mail_account_id = ?
                       AND m.mail_account_id = ?
                       AND mm.mailbox_id = ?
                       AND mm.uid IN ({placeholders})
                     ORDER BY mm.uid"
                )),
            )
            .bind(Text(mail_account_id))
            .bind(Text(mail_account_id))
            .bind(Text(mailbox_id));
            for &uid in chunk {
                query = query.bind(i64::from(uid));
            }
            let rows = query.fetch_all(&mut *transaction).await?;
            for (uid, envelope, body_structure) in rows {
                metadata.push(MessageImapMetadata {
                    uid: Uid::from(decode_nonzero(uid)?),
                    metadata: CachedImapMetadata {
                        envelope,
                        body_structure,
                    },
                });
            }
        }
        transaction.commit().await?;
        Ok(metadata)
    }

    /// Returns the message object stored under this UID in one of the mail account's mailboxes.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mailbox_message(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        mailbox_id: MailboxId,
        uid: Uid,
    ) -> Result<Option<MessageObjectKey>, ReadMailboxError> {
        let mut connection = self.open(instance_id).await?;
        let key = sqlx::query_scalar::<_, String>(
            "SELECT m.message_object
             FROM mailbox_messages mm
             JOIN mailboxes b ON b.id = mm.mailbox_id
             JOIN messages m ON m.id = mm.message_id
             WHERE b.mail_account_id = ? AND mm.mailbox_id = ? AND mm.uid = ?",
        )
        .bind(Text(mail_account_id))
        .bind(Text(mailbox_id))
        .bind(i64::from(uid.get()))
        .fetch_optional(&mut *connection)
        .await?;
        key.map(|key| key.parse().map_err(|_key_error| invalid().into()))
            .transpose()
    }
}

fn placeholders(count: usize) -> String {
    vec!["?"; count].join(", ")
}

fn invalid() -> sqlx::Error {
    sqlx::Error::Protocol("invalid value in the instance database".into())
}

/// Takes the UIDVALIDITY of a Mailbox about to be created, above every one the Mail Account used.
///
/// Returns `None`, leaving the caller to report a conflict, if another write took one since
/// `last_uid_validity` was read.
pub(crate) async fn next_uid_validity(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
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
    .bind(Text(mail_account_id))
    .bind(*last_uid_validity)
    .execute(&mut **transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Ok(None);
    }
    *last_uid_validity = next;
    Ok(Some(next))
}

pub(crate) fn decode_nonzero(value: i64) -> Result<NonZeroU32, sqlx::Error> {
    u32::try_from(value)
        .ok()
        .and_then(NonZeroU32::new)
        .ok_or_else(invalid)
}
