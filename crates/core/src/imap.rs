//! Mailbox changes, Message flags and search criteria that IMAP commands act on.
//!
//! Edge and Compute exchange these types as JSON and can be upgraded separately, so a change
//! must keep their serialized form compatible.

use haku_id::MailboxId;
use serde::{Deserialize, Serialize};

use crate::{
    message::{ImapMetadata, Uid, UidValidity},
    storage_quota::{StorageQuotaScope, storage_quota_wire},
};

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
    /// The Mailbox has child Mailboxes and cannot be deleted.
    HasChildren,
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

/// A mailbox and its messages at one moment.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MailboxContents {
    /// The stable Mailbox ID used to read its Messages.
    pub id: MailboxId,
    /// The IMAP UIDVALIDITY.
    pub uid_validity: UidValidity,
    /// The UID the next message will get.
    pub uid_next: Uid,
    /// The persisted change counter of the mail account at this snapshot.
    pub change_counter: u64,
    /// The messages in ascending UID order.
    pub messages: Vec<MailboxMessage>,
}

/// One message of a mailbox.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MailboxMessage {
    /// The message's UID in the mailbox.
    pub uid: Uid,
    /// Size of the stored message in octets.
    pub size: u64,
    /// When the message was received, in seconds since the Unix epoch.
    pub received_at: i64,
    /// Whether `\Deleted` is set in this mailbox.
    pub deleted: bool,
    /// Persistent keywords on the message.
    pub keywords: Vec<String>,
}

/// Cached IMAP `ENVELOPE` and `BODYSTRUCTURE` metadata for one message, loaded on demand for
/// `FETCH`.
#[derive(Clone, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct CachedImapMetadata {
    /// Encoded IMAP envelope, if available.
    pub envelope: Option<Vec<u8>>,
    /// Encoded IMAP body structure, if available.
    pub body_structure: Option<Vec<u8>>,
}

impl std::fmt::Debug for CachedImapMetadata {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("CachedImapMetadata")
            .field("envelope", &self.envelope.as_ref().map(|_| "[redacted]"))
            .field(
                "body_structure",
                &self.body_structure.as_ref().map(|_| "[redacted]"),
            )
            .finish()
    }
}

impl CachedImapMetadata {
    /// Returns the cached `ENVELOPE` bytes when present and non-empty.
    #[must_use]
    pub fn envelope_bytes(&self) -> Option<&[u8]> {
        self.envelope.as_deref().filter(|bytes| !bytes.is_empty())
    }

    /// Returns the cached `BODYSTRUCTURE` bytes when present and non-empty.
    #[must_use]
    pub fn body_structure_bytes(&self) -> Option<&[u8]> {
        self.body_structure
            .as_deref()
            .filter(|bytes| !bytes.is_empty())
    }
}

/// Cached IMAP envelope and body structure metadata for one message in a mailbox.
#[derive(Clone, Deserialize, Eq, PartialEq, Serialize)]
pub struct MessageImapMetadata {
    /// The message's UID in the mailbox.
    pub uid: Uid,
    /// Cached IMAP envelope and body structure fields.
    #[serde(flatten)]
    pub metadata: CachedImapMetadata,
}

impl std::fmt::Debug for MessageImapMetadata {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("MessageImapMetadata")
            .field("uid", &self.uid)
            .field("metadata", &self.metadata)
            .finish()
    }
}

impl MailboxMessage {
    /// Whether the message has the `\Seen` flag (`$seen` keyword).
    #[must_use]
    pub fn has_seen(&self) -> bool {
        self.keywords
            .iter()
            .any(|keyword| keyword.eq_ignore_ascii_case("$seen"))
    }
}

/// Outcome of `STORE`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct StoreFlagsOutcome {
    /// Whether the mailbox exists for the mail account.
    pub found: bool,
    /// The mail account's change counter after the operation.
    pub change_counter: u64,
    /// Resulting flags for each matching UID, in ascending UID order.
    pub messages: Vec<StoredMessageFlags>,
}

