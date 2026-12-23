//! The hierarchy of one Mail Account's Mailboxes, which IMAP names by path.
//!
//! JMAP stores a nested Mailbox as its leaf name and its parent. IMAP `CREATE`
//! and `RENAME` still store the whole path as the name, with no parent. This
//! module reads both forms into one tree, so no other module works out a path
//! or looks a Mailbox up by its stored name.
//!
//! Subscriptions depend on paths, so once provisioning has subscribed INBOX, only this module writes
//! them. IMAP subscribes to a path, which may have no Mailbox, and JMAP to a Mailbox. A Mailbox's
//! own flag and the subscription to its path always agree.

use std::collections::{BTreeMap, HashMap, HashSet};

use haku_core::imap::SubscribedMailbox;
use haku_id::MailAccountId;
use sqlx::{Connection, SqliteConnection, types::Text};

use crate::{
    DataType,
    mail_account_write::{ChangeKind, MailAccountChange},
};

/// Hierarchy delimiter in Haku's Mailbox paths (RFC 3501 section 6.3.8).
const DELIMITER: char = '/';

/// The path of the Mailbox that receives mail (RFC 3501 section 5.1).
pub(crate) const INBOX: &str = "INBOX";

/// Maximum length in octets of one name in a path, matching JMAP `maxSizeMailboxName`.
const MAX_NAME_BYTES: usize = 255;

/// Normalizes an IMAP mailbox path (`INBOX` prefix uppercase, single trailing `/` removed)
/// and checks structural validity.
///
/// The 255-octet limit is on each name in the path, not on the whole path.
#[must_use]
pub fn normalize_mailbox_name(raw: &str) -> Option<String> {
    let trimmed = raw.strip_suffix(DELIMITER).unwrap_or(raw);
    let valid = trimmed.split(DELIMITER).all(|name| {
        !name.is_empty()
            && name.len() <= MAX_NAME_BYTES
            && !name.bytes().any(|byte| byte < 0x20 || byte == 0x7f)
    });
    if !valid {
        return None;
    }
    let first = trimmed.split(DELIMITER).next()?;
    Some(if first.eq_ignore_ascii_case(INBOX) {
        format!("{INBOX}{}", &trimmed[first.len()..])
    } else {
        trimmed.to_owned()
    })
}

/// Returns the rest of `path`, with its leading delimiter, if it is below `ancestor`.
fn below<'a>(path: &'a str, ancestor: &str) -> Option<&'a str> {
    path.strip_prefix(ancestor)
        .filter(|rest| rest.starts_with(DELIMITER))
}

/// Whether `path` is below `ancestor` in the hierarchy.
pub(crate) fn is_below(path: &str, ancestor: &str) -> bool {
    below(path, ancestor).is_some()
}

/// One Mailbox and its place in the tree.
#[derive(Clone, Debug)]
pub(crate) struct TreeMailbox {
    pub(crate) id: String,
    pub(crate) path: String,
    pub(crate) parent_id: Option<String>,
    pub(crate) uid_validity: i64,
    pub(crate) uid_next: i64,
    pub(crate) is_subscribed: bool,
}

/// A Mailbox whose stored name is its whole path, and the path a rename gives it.
#[derive(Debug)]
pub(crate) struct PathRename<'a> {
    pub(crate) mailbox: &'a TreeMailbox,
    pub(crate) to: String,
}

/// Every Mailbox of one Mail Account, as one read saw them.
#[derive(Debug)]
pub(crate) struct MailboxTree {
    /// INBOX first, then by path.
    mailboxes: Vec<TreeMailbox>,
}

