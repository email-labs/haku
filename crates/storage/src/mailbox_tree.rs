//! The tree of one Mail Account's Mailboxes, which JMAP shows as names and parents and IMAP as paths.
//!
//! A stored Mailbox has a leaf name, which never contains `/`, and an optional parent. This module
//! alone turns those into paths and back, and decides where a Mailbox may go. A write reads the
//! tree, plans on a copy, and then stores what the plan placed.
//!
//! Subscriptions depend on paths, so once provisioning has subscribed INBOX, only this module writes
//! them. IMAP subscribes to a path, which may have no Mailbox, and JMAP to a Mailbox. A Mailbox's
//! own flag and the subscription to its path always agree.

use std::{
    cmp::Ordering,
    collections::{HashMap, HashSet},
    fmt,
    str::FromStr,
};

use haku_core::imap::SubscribedMailbox;
use haku_id::{MailAccountId, MailboxId};
use sqlx::{Connection, Sqlite, SqliteConnection, Transaction, types::Text};

use crate::{
    DataType,
    mail_account_write::{ChangeKind, MailAccountChange},
    mailboxes::next_uid_validity,
};

/// Hierarchy delimiter in Haku's Mailbox paths (RFC 3501 section 6.3.8).
const DELIMITER: &str = "/";

/// The path of the Mailbox that receives mail (RFC 3501 section 5.1).
const INBOX: &str = "INBOX";

/// Maximum length in octets of one name in a path, matching JMAP `maxSizeMailboxName`.
const MAX_NAME_BYTES: usize = 255;

/// The text is not a Mailbox path: a name in it is empty, too long or has a control character.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
#[error("a name in the Mailbox path is empty, longer than 255 octets or has a control character")]
pub(crate) struct InvalidMailboxPath;

/// The full path of a Mailbox, normalized and checked. It may have no Mailbox.
///
/// Parsing writes an `INBOX` at the top in uppercase and drops one trailing `/`. The 255-octet
/// limit is on each name in the path, not on the whole path.
///
/// Paths order as `LIST` and `LSUB` show them: INBOX first, then the others by path.
#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub(crate) struct MailboxPath(String);

impl MailboxPath {
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }

    /// Splits the path into the names of the ancestors, topmost first, and the leaf name.
    fn split_leaf(&self) -> (Vec<&str>, &str) {
        match self.0.rsplit_once(DELIMITER) {
            Some((ancestors, name)) => (ancestors.split(DELIMITER).collect(), name),
            None => (Vec::new(), &self.0),
        }
    }
}

impl Ord for MailboxPath {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.0 != INBOX, &self.0).cmp(&(other.0 != INBOX, &other.0))
    }
}

impl PartialOrd for MailboxPath {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl From<MailboxPath> for String {
    fn from(path: MailboxPath) -> Self {
        path.0
    }
}

impl fmt::Display for MailboxPath {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl FromStr for MailboxPath {
    type Err = InvalidMailboxPath;