/// Outcome of `COPY` or `MOVE`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferOutcome {
    /// Messages were transferred (or the resolved set was empty).
    Completed {
        /// Destination mailbox's UIDVALIDITY.
        destination_uid_validity: UidValidity,
        /// Source UIDs transferred, in ascending UID order.
        source_uids: Vec<Uid>,
        /// Assigned destination UIDs, paired 1-to-1 with `source_uids`.
        destination_uids: Vec<Uid>,
        /// The mail account's change counter after the operation.
        change_counter: u64,
    },
    /// The source mailbox does not exist.
    SourceNotFound,
    /// The destination mailbox does not exist.
    DestinationNotFound,
    /// A storage quota was reached. Its scope is the legacy wire outcome string.
    #[serde(untagged)]
    OverStorageQuota(#[serde(with = "storage_quota_wire")] StorageQuotaScope),
}

/// Outcome of `EXPUNGE`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ExpungeOutcome {
    /// Whether the mailbox exists.
    pub found: bool,
    /// The mail account's change counter after the operation.
    pub change_counter: u64,
    /// Expunged UIDs in ascending UID order.
    pub expunged_uids: Vec<Uid>,
}

/// Outcome of `APPEND`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AppendOutcome {
    /// The message was appended.
    Appended {
        /// Destination mailbox's UIDVALIDITY.
        uid_validity: UidValidity,
        /// Assigned UID in the destination mailbox.
        uid: Uid,
        /// The mail account's change counter after the append.
        change_counter: u64,
        /// Stored message size in octets.
        size: u64,
        /// Stored internal date in seconds since the Unix epoch.
        received_at: i64,
        /// Whether `\Deleted` is set.
        deleted: bool,
        /// Stored persistent keywords.
        keywords: Vec<String>,
        /// Encoded IMAP envelope and body structure.
        imap_metadata: ImapMetadata,
    },
    /// The destination mailbox does not exist.
    MailboxNotFound,
    /// The message exceeds the server's size limit.
    MessageTooLarge,
    /// A storage quota was reached. Its scope is the legacy wire outcome string.
    #[serde(untagged)]
    OverStorageQuota(#[serde(with = "storage_quota_wire")] StorageQuotaScope),
}

#[cfg(test)]
mod tests {
    use std::fmt::Debug;

    use serde::{Serialize, de::DeserializeOwned};
    use serde_json::{Value, json};