impl MailboxTree {
    /// Reads the tree. A write reads it after its Change Counter, which then guards it.
    pub(crate) async fn read(
        connection: &mut SqliteConnection,
        mail_account_id: &MailAccountId,
    ) -> Result<Self, sqlx::Error> {
        let rows = sqlx::query_as::<_, (String, String, Option<String>, i64, i64, bool)>(
            "SELECT id, name, parent_id, uid_validity, uid_next, is_subscribed != 0
             FROM mailboxes WHERE mail_account_id = ?",
        )
        .bind(Text(mail_account_id))
        .fetch_all(connection)
        .await?;
        let stored = rows.len();
        // Until its path is known, each Mailbox holds its stored name as the path.
        let mut children: HashMap<Option<String>, Vec<TreeMailbox>> = HashMap::new();
        for (id, path, parent_id, uid_validity, uid_next, is_subscribed) in rows {
            children
                .entry(parent_id.clone())
                .or_default()
                .push(TreeMailbox {
                    id,
                    path,
                    parent_id,
                    uid_validity,
                    uid_next,
                    is_subscribed,
                });
        }
        let mut mailboxes = Vec::with_capacity(stored);
        let mut unvisited = children.remove(&None).unwrap_or_default();
        while let Some(mailbox) = unvisited.pop() {
            for mut child in children
                .remove(&Some(mailbox.id.clone()))
                .unwrap_or_default()
            {
                child.path = format!("{}{DELIMITER}{}", mailbox.path, child.path);
                unvisited.push(child);
            }
            mailboxes.push(mailbox);
        }
        if mailboxes.len() != stored {
            return Err(sqlx::Error::Protocol(
                "a Mailbox in the instance database is its own ancestor".into(),
            ));
        }
        // JMAP can still store a Mailbox at a path IMAP already made. The older one keeps the path.
        mailboxes.sort_by(|a, b| {
            (a.path != INBOX, &a.path, a.uid_validity).cmp(&(
                b.path != INBOX,
                &b.path,
                b.uid_validity,
            ))
        });
        Ok(Self { mailboxes })
    }

    /// Returns every path, INBOX first and then in order.
    pub(crate) fn into_paths(self) -> Vec<String> {
        self.mailboxes
            .into_iter()
            .map(|mailbox| mailbox.path)
            .collect()
    }

    /// Returns the Mailbox at this full path.
    pub(crate) fn at_path(&self, path: &str) -> Option<&TreeMailbox> {
        self.mailboxes.iter().find(|mailbox| mailbox.path == path)
    }

    /// Returns the Mailbox with this ID.
    pub(crate) fn with_id(&self, id: &str) -> Option<&TreeMailbox> {
        self.mailboxes.iter().find(|mailbox| mailbox.id == id)
    }

    /// Whether any Mailbox sits below `mailbox` in the tree.
    pub(crate) fn has_children(&self, mailbox: &TreeMailbox) -> bool {
        self.mailboxes.iter().any(|candidate| {
            candidate.parent_id.as_deref() == Some(mailbox.id.as_str())
                || is_below(&candidate.path, &mailbox.path)
        })
    }

    /// Returns the ancestors of `path` that have no Mailbox, the topmost first.
    pub(crate) fn missing_ancestors(&self, path: &str) -> Vec<String> {
        path.match_indices(DELIMITER)
            .map(|(end, _)| &path[..end])
            .filter(|ancestor| self.at_path(ancestor).is_none())
            .map(str::to_owned)
            .collect()
    }

