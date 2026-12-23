//! JMAP requests against a Compute that stalls and a client that is slow.

use std::{io, pin::pin, time::Duration};

use anyhow::{Context as _, Result, ensure};
use axum::body::Bytes;
use futures_util::{Stream, StreamExt as _, stream};
use haku_contract::{
    JMAP_API_PATH, JMAP_DOWNLOAD_PATH, JMAP_EVENT_SOURCE_PATH, JMAP_UPLOAD_PATH, REQUEST_ID_HEADER,
};
use reqwest::header::{AUTHORIZATION, CONTENT_LENGTH, HeaderMap, HeaderValue};
use tokio::{sync::mpsc, task::JoinHandle, time::timeout};

use crate::compute::{
    Compute, JmapAnswer, JmapFailure, JmapRequest,
    testing::{MIB, StandIn, TEST_IO_TIMEOUT, ended, ended_at, failure_log, pass, settle},
};

const EVENT_STREAM_OPENED: &str =
    "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n";

type Answer = Result<JmapAnswer, JmapFailure>;

fn request<'a>(
    path: &'static str,
    rest: &'a str,
    client_headers: &'a HeaderMap,
) -> JmapRequest<'a> {
    JmapRequest {
        path,
        rest,
        query: None,
        client_headers,
        origin: None,
    }
}

fn download(compute: Compute) -> JoinHandle<Answer> {
    tokio::spawn(async move {
        compute
            .jmap_get(&request(JMAP_DOWNLOAD_PATH, "/a/b/c", &HeaderMap::new()))
            .await
    })
}

fn open_events(compute: Compute) -> JoinHandle<Answer> {
    tokio::spawn(async move {
        compute
            .jmap_events(&request(JMAP_EVENT_SOURCE_PATH, "", &HeaderMap::new()))
            .await
    })
}

/// Uploads the parts sent on the returned channel. Dropping it ends the client's body.
fn upload(compute: Compute) -> (mpsc::Sender<io::Result<Bytes>>, JoinHandle<Answer>) {
    let (client, parts) = mpsc::channel::<io::Result<Bytes>>(1);
    let body = stream::unfold(parts, async |mut parts| {
        parts.recv().await.map(|part| (part, parts))
    });
    let uploading = tokio::spawn(async move {
        compute
            .jmap_upload(&request(JMAP_UPLOAD_PATH, "/a/", &HeaderMap::new()), body)
            .await
    });
    (client, uploading)
}

/// Sends a JMAP request of `length` bytes, with the `Content-Length` the client gave it.
fn post(compute: Compute, length: usize) -> JoinHandle<Answer> {
    tokio::spawn(async move {
        let headers = HeaderMap::from_iter([(CONTENT_LENGTH, HeaderValue::from(length))]);
        compute
            .jmap_post(
                &request(JMAP_API_PATH, "", &headers),
                Bytes::from(vec![b'x'; length]),
            )
            .await
    })
}

async fn succeeded(call: JoinHandle<Answer>) -> Result<JmapAnswer> {
    ended(call).await?.ok().context("Compute could not answer")
}

/// Reads the next part of an answer that should be there already.
async fn next(
    body: &mut (impl Stream<Item = io::Result<Bytes>> + Unpin),
) -> Result<Option<io::Result<Bytes>>> {
    timeout(TEST_IO_TIMEOUT, body.next())
        .await
        .context("the answer is still waiting for Compute")
}

#[tokio::test]
async fn request_ends_when_compute_never_answers() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(async move {
        compute
            .jmap_post(
                &request(JMAP_API_PATH, "", &HeaderMap::new()),
                Bytes::from_static(b"{}"),
            )
            .await
    });
    let mut received = stand_in.receive().await?;
    let answer = ended_at(Duration::from_mins(10), call).await?;
    assert!(answer.is_err());
    received.closed().await
}

#[tokio::test]
async fn request_ends_when_compute_does_not_read_its_body() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    // More than the socket holds, so part of the body has to wait for Compute.
    let call = post(compute, 32 * MIB);
    let mut received = stand_in.receive_head().await?;
    let answer = ended_at(Duration::from_mins(3), call).await?;
    assert!(answer.is_err());
    received.closed().await
}