    fn from_str(raw: &str) -> Result<Self, Self::Err> {
        let trimmed = raw.strip_suffix(DELIMITER).unwrap_or(raw);
        let valid = trimmed.split(DELIMITER).all(|name| {
            !name.is_empty()
                && name.len() <= MAX_NAME_BYTES
                && !name.bytes().any(|byte| byte < 0x20 || byte == 0x7f)
        });
        if !valid {
            return Err(InvalidMailboxPath);
        }
        let top_length = trimmed.find(DELIMITER).unwrap_or(trimmed.len());
        let (top, below) = trimmed.split_at(top_length);
        Ok(Self(if top.eq_ignore_ascii_case(INBOX) {
            format!("{INBOX}{below}")
        } else {
            trimmed.to_owned()
        }))
    }
}

/// Normalizes an IMAP mailbox path (`INBOX` prefix uppercase, single trailing `/` removed)
/// and checks structural validity.
///
/// The 255-octet limit is on each name in the path, not on the whole path.
#[must_use]
pub fn normalize_mailbox_name(raw: &str) -> Option<String> {
    raw.parse::<MailboxPath>().ok().map(String::from)
}

/// Why a Mailbox cannot take a place in the tree.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum PlaceRefusal {
    /// INBOX keeps its name and stays at the top level.
    InboxStays,
    /// The parent is not in the tree.
    ParentNotFound,
    /// The parent is the Mailbox itself or below it.
    BelowItself,
    /// The name contains the hierarchy delimiter.
    NameHasDelimiter,
    /// Another Mailbox would be INBOX over IMAP, which reads that name in any letter case.
    ReservedForInbox,
    /// A Mailbox already has this name and parent.
    Taken,
}

/// One Mailbox and its place in the tree.
#[derive(Clone, Debug)]
pub(crate) struct TreeMailbox {
    pub(crate) id: MailboxId,
    pub(crate) name: String,
    pub(crate) parent_id: Option<MailboxId>,
    /// Zero, which is never a valid UIDVALIDITY, in a Mailbox that is planned but not stored.
    pub(crate) uid_validity: i64,
    pub(crate) uid_next: i64,
    pub(crate) is_subscribed: bool,
}

impl TreeMailbox {
    fn is_inbox(&self) -> bool {
        self.parent_id.is_none() && self.name == INBOX
    }
}

/// Every Mailbox of one Mail Account by ID, as one read saw them or as a write plans them.
#[derive(Clone, Debug)]
pub(crate) struct MailboxTree {
    mailboxes: HashMap<MailboxId, TreeMailbox>,
}

impl MailboxTree {
    /// Reads the tree. A write reads it after its Change Counter, which then guards it.
    pub(crate) async fn read(
        connection: &mut SqliteConnection,
        mail_account_id: &MailAccountId,
    ) -> Result<Self, sqlx::Error> {
        let rows = sqlx::query_as::<
            _,
            (
                Text<MailboxId>,
                String,
                Option<Text<MailboxId>>,
                i64,
                i64,
                bool,
            ),
        >(
            "SELECT id, name, parent_id, uid_validity, uid_next, is_subscribed != 0
             FROM mailboxes WHERE mail_account_id = ?",
        )
        .bind(Text(mail_account_id))
        .fetch_all(connection)
        .await?;
        let mailboxes = rows
            .into_iter()
            .map(
                |(Text(id), name, parent_id, uid_validity, uid_next, is_subscribed)| {
                    let mailbox = TreeMailbox {
                        id,
                        name,
                        parent_id: parent_id.map(|Text(id)| id),
                        uid_validity,
                        uid_next,
                        is_subscribed,
                    };
                    (id, mailbox)
                },
            )
            .collect();
        let tree = Self { mailboxes };
        // Every walk up the tree relies on reaching the top.
        if tree
            .mailboxes
            .values()
            .any(|mailbox| tree.with_ancestors(mailbox).count() > tree.mailboxes.len())
        {
            return Err(sqlx::Error::Protocol(
                "a Mailbox in the instance database is its own ancestor".into(),
            ));
        }
        Ok(tree)
    }