    /// Plans the rename of `source`, and of all the Mailboxes below it, to the path `to`.
    ///
    /// The plan starts with `source` and leaves out Mailboxes stored under a parent, which follow
    /// it without a change of their own. Returns `None` if a new path already has a Mailbox.
    pub(crate) fn plan_rename<'a>(
        &'a self,
        source: &'a TreeMailbox,
        to: &str,
    ) -> Option<Vec<PathRename<'a>>> {
        let mut renames = vec![PathRename {
            mailbox: source,
            to: to.to_owned(),
        }];
        for mailbox in &self.mailboxes {
            if let Some(rest) = below(&mailbox.path, &source.path) {
                renames.push(PathRename {
                    mailbox,
                    to: format!("{to}{rest}"),
                });
            }
        }
        if renames
            .iter()
            .any(|rename| self.at_path(&rename.to).is_some())
        {
            return None;
        }
        renames.retain(|rename| rename.mailbox.parent_id.is_none());
        Some(renames)
    }

    /// Brings subscriptions in step after a write created, renamed, moved or destroyed Mailboxes.
    ///
    /// `self` is the tree before the write. Each subscription follows its Mailbox to the new path,
    /// and one whose Mailbox is gone is removed. A Mailbox that arrives at a path subscribed without
    /// a Mailbox becomes subscribed, unless the client said otherwise: `requested` holds what it asked
    /// for, by Mailbox ID.
    pub(crate) async fn settle_subscriptions(
        &self,
        connection: &mut SqliteConnection,
        change: &mut MailAccountChange,
        requested: &HashMap<String, bool>,
    ) -> Result<(), sqlx::Error> {
        let after = Self::read(connection, change.mail_account_id()).await?;
        let new_paths: HashMap<&str, &str> = after
            .mailboxes
            .iter()
            .map(|mailbox| (mailbox.id.as_str(), mailbox.path.as_str()))
            .collect();
        let mut old_paths = HashMap::with_capacity(self.mailboxes.len());
        // Every old path is given up first, so a Mailbox that takes one over does not inherit it.
        for mailbox in &self.mailboxes {
            old_paths.insert(mailbox.id.as_str(), mailbox.path.as_str());
            let stayed = new_paths.get(mailbox.id.as_str()) == Some(&mailbox.path.as_str());
            if mailbox.is_subscribed && !stayed {
                write_subscription(connection, change, &mailbox.path, None, false).await?;
            }
        }
        let subscribed_paths = read_subscribed_paths(connection, change.mail_account_id()).await?;
        for mailbox in &after.mailboxes {
            let requested = requested.get(&mailbox.id).copied();
            let stayed = old_paths.get(mailbox.id.as_str()) == Some(&mailbox.path.as_str());
            if requested.is_none() && stayed {
                continue;
            }
            let path_is_subscribed = subscribed_paths.contains(&mailbox.path);
            let subscribed = requested.unwrap_or(mailbox.is_subscribed || path_is_subscribed);
            if subscribed != mailbox.is_subscribed || subscribed != path_is_subscribed {
                write_subscription(connection, change, &mailbox.path, Some(mailbox), subscribed)
                    .await?;
            }
        }
        Ok(())
    }
}

/// Subscribes or unsubscribes a path, and the Mailbox at it if there is one.
///
/// Logs the Mailbox as updated only if its own flag changes.
pub(crate) async fn write_subscription(
    connection: &mut SqliteConnection,
    change: &mut MailAccountChange,
    path: &str,
    mailbox: Option<&TreeMailbox>,
    subscribed: bool,
) -> Result<(), sqlx::Error> {
    let statement = if subscribed {
        "INSERT INTO subscriptions (mail_account_id, name) VALUES (?, ?) ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM subscriptions WHERE mail_account_id = ? AND name = ?"
    };
    sqlx::query(statement)
        .bind(Text(change.mail_account_id()))
        .bind(path)
        .execute(&mut *connection)
        .await?;
    if let Some(mailbox) = mailbox.filter(|mailbox| mailbox.is_subscribed != subscribed) {
        sqlx::query("UPDATE mailboxes SET is_subscribed = ? WHERE id = ?")
            .bind(subscribed)
            .bind(&mailbox.id)
            .execute(connection)
            .await?;
        change.record(DataType::Mailbox, &mailbox.id, ChangeKind::Updated);
    }
    Ok(())
}

/// Reads every subscribed path, including those without a Mailbox.
pub(crate) async fn read_subscribed_paths(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
) -> Result<HashSet<String>, sqlx::Error> {
    let paths =
        sqlx::query_scalar::<_, String>("SELECT name FROM subscriptions WHERE mail_account_id = ?")
            .bind(Text(mail_account_id))
            .fetch_all(connection)
            .await?;
    Ok(paths.into_iter().collect())
}

/// Lists what `LSUB` shows, INBOX first and then by path. A path without a Mailbox is not selectable.
pub(crate) async fn list_subscriptions(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
) -> Result<Vec<SubscribedMailbox>, sqlx::Error> {
    let mut transaction = connection.begin().await?;
    let tree = MailboxTree::read(&mut transaction, mail_account_id).await?;
    let paths = read_subscribed_paths(&mut transaction, mail_account_id).await?;
    transaction.commit().await?;
    let mailbox_paths: HashSet<String> = tree.into_paths().into_iter().collect();
    let in_order: BTreeMap<(bool, String), bool> = paths
        .into_iter()
        .map(|path| {
            let selectable = mailbox_paths.contains(&path);
            ((path != INBOX, path), selectable)
        })
        .collect();
    Ok(in_order
        .into_iter()
        .map(|((_, name), selectable)| SubscribedMailbox { name, selectable })
        .collect())
}
