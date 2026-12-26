//! Registry handlers for outbound delivery Jobs.

pub mod activation;
pub mod attempt;
pub mod authority;
pub mod claims;
pub mod outbox;
pub mod progress;
pub mod retry;
pub mod submission;
pub mod test_send;
#[cfg(any(test, feature = "test-util"))]
pub mod testing;

#[cfg(test)]
mod test_registry;