    /// Walks from `mailbox` to the top, stopping after more steps than a tree without a loop has.
    fn with_ancestors<'a>(
        &'a self,
        mailbox: &'a TreeMailbox,
    ) -> impl Iterator<Item = &'a TreeMailbox> {
        std::iter::successors(Some(mailbox), |mailbox| self.with_id(mailbox.parent_id?))
            .take(self.mailboxes.len() + 1)
    }

    /// Returns the full path of a Mailbox in this tree.
    ///
    /// The names need no second check: IMAP names come from a checked path, and `Mailbox/set`
    /// holds JMAP names to the same rules.
    pub(crate) fn path(&self, mailbox: &TreeMailbox) -> MailboxPath {
        let mut names: Vec<&str> = self
            .with_ancestors(mailbox)
            .map(|mailbox| mailbox.name.as_str())
            .collect();
        names.reverse();
        MailboxPath(names.join(DELIMITER))
    }

    /// Returns every path, INBOX first and then in order.
    pub(crate) fn paths(&self) -> Vec<MailboxPath> {
        let mut paths: Vec<MailboxPath> = self
            .mailboxes
            .values()
            .map(|mailbox| self.path(mailbox))
            .collect();
        paths.sort();
        paths
    }

    /// Returns the Mailbox at this full path.
    pub(crate) fn at_path(&self, path: &MailboxPath) -> Option<&TreeMailbox> {
        let (ancestors, name) = path.split_leaf();
        let mut parent_id = None;
        for ancestor in ancestors {
            parent_id = Some(self.child(parent_id, ancestor)?.id);
        }
        self.child(parent_id, name)
    }

    /// Returns the Mailbox with this ID.
    pub(crate) fn with_id(&self, id: MailboxId) -> Option<&TreeMailbox> {
        self.mailboxes.get(&id)
    }

    fn child(&self, parent_id: Option<MailboxId>, name: &str) -> Option<&TreeMailbox> {
        self.mailboxes
            .values()
            .find(|mailbox| mailbox.parent_id == parent_id && mailbox.name == name)
    }

    /// Whether this is the ID of INBOX, which is never renamed, moved or deleted.
    pub(crate) fn is_inbox(&self, id: MailboxId) -> bool {
        self.with_id(id).is_some_and(TreeMailbox::is_inbox)
    }

    /// Whether any Mailbox has this one as its parent.
    pub(crate) fn has_children(&self, id: MailboxId) -> bool {
        self.mailboxes
            .values()
            .any(|mailbox| mailbox.parent_id == Some(id))
    }

    /// Plans a Mailbox with this ID, new or already in the tree, under this name and parent.
    ///
    /// The Mailboxes below it follow without a change of their own.
    pub(crate) fn place(
        &mut self,
        id: MailboxId,
        parent_id: Option<MailboxId>,
        name: &str,
    ) -> Result<(), PlaceRefusal> {
        if self.is_inbox(id) {
            return if parent_id.is_none() && name == INBOX {
                Ok(())
            } else {
                Err(PlaceRefusal::InboxStays)
            };
        }
        if let Some(parent_id) = parent_id {
            let parent = self
                .with_id(parent_id)
                .ok_or(PlaceRefusal::ParentNotFound)?;
            if self
                .with_ancestors(parent)
                .any(|ancestor| ancestor.id == id)
            {
                return Err(PlaceRefusal::BelowItself);
            }
        }
        if name.contains(DELIMITER) {
            return Err(PlaceRefusal::NameHasDelimiter);
        }
        if parent_id.is_none() && name.eq_ignore_ascii_case(INBOX) {
            return Err(PlaceRefusal::ReservedForInbox);
        }
        if self
            .child(parent_id, name)
            .is_some_and(|taken| taken.id != id)
        {
            return Err(PlaceRefusal::Taken);
        }
        let mailbox = self.mailboxes.entry(id).or_insert_with(|| TreeMailbox {
            id,
            name: String::new(),
            parent_id: None,
            uid_validity: 0,
            uid_next: 1,
            is_subscribed: false,
        });
        name.clone_into(&mut mailbox.name);
        mailbox.parent_id = parent_id;
        Ok(())
    }

    /// Plans a new Mailbox at this path, after its missing ancestors.
    ///
    /// Returns the IDs of all the new Mailboxes, the topmost first.
    pub(crate) fn create_at(&mut self, path: &MailboxPath) -> Result<Vec<MailboxId>, PlaceRefusal> {
        let (mut created, parent_id, name) = self.create_ancestors(path)?;
        let id = MailboxId::generate();
        self.place(id, parent_id, name)?;
        created.push(id);
        Ok(created)
    }

    /// Plans the move of a Mailbox to this path, after creating the path's missing ancestors.
    ///
    /// Returns the IDs of the new ancestors, the topmost first.
    pub(crate) fn move_to(
        &mut self,
        id: MailboxId,
        path: &MailboxPath,
    ) -> Result<Vec<MailboxId>, PlaceRefusal> {
        // Unlike JMAP, IMAP refuses to rename a Mailbox to the path it already has.
        if self.at_path(path).is_some_and(|taken| taken.id == id) {
            return Err(PlaceRefusal::Taken);
        }
        let (created, parent_id, name) = self.create_ancestors(path)?;
        self.place(id, parent_id, name)?;
        Ok(created)
    }

    /// Plans the missing ancestors of `path`, returning them, the parent's ID and the leaf name.
    fn create_ancestors<'a>(
        &mut self,
        path: &'a MailboxPath,
    ) -> Result<(Vec<MailboxId>, Option<MailboxId>, &'a str), PlaceRefusal> {
        let (ancestors, name) = path.split_leaf();
        let mut created = Vec::new();
        let mut parent_id = None;
        for ancestor in ancestors {
            let existing = self.child(parent_id, ancestor).map(|mailbox| mailbox.id);
            parent_id = Some(if let Some(existing) = existing {
                existing
            } else {
                let id = MailboxId::generate();
                self.place(id, parent_id, ancestor)?;
                created.push(id);
                id
            });
        }
        Ok((created, parent_id, name))
    }

    /// Plans the removal of a Mailbox that has no children.
    pub(crate) fn remove(&mut self, id: MailboxId) {
        self.mailboxes.remove(&id);
    }

    /// Brings subscriptions in step after a write created, renamed, moved or destroyed Mailboxes.
    ///
    /// `self` is the tree before the write, and `after` the one it stored. Each subscription follows
    /// its Mailbox to the new path, and one whose Mailbox is gone is removed. A Mailbox that arrives
    /// at a path subscribed without a Mailbox becomes subscribed, unless the client said otherwise:
    /// `requested` holds what it asked for. Returns the Mailboxes in `after` that are now subscribed.
    pub(crate) async fn settle_subscriptions(
        &self,
        connection: &mut SqliteConnection,
        change: &mut MailAccountChange,
        after: &Self,
        requested: &HashMap<MailboxId, bool>,
    ) -> Result<HashSet<MailboxId>, sqlx::Error> {
        // Every old path is given up first, so a Mailbox that takes one over does not inherit it.
        let mut old_paths = HashMap::with_capacity(self.mailboxes.len());
        for mailbox in self.mailboxes.values() {
            let path = self.path(mailbox);
            let stayed = after
                .with_id(mailbox.id)
                .is_some_and(|mailbox| after.path(mailbox) == path);
            if mailbox.is_subscribed && !stayed {
                write_subscription(connection, change, &path, None, false).await?;
            }
            old_paths.insert(mailbox.id, path);
        }
        let subscribed_paths = read_subscribed_paths(connection, change.mail_account_id()).await?;
        let mut subscribed_ids = HashSet::new();
        for mailbox in after.mailboxes.values() {
            let path = after.path(mailbox);
            let requested = requested.get(&mailbox.id).copied();
            if requested.is_none() && old_paths.get(&mailbox.id) == Some(&path) {
                if mailbox.is_subscribed {
                    subscribed_ids.insert(mailbox.id);
                }
                continue;
            }
            let path_is_subscribed = subscribed_paths.contains(&path);
            let subscribed = requested.unwrap_or(mailbox.is_subscribed || path_is_subscribed);
            if subscribed != mailbox.is_subscribed || subscribed != path_is_subscribed {
                write_subscription(connection, change, &path, Some(mailbox), subscribed).await?;
            }
            if subscribed {
                subscribed_ids.insert(mailbox.id);
            }
        }
        Ok(subscribed_ids)
    }
}

