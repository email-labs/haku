//! Haku's identifiers: one type for each thing Haku mints an ID for, written as a
//! [TypeID](https://github.com/jetify-com/typeid/tree/main/spec) whose prefix names the type,
//! such as `msg_01jfx3k9q8e7b2m4n6p8r0t2v4` (ADR 0020).
//!
//! The IDs below are the one registry of prefixes. `cargo run -p haku-id --bin generate` writes
//! the TypeScript `@haku/id` types from it, and a test fails while that file is out of date.
//!
//! Prefixes are short, so log lines stay short, and each stands for one glossary term or
//! Better Auth table. A released prefix is part of the API: changing one is a breaking change.
//! `acct` stands for **Mail Account**, although the glossary avoids "account" on its own: it is
//! a prefix people read, not a term they write. Better Auth's `account` table uses `cred`
//! instead so it is not confused with `acct`.
//!
//! An ID sorts by the millisecond it was minted in; IDs from one millisecond have no order.
//! Without the default `generate` feature the crate only parses and prints IDs, so the portable
//! crates can depend on it without a clock or random source.

#![deny(clippy::disallowed_methods, clippy::disallowed_types)]

use std::{fmt, str::FromStr};

use uuid::Uuid;

pub mod typeid;

/// The text is not an ID of the expected type.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
#[error("{}", self.describe())]
pub struct ParseIdError {
    expected: Option<&'static str>,
    reason: typeid::Malformed,
}

impl ParseIdError {
    const fn new(expected: Option<&'static str>, reason: typeid::Malformed) -> Self {
        Self { expected, reason }
    }

    /// Whether the text is a well-formed TypeID of another type, such as a `thr_` ID read as a
    /// message ID.
    #[must_use]
    pub fn is_wrong_type(&self) -> bool {
        self.reason == typeid::Malformed::WrongPrefix
    }

    fn describe(&self) -> String {
        let what = match self.reason {
            typeid::Malformed::Prefix => {
                "its type prefix is not 1 to 63 lowercase letters and underscores that start and end with a letter"
            }
            typeid::Malformed::MissingPrefix => "it has no type prefix",
            typeid::Malformed::EmptyPrefix => "it has a separator but no type prefix",
            typeid::Malformed::Suffix => "its suffix is not 26 base32 characters of 128 bits",
            typeid::Malformed::WrongPrefix => "its prefix names another type of ID",
        };
        match self.expected {
            Some(expected) => format!("invalid {expected}: {what}"),
            None => format!("invalid TypeID: {what}"),
        }
    }
}

/// One entry of the registry: an ID type, its prefix and what it identifies.
#[derive(Clone, Copy, Debug)]
pub struct IdType {
    /// The Rust and TypeScript type name, such as `MessageId`.
    pub name: &'static str,
    /// The TypeID prefix, such as `msg`.
    pub prefix: &'static str,
    /// What the ID identifies, as the type's documentation says it.
    pub doc: &'static str,
}

macro_rules! define_ids {
    ($($(#[doc = $doc:literal])+ $name:ident = $prefix:literal;)+) => {
        $(
            $(#[doc = $doc])+
            #[derive(Clone, Copy, Eq, Hash, Ord, PartialEq, PartialOrd)]
            pub struct $name(Uuid);

            impl $name {
                /// The TypeID prefix of this type of ID.
                pub const PREFIX: &'static str = $prefix;

                /// The ID minted at `unix_millis` milliseconds after the Unix epoch with `random`
                /// as its random bits: a version 7 UUID (RFC 9562), which sorts by its millisecond.
                ///
                /// The time field holds 48 bits, enough until the year 10889. Higher bits of
                /// `unix_millis` are dropped.
                #[must_use]
                pub const fn from_parts(unix_millis: u64, random: [u8; 10]) -> Self {
                    Self(typeid::uuid_v7(unix_millis, random))
                }

                /// The ID with these 128 bits, for tests that name their IDs by number.
                #[cfg(feature = "test-util")]
                #[must_use]
                pub const fn from_u128(bits: u128) -> Self {
                    Self(Uuid::from_u128(bits))
                }

                /// A new ID, minted now from the system clock and random source.
                #[cfg(feature = "generate")]
                #[must_use]
                pub fn generate() -> Self {
                    Self(Uuid::now_v7())
                }
            }

            impl fmt::Display for $name {
                fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                    typeid::write(formatter, Self::PREFIX, self.0)
                }
            }

            impl fmt::Debug for $name {
                fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                    write!(formatter, "{}({self})", stringify!($name))
                }
            }

            impl FromStr for $name {
                type Err = ParseIdError;

                fn from_str(text: &str) -> Result<Self, Self::Err> {
                    typeid::decode_with_prefix(text, Self::PREFIX)
                        .map(Self)
                        .map_err(|reason| ParseIdError::new(Some(stringify!($name)), reason))
                }
            }

            impl serde::Serialize for $name {
                fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                    serializer.collect_str(self)
                }
            }

            impl<'de> serde::Deserialize<'de> for $name {
                fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                    let text = String::deserialize(deserializer)?;
                    text.parse().map_err(serde::de::Error::custom)
                }
            }
        )+

        /// Every ID type, in declaration order.
        pub const REGISTRY: &[IdType] = &[
            $(IdType { name: stringify!($name), prefix: $prefix, doc: concat!($($doc, "\n"),+) },)+
        ];
    };
}

