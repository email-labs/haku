//! Mailbox changes, Message flags and search criteria that IMAP commands act on.
//!
//! Edge and Compute exchange these types as JSON and can be upgraded separately, so a change
//! must keep their serialized form compatible.

use serde::{Deserialize, Serialize};

use crate::message::Uid;

/// One entry in a Mail Account's IMAP subscription list.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SubscribedMailbox {
    /// The subscribed Mailbox name.
    pub name: String,
    /// Whether an active Mailbox with this name currently exists.
    pub selectable: bool,
}

/// Outcome of `CREATE`, `DELETE`, `RENAME`, `SUBSCRIBE` or `UNSUBSCRIBE`.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MailboxMutationOutcome {
    /// The operation completed.
    Ok,
    /// A Mailbox with the target name already exists.
    AlreadyExists,
    /// The named Mailbox does not exist.
    NotFound,
    /// The Mailbox name is empty, too long or structurally invalid.
    InvalidName,
    /// `INBOX` cannot be created.
    CannotCreateInbox,
    /// `INBOX` cannot be deleted.
    CannotDeleteInbox,
    /// A Mailbox cannot be renamed to `INBOX`.
    CannotRenameToInbox,
}

/// How `STORE` updates a Message's flags.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FlagUpdateMode {
    /// Replace all flags (except `\Recent`) with the supplied set.
    Replace,
    /// Add the supplied flags to the existing set.
    Add,
    /// Remove the supplied flags from the existing set.
    Remove,
}

/// Resulting flags of one Message after `STORE`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct StoredMessageFlags {
    /// The Message's UID in the Mailbox.
    pub uid: Uid,
    /// Whether `\Deleted` is set in this Mailbox.
    pub deleted: bool,
    /// Persistent keywords on the Message.
    pub keywords: Vec<String>,
}

/// Metadata and header search criteria evaluated over one Mailbox.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MailboxSearch {
    /// Matches every Message in the Mailbox.
    All,
    /// Matches when every child matches (empty matches all).
    And(Vec<MailboxSearch>),
    /// Matches when either child matches.
    Or(Box<MailboxSearch>, Box<MailboxSearch>),
    /// Matches when the child does not match.
    Not(Box<MailboxSearch>),
    /// Matches Messages whose UID lies in any inclusive `(start, end)` range.
    UidRanges(Vec<(u32, u32)>),
    /// Matches Messages with or without `\Deleted` in this Mailbox.
    Deleted(bool),
    /// Matches Messages with or without the given keyword (case-insensitive).
    Keyword {
        /// Keyword name (such as `$seen`, `$flagged` or a custom atom).
        keyword: String,
        /// `true` to require the keyword, `false` to require its absence.
        present: bool,
    },
    /// Matches Messages strictly larger than this octet count.
    Larger(u64),
    /// Matches Messages strictly smaller than this octet count.
    Smaller(u64),
    /// Matches Messages with `received_at < bound`.
    ReceivedBefore(i64),
    /// Matches Messages with `start <= received_at < end`.
    ReceivedOn {
        /// Inclusive UTC midnight start.
        start: i64,
        /// Exclusive UTC midnight end.
        end: i64,
    },
    /// Matches Messages with `received_at >= bound`.
    ReceivedSince(i64),
    /// Matches Messages whose `Date` header calendar date `< date` (`YYYY-MM-DD`).
    SentBefore(String),
    /// Matches Messages whose `Date` header calendar date `= date` (`YYYY-MM-DD`).
    SentOn(String),
    /// Matches Messages whose `Date` header calendar date `>= date` (`YYYY-MM-DD`).
    SentSince(String),
    /// Matches Messages having a header `name` whose decoded value contains `value`.
    Header {
        /// Header field name.
        name: String,
        /// Substring to match case-insensitively; empty matches presence of the header.
        value: String,
    },
}

#[cfg(test)]
mod tests {
    use std::fmt::Debug;

    use serde::{Serialize, de::DeserializeOwned};
    use serde_json::{Value, json};

    use super::{
        FlagUpdateMode, MailboxMutationOutcome, MailboxSearch, StoredMessageFlags,
        SubscribedMailbox,
    };
    use crate::message::Uid;

