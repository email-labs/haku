//! Domain model and mail engine.

#![deny(clippy::disallowed_methods, clippy::disallowed_types)]

pub mod delivery;
pub mod email_address;
pub mod imap;
pub mod message;
pub mod storage_quota;
pub mod thread;

/// Shared validation and outcomes for accepting outbound mail.
pub mod submission;