#[tokio::test]
async fn request_that_keeps_moving_outlasts_every_limit() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = post(compute, 32 * MIB);
    let mut received = stand_in.receive_head().await?;
    assert_eq!(received.header("content-length"), Some("33554432"));
    for _ in 0..5 {
        settle().await;
        pass(Duration::from_secs(170)).await;
        received.bytes(4 * MIB).await?;
    }
    received.bytes(12 * MIB).await?;
    received.answer("{}").await?;
    assert_eq!(succeeded(call).await?.status(), 200);
    Ok(())
}

#[tokio::test]
async fn download_ends_when_compute_stops_halfway() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = download(compute);
    let mut received = stand_in.receive().await?;
    received.start_answer(8, "half").await?;
    let mut body = Box::pin(succeeded(call).await?.into_body());
    assert_eq!(next(&mut body).await?.context("no answer")??, "half");
    let rest = tokio::spawn(async move { body.next().await });
    let part = ended_at(Duration::from_mins(3), rest).await?;
    assert!(part.is_some_and(|part| part.is_err()));
    received.closed().await
}

#[tokio::test]
async fn client_that_is_not_reading_keeps_its_download() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = download(compute);
    let mut received = stand_in.receive().await?;
    received.start_answer(8, "half").await?;
    let mut body = pin!(succeeded(call).await?.into_body());
    pass(Duration::from_mins(30)).await;
    assert_eq!(next(&mut body).await?.context("no answer")??, "half");
    pass(Duration::from_mins(30)).await;
    received.write("rest").await?;
    assert_eq!(next(&mut body).await?.context("no answer")??, "rest");
    assert!(next(&mut body).await?.is_none());
    Ok(())
}

#[tokio::test]
async fn upload_ends_when_compute_accepts_nothing_for_three_minutes() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (client, uploading) = upload(compute);
    // More than the socket holds, so a part has to wait for Compute.
    let sending = tokio::spawn(async move {
        let part = Bytes::from(vec![b'x'; MIB]);
        while client.send(Ok(part.clone())).await.is_ok() {}
    });
    let mut received = stand_in.receive().await?;
    let answer = ended_at(Duration::from_mins(3), uploading).await?;
    assert!(answer.is_err());
    ended(sending).await?;
    received.closed().await
}

#[tokio::test]
async fn upload_ends_when_compute_stops_reading_its_last_part() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (client, uploading) = upload(compute);
    // More than the socket holds, so most of the only part waits for Compute.
    client.send(Ok(Bytes::from(vec![b'x'; 32 * MIB]))).await?;
    drop(client);
    let mut received = stand_in.receive().await?;
    let answer = ended_at(Duration::from_mins(3), uploading).await?;
    assert!(answer.is_err());
    received.closed().await
}

#[tokio::test]
async fn upload_lasts_as_long_as_a_slow_client_needs() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (client, uploading) = upload(compute);
    let mut received = stand_in.receive().await?;
    for part in ["one", "two"] {
        pass(Duration::from_mins(30)).await;
        client.send(Ok(Bytes::from_static(part.as_bytes()))).await?;
        assert_eq!(received.part().await?.as_deref(), Some(part.as_bytes()));
    }
    pass(Duration::from_mins(30)).await;
    drop(client);
    assert_eq!(received.part().await?, None);
    received.answer("{}").await?;
    assert_eq!(succeeded(uploading).await?.status(), 200);
    Ok(())
}

#[tokio::test]
async fn upload_refused_before_its_end_is_answered_at_once() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (client, uploading) = upload(compute);
    client.send(Ok(Bytes::from_static(b"half"))).await?;
    let mut received = stand_in.receive().await?;
    received.part().await?;
    received
        .write("HTTP/1.1 413 Payload Too Large\r\ncontent-length: 8\r\n\r\ntoo ")
        .await?;
    let answer = succeeded(uploading).await?;
    assert_eq!(answer.status(), 413);
    let mut body = pin!(answer.into_body());
    assert_eq!(next(&mut body).await?.context("no answer")??, "too ");
    received.write("long").await?;
    assert_eq!(next(&mut body).await?.context("no answer")??, "long");
    Ok(())
}

