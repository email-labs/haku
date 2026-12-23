//! Calls that carry a Message or other content of any size, which have no total limit.
//!
//! Every limit covers one wait for Compute and runs only while Edge waits for it. Time a client
//! takes to send or to read therefore never counts.

use std::{convert::Infallible, io, iter, panic, pin::pin, time::Duration};

use axum::body::Bytes;
use futures_util::{Stream, StreamExt as _, stream};
use haku_id::RequestId;
use reqwest::{Body, RequestBuilder, Response, StatusCode, header::HeaderMap};
use serde::de::DeserializeOwned;
use tokio::{
    sync::{mpsc, oneshot},
    task::{JoinError, JoinHandle},
    time::{Instant, timeout, timeout_at},
};

use super::{
    Compute,
    call::{CallFailure, FailureEvents},
};

/// Longest wait for Compute to accept the next part of a body, from RFC 5321 §4.5.3.2.5's DATA
/// block timeout.
const BODY_PART_TIMEOUT: Duration = Duration::from_mins(3);

/// Longest wait for Compute to start answering once the whole body is sent, from RFC 5321
/// §4.5.3.2.6's timeout for the reply after the final DATA marker.
pub(super) const ANSWER_START_TIMEOUT: Duration = Duration::from_mins(10);

/// Longest wait for the next part of Compute's answer, the same as for a part of the body.
pub(super) const ANSWER_PART_TIMEOUT: Duration = Duration::from_mins(3);

/// Parts waiting for the HTTP client. One is enough, because a sender waits until its part is taken
/// and the HTTP client has a buffer of its own.
const BODY_QUEUE_LENGTH: usize = 1;

/// Size of the parts a body Edge already holds is sent in. Compute has a limit for each part, so
/// they are small enough for a slow connection that keeps moving to stay well within it.
const HELD_BODY_PART_SIZE: usize = 64 * 1024;

/// A request being sent to Compute. Reaching a limit or dropping it closes the connection.
pub(super) struct StreamCall {
    path: &'static str,
    request_id: RequestId,
    response: JoinHandle<Result<Response, CallFailure>>,
    /// When only Compute's answer was left to wait for, which is where the limit for it starts.
    awaiting_answer_since: Instant,
}

/// A request whose body is sent in parts.
///
/// Only [`StreamUpload::finish`] and [`StreamUpload::relay`] end the body. Compute sees a dropped
/// upload as a broken connection, never as a complete Message.
pub(super) struct StreamUpload {
    pub(super) call: StreamCall,
    body: StreamBody,
}

/// The sending side of a request's body.
struct StreamBody {
    request_id: RequestId,
    parts: mpsc::Sender<OfferedPart>,
}

/// Compute's answer with any status, of which only the headers have arrived.
pub(super) struct StreamAnswer {
    response: Response,
    /// The body Compute answered before its end. Dropping it would break the connection the rest
    /// of the answer arrives on.
    _unfinished_body: Option<mpsc::Sender<OfferedPart>>,
}

enum Part {
    Bytes(Bytes),
    End,
}

/// A part the HTTP client can take until the sender stops waiting for it.
struct OfferedPart {
    part: Part,
    taken: oneshot::Sender<Instant>,
}

impl Compute {
    /// Starts a request that already has its whole body, if any.
    pub(super) fn start_stream(&self, path: &'static str, request: RequestBuilder) -> StreamCall {
        let (request, request_id) = self.identify(request);
        let response =
            tokio::spawn(async move { request.send().await.map_err(CallFailure::incomplete) });
        StreamCall {
            path,
            request_id,
            response,
            awaiting_answer_since: Instant::now(),
        }
    }

    /// Starts a request whose body follows in parts.
    pub(super) fn start_upload(&self, path: &'static str, request: RequestBuilder) -> StreamUpload {
        let (parts, receiver) = mpsc::channel(BODY_QUEUE_LENGTH);
        let body = Body::wrap_stream(stream::unfold(Some(receiver), next_part));
        let call = self.start_stream(path, request.body(body));
        let body = StreamBody {
            request_id: call.request_id,
            parts,
        };
        StreamUpload { call, body }
    }
}

