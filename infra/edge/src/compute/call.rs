//! The one way Edge sends a call whose answer is a small JSON document.

use std::{fmt, time::Duration};

use haku_contract::REQUEST_ID_HEADER;
use haku_id::RequestId;
use reqwest::{RequestBuilder, Response, StatusCode, header::AUTHORIZATION};
use serde::de::DeserializeOwned;

use super::{Compute, new_request_id};

/// Total time for a call Compute answers from its databases, a judgement rather than a
/// measurement. If a healthy call needs longer, raise the limit for that call.
pub(super) const SHORT_CALL_TIMEOUT: Duration = Duration::from_mins(1);

/// What a call does at Compute, which decides how long Edge waits for it.
#[derive(Clone, Copy, Debug)]
pub(super) enum CallKind {
    /// Compute answers as soon as it can.
    Short {
        /// Total time from sending the request to reading the whole answer.
        limit: Duration,
    },
    /// Compute holds the request until something changes.
    LongWait {
        /// The longest Compute holds the request, from the contract.
        held: Duration,
        /// Time for the rest of the call, as for a short one.
        limit: Duration,
    },
}

impl CallKind {
    fn total_limit(self) -> Duration {
        match self {
            Self::Short { limit } => limit,
            Self::LongWait { held, limit } => held + limit,
        }
    }
}

/// The Event names a failed call is logged under.
#[derive(Clone, Copy, Debug)]
pub(super) struct FailureEvents {
    /// Compute did not give a complete, successful answer.
    pub(super) failed: &'static str,
    /// Compute's answer does not match the contract.
    pub(super) invalid_answer: &'static str,
}

/// Why Compute's answer cannot be used.
///
/// Its text is safe to log: it holds no URL, and nothing Compute sent.
#[derive(Debug)]
pub(super) enum CallFailure {
    Incomplete(reqwest::Error),
    Refused(StatusCode),
    InvalidAnswer(serde_json::Error),
}

impl CallFailure {
    fn incomplete(error: reqwest::Error) -> Self {
        Self::Incomplete(error.without_url())
    }

    fn log(&self, events: FailureEvents, path: &str, request_id: RequestId) {
        let (event, timed_out) = match self {
            Self::Incomplete(error) => (events.failed, error.is_timeout()),
            Self::Refused(_) => (events.failed, false),
            Self::InvalidAnswer(_) => (events.invalid_answer, false),
        };
        tracing::warn!(event, %request_id, path, timed_out, error = %self, "Compute call failed");
    }
}

impl fmt::Display for CallFailure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Incomplete(error) => error.fmt(formatter),
            Self::Refused(status) => write!(formatter, "Compute answered with status {status}"),
            // Serde's own message can quote the answer, which may hold mail data.
            Self::InvalidAnswer(error) => write!(
                formatter,
                "Compute's answer is not valid at line {} column {}",
                error.line(),
                error.column()
            ),
        }
    }
}

impl Compute {
    /// Sends a request with Edge's secret and a new Request ID, and reads the whole answer
    /// within the limit of its kind.
    ///
    /// `Err` means Compute could not answer, which is already logged. The request may still have
    /// taken effect, so a change is never sent again.
    pub(super) async fn exchange<R: DeserializeOwned>(
        &self,
        kind: CallKind,
        path: &str,
        events: FailureEvents,
        request: RequestBuilder,
    ) -> Result<R, ()> {
        let request_id = new_request_id();
        let request = request
            .header(AUTHORIZATION, self.authorization())
            .header(REQUEST_ID_HEADER, request_id.to_string())
            .timeout(kind.total_limit());
        read_answer(request)
            .await
            .map_err(|failure| failure.log(events, path, request_id))
    }
}

async fn read_answer<R: DeserializeOwned>(request: RequestBuilder) -> Result<R, CallFailure> {
    let answer = send(request)
        .await?
        .bytes()
        .await
        .map_err(CallFailure::incomplete)?;
    serde_json::from_slice(&answer).map_err(CallFailure::InvalidAnswer)
}

/// Sends a request and accepts only a successful status, so a redirect is a failure too.
pub(super) async fn send(request: RequestBuilder) -> Result<Response, CallFailure> {
    let response = request.send().await.map_err(CallFailure::incomplete)?;
    if response.status().is_success() {
        Ok(response)
    } else {
        Err(CallFailure::Refused(response.status()))
    }
}

#[cfg(test)]
mod tests;
