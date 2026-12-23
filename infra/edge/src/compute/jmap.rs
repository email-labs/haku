//! Passes a JMAP client's requests to Compute and streams the answers back.

use std::io;

use axum::body::Bytes;
use futures_util::{Stream, stream};
use haku_contract::{JMAP_ORIGIN_HEADER, MAIL_AUTHORIZATION_HEADER};
use reqwest::{
    Method, StatusCode,
    header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue},
};

use super::{
    Compute,
    call::{CallFailure, FailureEvents},
    request::ComputeRequest,
    stream::{StreamAnswer, StreamCall, StreamUpload, held_body},
};

const JMAP_EVENTS: FailureEvents = FailureEvents {
    failed: "jmap.compute_request_failed",
    invalid_answer: "jmap.compute_request_failed",
};

/// Client headers passed on under the name Compute expects them.
///
/// `Authorization` itself carries Edge's secret.
const PASSED_HEADERS: [(HeaderName, &str); 4] = [
    (AUTHORIZATION, MAIL_AUTHORIZATION_HEADER),
    (CONTENT_TYPE, "content-type"),
    (CONTENT_LENGTH, "content-length"),
    (HeaderName::from_static("last-event-id"), "last-event-id"),
];

/// Where a client's JMAP request goes at Compute, and what is passed on with it.
///
/// It is not `Debug`, because it holds the client's credentials.
pub(crate) struct JmapRequest<'a> {
    /// Compute's path for this kind of request, which is safe to log.
    pub(crate) path: &'static str,
    /// The rest of the client's path, which may name an account, a blob and a file.
    pub(crate) rest: &'a str,
    pub(crate) query: Option<&'a str>,
    pub(crate) client_headers: &'a HeaderMap,
    /// Edge's public origin, for an answer that has to name it.
    pub(crate) origin: Option<&'a HeaderValue>,
}

/// Why a JMAP request has no answer from Compute.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum JmapFailure {
    /// The client's path leads out of the JMAP route it was sent to, so nothing was sent.
    OutsideRoute,
    /// Compute could not answer, or the client did not send its whole body.
    NoAnswer,
}

/// Compute's answer to a JMAP request, of which only the headers have arrived.
pub(crate) struct JmapAnswer {
    call: StreamCall,
    answer: StreamAnswer,
    is_open_event_stream: bool,
}

impl Compute {
    /// Passes on a request without a body.
    pub(crate) async fn jmap_get(
        &self,
        request: &JmapRequest<'_>,
    ) -> Result<JmapAnswer, JmapFailure> {
        let get = self.jmap_request(Method::GET, request)?;
        answered(StreamCall::start(request.path, get)).await
    }

    /// Passes on a request with its whole body.
    pub(crate) async fn jmap_post(
        &self,
        request: &JmapRequest<'_>,
        body: Bytes,
    ) -> Result<JmapAnswer, JmapFailure> {
        self.jmap_upload(request, held_body(body)).await
    }

    /// Opens an event stream, which then has no limit.
    pub(crate) async fn jmap_events(
        &self,
        request: &JmapRequest<'_>,
    ) -> Result<JmapAnswer, JmapFailure> {
        let mut answer = self.jmap_get(request).await?;
        answer.is_open_event_stream = answer.status().is_success();
        Ok(answer)
    }

    /// Passes on a body as the client sends it.
    pub(crate) async fn jmap_upload<E>(
        &self,
        request: &JmapRequest<'_>,
        body: impl Stream<Item = Result<Bytes, E>>,
    ) -> Result<JmapAnswer, JmapFailure> {
        let post = self.jmap_request(Method::POST, request)?;
        let mut upload = StreamUpload::start(request.path, post);
        let answer = upload.relay(body).await;
        JmapAnswer::new(upload.call, answer)
    }

    fn jmap_request(
        &self,
        method: Method,
        request: &JmapRequest<'_>,
    ) -> Result<ComputeRequest, JmapFailure> {
        let mut passed = self
            .client
            .request_within(method, request.path, request.rest, request.query)
            .ok_or(JmapFailure::OutsideRoute)?;
        for (name, passed_name) in PASSED_HEADERS {
            if let Some(value) = request.client_headers.get(name) {
                passed = passed.header(passed_name, value);
            }
        }
        if let Some(origin) = request.origin {
            passed = passed.header(JMAP_ORIGIN_HEADER, origin);
        }
        Ok(passed)
    }
}

async fn answered(mut call: StreamCall) -> Result<JmapAnswer, JmapFailure> {
    let answer = call.answer().await;
    JmapAnswer::new(call, answer)
}

impl JmapAnswer {
    fn new(
        call: StreamCall,
        answer: Result<StreamAnswer, CallFailure>,
    ) -> Result<Self, JmapFailure> {
        match answer {
            Ok(answer) => Ok(Self {
                call,
                answer,
                is_open_event_stream: false,
            }),
            Err(failure) => {
                call.log_failure(&failure, JMAP_EVENTS);
                Err(JmapFailure::NoAnswer)
            }
        }
    }

    pub(crate) fn status(&self) -> StatusCode {
        self.answer.status()
    }

    pub(crate) fn headers(&self) -> &HeaderMap {
        self.answer.headers()
    }

    /// The rest of the answer, which ends with an error if Compute stops sending it.
    ///
    /// The limit runs only while the next part is awaited, so a client that is not reading does not
    /// use it up.
    pub(crate) fn into_body(self) -> impl Stream<Item = io::Result<Bytes>> + Send + 'static {
        stream::try_unfold(self, |mut answer| async move {
            let part = answer.next_part().await.map_err(|failure| {
                answer.call.log_failure(&failure, JMAP_EVENTS);
                io::Error::other(failure.to_string())
            })?;
            Ok(part.map(|part| (part, answer)))
        })
    }

    async fn next_part(&mut self) -> Result<Option<Bytes>, CallFailure> {
        if self.is_open_event_stream {
            self.answer.next_event_part().await
        } else {
            self.answer.next_part().await
        }
    }
}

#[cfg(test)]
mod tests;