/// Gives the HTTP client the next part, which it asks for once it has room for one.
///
/// Ends the body with an error unless [`Part::End`] is taken, so that a partial upload fails.
async fn next_part(
    receiver: Option<mpsc::Receiver<OfferedPart>>,
) -> Option<(io::Result<Bytes>, Option<mpsc::Receiver<OfferedPart>>)> {
    let mut receiver = receiver?;
    if let Some(offered) = receiver.recv().await {
        if offered.taken.send(Instant::now()).is_ok() {
            return match offered.part {
                Part::Bytes(bytes) => Some((Ok(bytes), Some(receiver))),
                Part::End => None,
            };
        }
        // The sender gave this part up, so a later one must not follow the gap it leaves. The
        // error waits for the sender to go, because Compute may be sending an early answer.
        while receiver.recv().await.is_some() {}
    }
    Some((Err(io::Error::other("upload interrupted")), None))
}

/// Splits a body Edge already holds into parts for [`StreamUpload::relay`].
pub(super) fn held_body(mut body: Bytes) -> impl Stream<Item = Result<Bytes, Infallible>> {
    stream::iter(iter::from_fn(move || {
        let length = body.len().min(HELD_BODY_PART_SIZE);
        (length > 0).then(|| Ok(body.split_to(length)))
    }))
}

fn started(
    response: Result<Result<Response, CallFailure>, JoinError>,
    unfinished_body: Option<mpsc::Sender<OfferedPart>>,
) -> Result<StreamAnswer, CallFailure> {
    let response = response.unwrap_or_else(|ended| match ended.try_into_panic() {
        Ok(bug) => panic::resume_unwind(bug),
        Err(_cancelled) => Err(CallFailure::Cancelled),
    })?;
    Ok(StreamAnswer {
        response,
        _unfinished_body: unfinished_body,
    })
}

impl StreamCall {
    /// Waits for Compute to start answering. The body must already be sent.
    pub(super) async fn answer(&mut self) -> Result<StreamAnswer, CallFailure> {
        timeout_at(self.answer_deadline(), &mut self.response)
            .await
            .map_err(|_elapsed| {
                self.response.abort();
                CallFailure::AnswerTimedOut
            })
            .and_then(|response| started(response, None))
    }

    /// Waits for Compute to start answering while the rest of the body is `sent`.
    ///
    /// Compute may answer before the end of the body, for example to refuse it. That ends the
    /// upload without waiting for the rest.
    async fn answer_to(
        &mut self,
        body: &StreamBody,
        sent: impl Future<Output = Result<Instant, CallFailure>>,
    ) -> Result<StreamAnswer, CallFailure> {
        let sent = tokio::select! {
            biased;
            response = &mut self.response => {
                self.awaiting_answer_since = Instant::now();
                return started(response, Some(body.parts.clone()));
            }
            sent = sent => sent,
        };
        self.awaiting_answer_since = sent.inspect_err(|_unsent| self.response.abort())?;
        self.answer().await
    }

    /// When Compute must have started to answer, once it has the whole body.
    pub(super) fn answer_deadline(&self) -> Instant {
        self.awaiting_answer_since + ANSWER_START_TIMEOUT
    }

    pub(super) fn request_id(&self) -> RequestId {
        self.request_id
    }

    /// Logs why the call failed. The other methods return a failure without logging it.
    pub(super) fn log_failure(&self, failure: &CallFailure, events: FailureEvents) {
        failure.log(events, self.path, self.request_id);
    }
}

impl Drop for StreamCall {
    fn drop(&mut self) {
        self.response.abort();
    }
}

impl StreamBody {
    /// Sends the whole body as the client provides it and ends it only if the client sent all of
    /// it. Returns when it ended.
    async fn send_all<E>(
        &self,
        body: impl Stream<Item = Result<Bytes, E>>,
    ) -> Result<Instant, CallFailure> {
        let mut body = pin!(body);
        while let Some(part) = body.next().await {
            let part = part.map_err(|_client_error| CallFailure::BodyInterrupted)?;
            self.send(part).await?;
        }
        self.end().await
    }

    async fn send(&self, part: Bytes) -> Result<(), CallFailure> {
        if self.offer(Part::Bytes(part)).await?.is_none() {
            tracing::debug!(
                event = "upload.already_ended",
                request_id = %self.request_id,
                "upload to Compute already ended"
            );
        }
        Ok(())
    }