#[tokio::test]
async fn upload_refused_while_a_part_waits_still_gets_the_whole_answer() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (client, uploading) = upload(compute);
    // More than the socket holds, so a part is waiting when the answer arrives.
    let sending = tokio::spawn(async move {
        let part = Bytes::from(vec![b'x'; 4 * MIB]);
        while client.send(Ok(part.clone())).await.is_ok() {}
    });
    let mut received = stand_in.receive().await?;
    settle().await;
    received
        .write("HTTP/1.1 413 Payload Too Large\r\ncontent-length: 8\r\n\r\ntoo ")
        .await?;
    let mut body = pin!(succeeded(uploading).await?.into_body());
    ended(sending).await?;
    assert_eq!(next(&mut body).await?.context("no answer")??, "too ");
    // Reading what was sent gives the HTTP client room to ask for the part that waited.
    while let Ok(Ok(Some(_part))) = timeout(Duration::from_millis(500), received.part()).await {}
    received.write("long").await?;
    assert_eq!(next(&mut body).await?.context("no answer")??, "long");
    Ok(())
}

#[tokio::test]
async fn upload_the_client_breaks_off_never_looks_complete_to_compute() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (client, uploading) = upload(compute);
    client.send(Ok(Bytes::from_static(b"half"))).await?;
    let mut received = stand_in.receive().await?;
    received.part().await?;
    client
        .send(Err(io::ErrorKind::ConnectionReset.into()))
        .await?;
    assert!(ended(uploading).await?.is_err());
    assert!(received.body().await.is_err());
    Ok(())
}

#[tokio::test]
async fn event_stream_silent_past_every_limit_still_delivers_an_event() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = open_events(compute);
    let mut received = stand_in.receive().await?;
    received.write(EVENT_STREAM_OPENED).await?;
    let mut body = Box::pin(succeeded(call).await?.into_body());
    let event = tokio::spawn(async move { body.next().await });
    settle().await;
    pass(Duration::from_hours(2)).await;
    ensure!(!event.is_finished(), "a silent event stream was cut off");
    received.write("9\r\ndata: 1\n\n\r\n").await?;
    let event = ended(event).await?.context("the event stream ended")??;
    assert_eq!(event, "data: 1\n\n");
    Ok(())
}

#[tokio::test]
async fn event_stream_ends_when_compute_never_opens_it() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = open_events(compute);
    let mut received = stand_in.receive().await?;
    pass(Duration::from_secs(610)).await;
    assert!(ended(call).await?.is_err());
    received.closed().await
}

#[tokio::test]
async fn refused_event_stream_is_limited_like_any_answer() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = open_events(compute);
    let mut received = stand_in.receive().await?;
    received
        .write("HTTP/1.1 401 Unauthorized\r\ncontent-length: 8\r\n\r\n")
        .await?;
    let mut body = Box::pin(succeeded(call).await?.into_body());
    let part = tokio::spawn(async move { body.next().await });
    settle().await;
    pass(Duration::from_secs(190)).await;
    assert!(ended(part).await?.is_some_and(|part| part.is_err()));
    received.closed().await
}

#[tokio::test]
async fn stalled_download_is_logged_once_without_private_data() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let mut request_id = None;
    let call = async move {
        let headers = HeaderMap::from_iter([(
            AUTHORIZATION,
            HeaderValue::from_static("Basic private-credentials"),
        )]);
        let mut request = request(JMAP_DOWNLOAD_PATH, "/a/b/private-name.pdf", &headers);
        request.query = Some("type=private-type");
        let answer = compute.jmap_get(&request).await?;
        let mut body = pin!(answer.into_body());
        while let Some(Ok(_part)) = body.next().await {}
        Ok::<_, JmapFailure>(())
    };
    let (_, lines, log) = failure_log(call, async || {
        let mut received = stand_in.receive().await?;
        request_id = received.header(REQUEST_ID_HEADER).map(str::to_owned);
        received.start_answer(8, "half").await?;
        settle().await;
        pass(Duration::from_secs(190)).await;
        Ok(())
    })
    .await?;
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "jmap.compute_request_failed");
    assert_eq!(lines[0]["timed_out"], true);
    assert_eq!(
        lines[0]["request_id"],
        request_id.context("Edge sent no Request ID")?
    );
    for private in ["private", "fixture-secret"] {
        assert!(!log.contains(private), "{log}");
    }
    Ok(())
}
