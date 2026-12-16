//! Registry handlers for outbound delivery Jobs.

pub mod activation;
pub mod authority;
mod claims;

pub mod progress;
pub mod reputation;
pub mod retry;
pub mod submission;
pub mod test_send;

#[cfg(test)]
mod test_registry;
