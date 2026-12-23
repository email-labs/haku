//! Message reads and `APPEND` against a Compute that stalls or is slow.

use std::time::Duration;

use anyhow::{Context as _, Result};
use haku_contract::REQUEST_ID_HEADER;
use haku_core::{imap::AppendOutcome, message::Uid, storage_quota::StorageQuotaScope};
use haku_id::MailboxId;
use haku_protocol::imap::AppendRequest;

use crate::compute::{
    Compute,
    testing::{ACCESS, MIB, Received, StandIn, ended, ended_at, failure_log, pass, settle},
};

async fn append(compute: Compute, message: Vec<u8>) -> Option<AppendOutcome> {
    let request = AppendRequest {
        mailbox_name: "Private drafts".to_owned(),
        received_at: None,
        deleted: false,
        keywords: Vec::new(),
        message,
    };
    compute.append_message(&ACCESS, request).await
}

async fn read(compute: Compute) -> Option<Vec<u8>> {
    let uid = Uid::new(7).expect("the fixture UID is not zero");
    compute
        .read_message(&ACCESS, MailboxId::from_u128(3), uid)
        .await
}

/// Reads at least `length` bytes of a streamed body, and no more parts than that takes.
async fn read_body(request: &mut Received, length: usize) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    while body.len() < length {
        body.extend(request.part().await?.context("the body ended early")?);
    }
    Ok(body)
}

#[tokio::test]
async fn append_ends_when_compute_accepts_nothing_for_three_minutes() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    // More than the socket holds, so a part has to wait for Compute.
    let call = tokio::spawn(append(compute, vec![b'x'; 32 * MIB]));
    let mut request = stand_in.receive().await?;
    assert_eq!(ended_at(Duration::from_mins(3), call).await?, None);
    request.closed().await
}

#[tokio::test]
async fn append_that_keeps_moving_outlasts_every_limit() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let message: Vec<u8> = (0..=250).cycle().take(40 * MIB).collect();
    let call = tokio::spawn(append(compute, message.clone()));
    let mut request = stand_in.receive().await?;
    let mut received = Vec::new();
    for _ in 0..5 {
        settle().await;
        pass(Duration::from_secs(170)).await;
        received.extend(read_body(&mut request, 6 * MIB).await?);
    }
    received.extend(request.body().await?);
    assert!(received == message, "Compute received another Message");
    request.answer(r#""mailbox_not_found""#).await?;
    assert_eq!(ended(call).await?, Some(AppendOutcome::MailboxNotFound));
    Ok(())
}

#[tokio::test]
async fn append_without_a_final_answer_fails_and_is_not_repeated() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(append(compute, b"Subject: Draft\r\n\r\n".to_vec()));
    let mut request = stand_in.receive().await?;
    assert_eq!(request.body().await?, b"Subject: Draft\r\n\r\n");
    assert_eq!(ended_at(Duration::from_mins(10), call).await?, None);
    request.closed().await?;
    assert!(!stand_in.is_called_again().await);
    Ok(())
}

#[tokio::test]
async fn append_reports_why_compute_did_not_save_the_message() -> Result<()> {
    for (answer, outcome) in [
        (r#""mailbox_not_found""#, AppendOutcome::MailboxNotFound),
        (r#""message_too_large""#, AppendOutcome::MessageTooLarge),
        (
            r#""mail_account_over_storage_quota""#,
            AppendOutcome::OverStorageQuota(StorageQuotaScope::MailAccount),
        ),
        (
            r#""instance_over_storage_quota""#,
            AppendOutcome::OverStorageQuota(StorageQuotaScope::Instance),
        ),
    ] {
        let (stand_in, compute) = StandIn::start().await?;
        let call = tokio::spawn(append(compute, b"example".to_vec()));
        let mut request = stand_in.receive().await?;
        request.body().await?;
        request.answer(answer).await?;
        assert_eq!(ended(call).await?, Some(outcome));
    }
    Ok(())
}

#[tokio::test]
async fn read_ends_when_compute_stops_halfway_through_a_message() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(read(compute));
    let mut request = stand_in.receive().await?;
    request.start_answer(8, "half").await?;
    assert_eq!(ended_at(Duration::from_mins(3), call).await?, None);
    request.closed().await
}

#[tokio::test]
async fn read_ends_when_compute_sends_nothing_for_three_minutes() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(read(compute));
    let mut request = stand_in.receive().await?;
    assert_eq!(ended_at(Duration::from_mins(3), call).await?, None);
    request.closed().await
}

#[tokio::test]
async fn read_that_keeps_moving_outlasts_every_limit() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(read(compute));
    let mut request = stand_in.receive().await?;
    request.start_answer(6, "a").await?;
    for part in ["b", "c", "d", "e", "f"] {
        settle().await;
        pass(Duration::from_secs(170)).await;
        request.write(part).await?;
    }
    assert_eq!(ended(call).await?.as_deref(), Some(&b"abcdef"[..]));
    Ok(())
}

#[tokio::test]
async fn read_that_loses_its_connection_never_returns_part_of_a_message() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(read(compute));
    let mut request = stand_in.receive().await?;
    request.start_answer(8, "half").await?;
    drop(request);
    assert_eq!(ended(call).await?, None);
    Ok(())
}

#[tokio::test]
async fn timed_out_append_is_logged_once_with_its_request_id() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let mut request_id = None;
    let call = append(compute, b"private content".to_vec());
    let (outcome, lines, log) = failure_log(call, async || {
        let mut request = stand_in.receive().await?;
        request_id = request.header(REQUEST_ID_HEADER).map(str::to_owned);
        request.body().await?;
        pass(Duration::from_secs(610)).await;
        Ok(())
    })
    .await?;
    assert_eq!(outcome, None);
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "compute.call_failed");
    assert_eq!(lines[0]["timed_out"], true);
    assert_eq!(
        lines[0]["request_id"],
        request_id.context("Edge sent no Request ID")?
    );
    for private in ["Private drafts", "private content", "fixture-secret"] {
        assert!(!log.contains(private), "{log}");
    }
    Ok(())
}

#[tokio::test]
async fn read_that_stops_halfway_is_logged_once_with_its_request_id() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let mut request_id = None;
    let (outcome, lines, log) = failure_log(read(compute), async || {
        let mut request = stand_in.receive().await?;
        request_id = request.header(REQUEST_ID_HEADER).map(str::to_owned);
        request.start_answer(32, "private content").await?;
        settle().await;
        pass(Duration::from_secs(190)).await;
        Ok(())
    })
    .await?;
    assert_eq!(outcome, None);
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "message.read_failed");
    assert_eq!(lines[0]["timed_out"], true);
    assert_eq!(
        lines[0]["request_id"],
        request_id.context("Edge sent no Request ID")?
    );
    for private in ["private content", "fixture-secret"] {
        assert!(!log.contains(private), "{log}");
    }
    Ok(())
}
