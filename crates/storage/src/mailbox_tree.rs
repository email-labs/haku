//! The hierarchy of one Mail Account's Mailboxes, which IMAP names by path.
//!
//! JMAP stores a nested Mailbox as its leaf name and its parent. IMAP `CREATE`
//! and `RENAME` still store the whole path as the name, with no parent. This
//! module reads both forms into one tree, so no other module works out a path
//! or looks a Mailbox up by its stored name.

use std::collections::HashMap;

use haku_id::MailAccountId;
use sqlx::{SqliteConnection, types::Text};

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
}