define_ids! {
    /// Identifies an **Organization**, the owner of **Instances**.
    OrganizationId = "org";
    /// Identifies a **User**, a person who signs in on behalf of an **Organization**.
    UserId = "user";
    /// Identifies an **Instance**, an independent email environment.
    InstanceId = "inst";
    /// Identifies a **Domain** of an **Instance**, pending or admitted.
    DomainId = "dom";
    /// Identifies a **Mail Account** within its **Instance**.
    MailAccountId = "acct";
    /// Identifies a **Mailbox** of a **Mail Account**.
    MailboxId = "mbx";
    /// Identifies a **Message** in one **Mail Account**, kept across its **Mailboxes**.
    MessageId = "msg";
    /// Identifies a **Thread**: the 128 bits of the first **Message** stored in it.
    ThreadId = "thr";
    /// Identifies a **Submission**, from SMTP `DATA` or JMAP `EmailSubmission/set`.
    SubmissionId = "sub";
    /// Identifies a Job in the queue; a **Submission**'s Job shares the **Submission**'s 128 bits.
    JobId = "job";
    /// Identifies one delivery attempt of a Job.
    AttemptId = "att";
    /// Identifies a **Test Send**.
    TestSendId = "test";
    /// Identifies one running **Worker** process.
    WorkerId = "wkr";
    /// Identifies one call from **Edge** to **Compute**, so it can be followed across both.
    RequestId = "req";
    /// Identifies a **User**'s sign-in session.
    SessionId = "sess";
    /// Identifies a **User**'s linked sign-in credential (Better Auth's `account` table).
    CredentialId = "cred";
    /// Identifies an **Organization** membership.
    MembershipId = "mem";
    /// Identifies an **Organization** invitation.
    InvitationId = "inv";
    /// Identifies an API Key.
    ApiKeyId = "key";
    /// Identifies a Better Auth verification record.
    VerificationId = "ver";
}

impl ThreadId {
    /// The ID of the thread that `message` starts: the message's ID under the thread prefix.
    #[must_use]
    pub const fn for_first_message(message: MessageId) -> Self {
        Self(message.0)
    }
}

impl JobId {
    /// The ID of the job that delivers `submission`. Sharing the submission's ID lets the
    /// Outbox publish it again without creating a second job.
    #[must_use]
    pub const fn for_submission(submission: SubmissionId) -> Self {
        Self(submission.0)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn every_prefix_is_a_valid_typeid_prefix_of_at_least_two_letters() {
        for id in REGISTRY {
            assert!(
                typeid::is_valid_prefix(id.prefix) && id.prefix.len() >= 2,
                "{}",
                id.name
            );
            assert!(
                !id.prefix.contains('_'),
                "{} prefix contains the separator",
                id.name
            );
        }
    }

    #[test]
    fn prefixes_and_names_are_unique() {
        let prefixes: HashSet<_> = REGISTRY.iter().map(|id| id.prefix).collect();
        let names: HashSet<_> = REGISTRY.iter().map(|id| id.name).collect();
        assert_eq!(prefixes.len(), REGISTRY.len());
        assert_eq!(names.len(), REGISTRY.len());
    }
}