/// A Mailbox to store at a place the tree accepted. It starts unsubscribed.
#[derive(Debug)]
pub(crate) struct NewMailbox<'a> {
    pub(crate) id: MailboxId,
    pub(crate) name: &'a str,
    pub(crate) parent_id: Option<MailboxId>,
    pub(crate) role: Option<&'a str>,
    pub(crate) sort_order: i64,
}

/// Stores a new Mailbox, whose parent must be stored already.
///
/// The caller settles subscriptions once its write is complete. Returns `false` if another write
/// took a UIDVALIDITY since `last_uid_validity` was read, which the caller reports as a conflict.
pub(crate) async fn insert_mailbox(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &mut MailAccountChange,
    last_uid_validity: &mut i64,
    mailbox: &NewMailbox<'_>,
) -> Result<bool, sqlx::Error> {
    let Some(uid_validity) =
        next_uid_validity(transaction, change.mail_account_id(), last_uid_validity).await?
    else {
        return Ok(false);
    };
    sqlx::query(
        "INSERT INTO mailboxes
             (id, mail_account_id, name, parent_id, role, sort_order, is_subscribed, uid_validity)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
    )
    .bind(Text(mailbox.id))
    .bind(Text(change.mail_account_id()))
    .bind(mailbox.name)
    .bind(mailbox.parent_id.map(Text))
    .bind(mailbox.role)
    .bind(mailbox.sort_order)
    .bind(uid_validity)
    .execute(&mut **transaction)
    .await?;
    change.record(DataType::Mailbox, mailbox.id, ChangeKind::Created);
    Ok(true)
}