    /// Edge and Compute can be upgraded separately, so each must read and write the same JSON.
    fn assert_wire<T: Debug + DeserializeOwned + PartialEq + Serialize>(
        value: &T,
        wire: Value,
    ) -> serde_json::Result<()> {
        assert_eq!(serde_json::to_value(value)?, wire);
        assert_eq!(&serde_json::from_value::<T>(wire)?, value);
        Ok(())
    }

    #[test]
    fn mailbox_search_keeps_its_json() -> serde_json::Result<()> {
        for (criteria, wire) in [
            (MailboxSearch::All, json!("all")),
            (
                MailboxSearch::And(vec![MailboxSearch::All, MailboxSearch::Deleted(true)]),
                json!({"and": ["all", {"deleted": true}]}),
            ),
            (
                MailboxSearch::Or(
                    Box::new(MailboxSearch::Larger(10)),
                    Box::new(MailboxSearch::Smaller(5)),
                ),
                json!({"or": [{"larger": 10}, {"smaller": 5}]}),
            ),
            (
                MailboxSearch::Not(Box::new(MailboxSearch::All)),
                json!({"not": "all"}),
            ),
            (
                MailboxSearch::UidRanges(vec![(1, 3), (7, 7)]),
                json!({"uid_ranges": [[1, 3], [7, 7]]}),
            ),
            (
                MailboxSearch::Keyword {
                    keyword: "$seen".to_owned(),
                    present: false,
                },
                json!({"keyword": {"keyword": "$seen", "present": false}}),
            ),
            (
                MailboxSearch::ReceivedBefore(-1),
                json!({"received_before": -1}),
            ),
            (
                MailboxSearch::ReceivedOn {
                    start: 0,
                    end: 86_400,
                },
                json!({"received_on": {"start": 0, "end": 86_400}}),
            ),
            (
                MailboxSearch::ReceivedSince(86_400),
                json!({"received_since": 86_400}),
            ),
            (
                MailboxSearch::SentBefore("2026-12-04".to_owned()),
                json!({"sent_before": "2026-12-04"}),
            ),
            (
                MailboxSearch::SentOn("2026-12-05".to_owned()),
                json!({"sent_on": "2026-12-05"}),
            ),
            (
                MailboxSearch::SentSince("2026-12-06".to_owned()),
                json!({"sent_since": "2026-12-06"}),
            ),
            (
                MailboxSearch::Header {
                    name: "subject".to_owned(),
                    value: "budget".to_owned(),
                },
                json!({"header": {"name": "subject", "value": "budget"}}),
            ),
        ] {
            assert_wire(&criteria, wire)?;
        }
        Ok(())
    }

    #[test]
    fn mailbox_mutation_outcome_keeps_its_json() -> serde_json::Result<()> {
        for (outcome, wire) in [
            (MailboxMutationOutcome::Ok, "ok"),
            (MailboxMutationOutcome::AlreadyExists, "already_exists"),
            (MailboxMutationOutcome::NotFound, "not_found"),
            (MailboxMutationOutcome::InvalidName, "invalid_name"),
            (
                MailboxMutationOutcome::CannotCreateInbox,
                "cannot_create_inbox",
            ),
            (
                MailboxMutationOutcome::CannotDeleteInbox,
                "cannot_delete_inbox",
            ),
            (
                MailboxMutationOutcome::CannotRenameToInbox,
                "cannot_rename_to_inbox",
            ),
        ] {
            assert_wire(&outcome, json!(wire))?;
        }
        Ok(())
    }

    #[test]
    fn flag_update_mode_keeps_its_json() -> serde_json::Result<()> {
        for (mode, wire) in [
            (FlagUpdateMode::Replace, "replace"),
            (FlagUpdateMode::Add, "add"),
            (FlagUpdateMode::Remove, "remove"),
        ] {
            assert_wire(&mode, json!(wire))?;
        }
        Ok(())
    }

    #[test]
    fn stored_message_flags_keep_their_json() -> serde_json::Result<()> {
        assert_wire(
            &StoredMessageFlags {
                uid: Uid::new(7).expect("7 is nonzero"),
                deleted: true,
                keywords: vec!["$seen".to_owned()],
            },
            json!({"uid": 7, "deleted": true, "keywords": ["$seen"]}),
        )
    }

    #[test]
    fn subscribed_mailbox_keeps_its_json() -> serde_json::Result<()> {
        assert_wire(
            &SubscribedMailbox {
                name: "INBOX/Archive".to_owned(),
                selectable: false,
            },
            json!({"name": "INBOX/Archive", "selectable": false}),
        )
    }
}