    /// Ends the body and returns when it ended.
    async fn end(&self) -> Result<Instant, CallFailure> {
        // The HTTP client drops a body with a `Content-Length` once it has taken that many bytes,
        // without asking for its end.
        let ended = self.offer(Part::End).await?;
        Ok(ended.unwrap_or_else(Instant::now))
    }

    /// Waits until the HTTP client takes a part and returns when it did; `None` if it no longer
    /// reads the body.
    ///
    /// A part that reaches the limit is never sent afterwards.
    async fn offer(&self, part: Part) -> Result<Option<Instant>, CallFailure> {
        let (taken, mut was_taken) = oneshot::channel();
        let offered = async {
            self.parts.send(OfferedPart { part, taken }).await.ok()?;
            (&mut was_taken).await.ok()
        };
        if let Ok(taken_at) = timeout(BODY_PART_TIMEOUT, offered).await {
            return Ok(taken_at);
        }
        was_taken.close();
        // The HTTP client may have taken it just before.
        was_taken
            .try_recv()
            .map(Some)
            .map_err(|_not_taken| CallFailure::BodyStalled)
    }
}

impl StreamUpload {
    /// Sends the next part of the body, waiting while Compute is behind.
    ///
    /// `Ok` does not mean Compute accepted the part: a request that already ended is reported by
    /// [`Self::finish`].
    pub(super) async fn send(&self, part: Vec<u8>) -> Result<(), CallFailure> {
        self.body
            .send(part.into())
            .await
            .inspect_err(|_stalled| self.call.response.abort())
    }

    /// Ends the body and waits for Compute to start answering.
    pub(super) async fn finish(&mut self) -> Result<StreamAnswer, CallFailure> {
        self.call.answer_to(&self.body, self.body.end()).await
    }

    /// Sends the whole body as the client provides it and waits for Compute to start answering.
    ///
    /// Compute has one limit for each part, so split a body Edge already holds with [`held_body`].
    pub(super) async fn relay<E>(
        &mut self,
        body: impl Stream<Item = Result<Bytes, E>>,
    ) -> Result<StreamAnswer, CallFailure> {
        self.call
            .answer_to(&self.body, self.body.send_all(body))
            .await
    }
}

impl StreamAnswer {
    pub(super) fn status(&self) -> StatusCode {
        self.response.status()
    }

    pub(super) fn headers(&self) -> &HeaderMap {
        self.response.headers()
    }

    /// Accepts only a successful status, so a redirect is a failure too.
    pub(super) fn successful(self) -> Result<Self, CallFailure> {
        if self.status().is_success() {
            Ok(self)
        } else {
            Err(CallFailure::Refused(self.status()))
        }
    }

    /// Reads the next part of the answer; `None` once it is complete.
    pub(super) async fn next_part(&mut self) -> Result<Option<Bytes>, CallFailure> {
        timeout(ANSWER_PART_TIMEOUT, self.next_event_part())
            .await
            .map_err(|_elapsed| CallFailure::AnswerTimedOut)?
    }

    /// Reads the next part of an open event stream, which has no limit because it is silent for as
    /// long as nothing changes.
    pub(super) async fn next_event_part(&mut self) -> Result<Option<Bytes>, CallFailure> {
        self.response.chunk().await.map_err(CallFailure::incomplete)
    }

    /// Reads the rest of the answer, which fails unless it arrives whole.
    pub(super) async fn bytes(mut self) -> Result<Vec<u8>, CallFailure> {
        let mut answer = Vec::new();
        while let Some(part) = self.next_part().await? {
            answer.extend_from_slice(&part);
        }
        Ok(answer)
    }

    /// Reads the rest of the answer as JSON.
    pub(super) async fn json<R: DeserializeOwned>(self) -> Result<R, CallFailure> {
        serde_json::from_slice(&self.bytes().await?).map_err(CallFailure::InvalidAnswer)
    }

    /// Reads the rest of the answer as JSON, with one limit for all of it instead of each part.
    pub(super) async fn json_before<R: DeserializeOwned>(
        self,
        deadline: Instant,
    ) -> Result<R, CallFailure> {
        let answer = timeout_at(deadline, self.response.bytes())
            .await
            .map_err(|_elapsed| CallFailure::AnswerTimedOut)?
            .map_err(CallFailure::incomplete)?;
        serde_json::from_slice(&answer).map_err(CallFailure::InvalidAnswer)
    }
}