/// Stores the name and parent of a Mailbox already in the database, and logs it as updated.
///
/// Both change in one statement, since either alone can be taken when the two together are free.
pub(crate) async fn store_place(
    transaction: &mut Transaction<'_, Sqlite>,
    change: &mut MailAccountChange,
    mailbox: &TreeMailbox,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE mailboxes SET name = ?, parent_id = ? WHERE id = ? AND mail_account_id = ?",
    )
    .bind(&mailbox.name)
    .bind(mailbox.parent_id.map(Text))
    .bind(Text(mailbox.id))
    .bind(Text(change.mail_account_id()))
    .execute(&mut **transaction)
    .await?;
    change.record(DataType::Mailbox, mailbox.id, ChangeKind::Updated);
    Ok(())
}

/// Subscribes or unsubscribes a path, and the Mailbox at it if there is one.
///
/// Logs the Mailbox as updated only if its own flag changes.
pub(crate) async fn write_subscription(
    connection: &mut SqliteConnection,
    change: &mut MailAccountChange,
    path: &MailboxPath,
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
        .bind(Text(path))
        .execute(&mut *connection)
        .await?;
    if let Some(mailbox) = mailbox.filter(|mailbox| mailbox.is_subscribed != subscribed) {
        sqlx::query("UPDATE mailboxes SET is_subscribed = ? WHERE id = ?")
            .bind(subscribed)
            .bind(Text(mailbox.id))
            .execute(connection)
            .await?;
        change.record(DataType::Mailbox, mailbox.id, ChangeKind::Updated);
    }
    Ok(())
}

/// Reads every subscribed path, including those without a Mailbox.
pub(crate) async fn read_subscribed_paths(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
) -> Result<HashSet<MailboxPath>, sqlx::Error> {
    let paths = sqlx::query_scalar::<_, Text<MailboxPath>>(
        "SELECT name FROM subscriptions WHERE mail_account_id = ?",
    )
    .bind(Text(mail_account_id))
    .fetch_all(connection)
    .await?;
    Ok(paths.into_iter().map(|Text(path)| path).collect())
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
    let mailbox_paths: HashSet<MailboxPath> = tree.paths().into_iter().collect();
    let mut in_order: Vec<MailboxPath> = paths.into_iter().collect();
    in_order.sort();
    Ok(in_order
        .into_iter()
        .map(|path| SubscribedMailbox {
            selectable: mailbox_paths.contains(&path),
            name: path.into(),
        })
        .collect())
}