    use super::{
        AppendOutcome, CachedImapMetadata, ExpungeOutcome, FlagUpdateMode, MailboxContents,
        MailboxMutationOutcome, MailboxSearch, MessageImapMetadata, StoreFlagsOutcome,
        StoredMessageFlags, SubscribedMailbox, TransferOutcome,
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

    fn assert_wire_bytes<T: DeserializeOwned + Serialize>(wire: &str) -> serde_json::Result<()> {
        let value: T = serde_json::from_str(wire)?;
        assert_eq!(serde_json::to_string(&value)?, wire);
        Ok(())
    }

    #[test]
    fn mailbox_contents_keeps_its_json_and_rejects_zero_uid_fields() -> serde_json::Result<()> {
        let wire = r#"{"id":"mbx_01jcap8t00efzr8r4w2zj6m7qk","uid_validity":7,"uid_next":3,"change_counter":42,"messages":[{"uid":2,"size":100,"received_at":-1,"deleted":false,"keywords":["$seen"]}]}"#;
        assert_wire_bytes::<MailboxContents>(wire)?;
        let expected: MailboxContents = serde_json::from_str(wire)?;
        let legacy_wire = r#"{"id":"mbx_01jcap8t00efzr8r4w2zj6m7qk","uid_validity":7,"uid_next":3,"change_counter":42,"messages":[{"uid":2,"size":100,"received_at":-1,"deleted":false,"keywords":["$seen"],"envelope":null,"body_structure":[1,2]}]}"#;
        assert_eq!(
            serde_json::from_str::<MailboxContents>(legacy_wire)?,
            expected
        );
        for field in [r#""uid_validity":7"#, r#""uid_next":3"#] {
            let (name, _value) = field.split_once(':').expect("JSON field has a colon");
            assert!(
                serde_json::from_str::<MailboxContents>(&wire.replace(field, &format!("{name}:0")))
                    .is_err()
            );
        }
        Ok(())
    }

    #[test]
    fn message_imap_metadata_keeps_its_json_and_redacts_debug() -> serde_json::Result<()> {
        let wire = r#"{"uid":2,"envelope":[1,2],"body_structure":null}"#;
        assert_wire_bytes::<MessageImapMetadata>(wire)?;
        let metadata = MessageImapMetadata {
            uid: Uid::new(2).expect("2 is nonzero"),
            metadata: CachedImapMetadata {
                envelope: Some(b"ENVELOPE (\"secret@example.test\")".to_vec()),
                body_structure: Some(b"BODYSTRUCTURE (\"TEXT\" \"PLAIN\")".to_vec()),
            },
        };
        let debug = format!("{metadata:?}");
        assert!(!debug.contains("secret@example.test"), "{debug}");
        assert!(!debug.contains("BODYSTRUCTURE"), "{debug}");
        assert!(debug.contains("[redacted]"), "{debug}");
        Ok(())
    }

    #[test]
    fn append_outcome_keeps_its_json_and_rejects_zero_uid_validity() -> serde_json::Result<()> {
        let appended = r#"{"appended":{"uid_validity":7,"uid":2,"change_counter":42,"size":100,"received_at":-1,"deleted":true,"keywords":["$seen"],"imap_metadata":{"envelope":[1],"body_structure":[2]}}}"#;
        assert_wire_bytes::<AppendOutcome>(appended)?;
        assert!(
            serde_json::from_str::<AppendOutcome>(
                &appended.replace(r#""uid_validity":7"#, r#""uid_validity":0"#)
            )
            .is_err()
        );

        for wire in [
            r#""mailbox_not_found""#,
            r#""message_too_large""#,
            r#""mail_account_over_storage_quota""#,
            r#""instance_over_storage_quota""#,
        ] {
            assert_wire_bytes::<AppendOutcome>(wire)?;
        }
        Ok(())
    }

    #[test]
    fn transfer_outcome_keeps_its_json_and_rejects_zero_uid_validity() -> serde_json::Result<()> {
        let completed = r#"{"completed":{"destination_uid_validity":9,"source_uids":[1,2],"destination_uids":[4,5],"change_counter":42}}"#;
        assert_wire_bytes::<TransferOutcome>(completed)?;
        assert!(
            serde_json::from_str::<TransferOutcome>(&completed.replace(
                r#""destination_uid_validity":9"#,
                r#""destination_uid_validity":0"#
            ))
            .is_err()
        );

        for wire in [
            r#""source_not_found""#,
            r#""destination_not_found""#,
            r#""mail_account_over_storage_quota""#,
            r#""instance_over_storage_quota""#,
        ] {
            assert_wire_bytes::<TransferOutcome>(wire)?;
        }
        Ok(())
    }

    #[test]
    fn store_flags_outcome_keeps_its_json() -> serde_json::Result<()> {
        assert_wire_bytes::<StoreFlagsOutcome>(
            r#"{"found":true,"change_counter":42,"messages":[{"uid":2,"deleted":true,"keywords":["$seen"]}]}"#,
        )?;
        assert_wire_bytes::<StoreFlagsOutcome>(
            r#"{"found":false,"change_counter":42,"messages":[]}"#,
        )
    }

    #[test]
    fn expunge_outcome_keeps_its_json() -> serde_json::Result<()> {
        assert_wire_bytes::<ExpungeOutcome>(
            r#"{"found":true,"change_counter":42,"expunged_uids":[2,4]}"#,
        )?;
        assert_wire_bytes::<ExpungeOutcome>(
            r#"{"found":false,"change_counter":42,"expunged_uids":[]}"#,
        )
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
            (MailboxMutationOutcome::HasChildren, "has_children"),
        ] {
            assert_wire(&outcome, json!(wire))?;
        }
        assert!(serde_json::from_str::<MailboxMutationOutcome>(r#""unknown_outcome""#).is_err());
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
