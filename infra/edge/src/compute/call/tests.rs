//! Short calls and long waits against a Compute that stalls.

use std::time::Duration;

use anyhow::{Context as _, Result};
use haku_contract::{MailAccountAccess, REQUEST_ID_HEADER};
use haku_id::{InstanceId, MailAccountId, RequestId};
use haku_protocol::imap::{Credentials, MailboxRead};
use secrecy::SecretString;
use tokio::{task::JoinHandle, time::timeout};
use tracing::instrument::WithSubscriber as _;

use crate::compute::{
    Compute,
    testing::{StandIn, TEST_IO_TIMEOUT, pass},
};

const ACCESS: MailAccountAccess = MailAccountAccess {
    instance_id: InstanceId::from_u128(1),
    mail_account_id: MailAccountId::from_u128(2),
};

const UNKNOWN_CREDENTIALS: &str = r#"{"mail_account":null}"#;

type SignIn = Result<Option<MailAccountAccess>, ()>;

async fn authenticate(compute: Compute) -> SignIn {
    compute
        .authenticate(Credentials {
            username: "mail@example.test".to_owned(),
            password: SecretString::from("private-password"),
        })
        .await
}

async fn watch_mailbox(compute: Compute) -> MailboxRead {
    compute
        .read_mailbox(&ACCESS, "INBOX".to_owned(), Some(7))
        .await
}

/// The result of a call that should have ended by now.
async fn ended<T>(call: JoinHandle<T>) -> Result<T> {
    Ok(timeout(TEST_IO_TIMEOUT, call)
        .await
        .context("the call is still waiting for Compute")??)
}

#[tokio::test]
async fn short_call_ends_a_minute_after_it_started_when_compute_never_answers() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(authenticate(compute));
    let mut request = stand_in.receive().await?;
    pass(Duration::from_secs(58)).await;
    assert!(!call.is_finished(), "a slow answer was cut off");
    pass(Duration::from_secs(3)).await;
    assert_eq!(ended(call).await?, Err(()));
    request.closed().await
}

#[tokio::test]
async fn half_an_answer_does_not_extend_a_short_call() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(authenticate(compute));
    let mut request = stand_in.receive().await?;
    pass(Duration::from_secs(58)).await;
    request
        .start_answer(UNKNOWN_CREDENTIALS.len(), &UNKNOWN_CREDENTIALS[..10])
        .await?;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(!call.is_finished());
    pass(Duration::from_secs(3)).await;
    assert_eq!(ended(call).await?, Err(()));
    request.closed().await
}

#[tokio::test]
async fn recipient_check_keeps_its_five_seconds() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let address = "mail@example.test".parse()?;
    let call = tokio::spawn(async move { compute.check_recipient(&address, None).await });
    let _request = stand_in.receive().await?;
    pass(Duration::from_secs(3)).await;
    assert!(!call.is_finished());
    pass(Duration::from_secs(3)).await;
    assert_eq!(ended(call).await?, None);
    Ok(())
}

#[tokio::test]
async fn routing_revision_keeps_its_twenty_seconds() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(async move { compute.routing_revision(None).await });
    let _request = stand_in.receive().await?;
    pass(Duration::from_secs(18)).await;
    assert!(!call.is_finished());
    pass(Duration::from_secs(3)).await;
    assert!(ended(call).await?.is_err());
    Ok(())
}

#[tokio::test]
async fn idle_read_has_a_whole_short_call_left_after_compute_held_it() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(watch_mailbox(compute));
    let mut request = stand_in.receive().await?;
    // Compute holds the read for 15 seconds, then answers slowly.
    pass(Duration::from_secs(15 + 58)).await;
    request.answer(r#"{"mailbox":null}"#).await?;
    assert_eq!(ended(call).await?, MailboxRead::NotFound);
    Ok(())
}

#[tokio::test]
async fn idle_read_held_past_its_limit_is_unavailable() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let call = tokio::spawn(watch_mailbox(compute));
    let mut request = stand_in.receive().await?;
    pass(Duration::from_secs(15 + 61)).await;
    assert_eq!(ended(call).await?, MailboxRead::Unavailable);
    request.closed().await
}

#[tokio::test]
async fn redirect_from_compute_is_a_failure_and_is_not_followed() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (elsewhere, _) = StandIn::start().await?;
    let call = tokio::spawn(authenticate(compute));
    let mut request = stand_in.receive().await?;
    // The body would be a valid answer, so only the status can reject it.
    request
        .write(&format!(
            "HTTP/1.1 307 Temporary Redirect\r\nlocation: {}/\r\ncontent-length: {}\r\n\r\n{UNKNOWN_CREDENTIALS}",
            elsewhere.url,
            UNKNOWN_CREDENTIALS.len()
        ))
        .await?;
    assert!(
        !elsewhere.is_called_again().await,
        "Edge sent its secret elsewhere"
    );
    assert_eq!(ended(call).await?, Err(()));
    Ok(())
}

#[tokio::test]
async fn request_that_compute_may_have_received_is_not_repeated() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let first = tokio::spawn(authenticate(compute.clone()));
    let mut request = stand_in.receive().await?;
    request.answer(UNKNOWN_CREDENTIALS).await?;
    assert_eq!(ended(first).await?, Ok(None));
    // A client may repeat a request when a reused connection closes under it.
    let second = tokio::spawn(authenticate(compute));
    drop(request.next().await?);
    assert_eq!(ended(second).await?, Err(()));
    assert!(!stand_in.is_called_again().await);
    Ok(())
}

/// Runs a failing sign-in and returns the log lines it wrote, with the raw log.
async fn failure_log(
    compute: Compute,
    act_as_compute: impl AsyncFnOnce() -> Result<()>,
) -> Result<(Vec<serde_json::Value>, String)> {
    let directory = tempfile::tempdir()?;
    let file = directory.path().join("edge.log");
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_writer(std::fs::File::create(&file)?)
        .finish();
    // While only one subscriber exists, tracing may ask the thread of another test, which has
    // none, whether an event is wanted, and remember that it is not. A second one prevents that.
    let _second_subscriber = tracing::Dispatch::new(tracing::subscriber::NoSubscriber::new());
    let call = tokio::spawn(authenticate(compute).with_subscriber(subscriber));
    act_as_compute().await?;
    assert_eq!(ended(call).await?, Err(()));
    let log = std::fs::read_to_string(file)?;
    let lines = log
        .lines()
        .map(serde_json::from_str)
        .collect::<Result<_, _>>()?;
    Ok((lines, log))
}

#[tokio::test]
async fn timed_out_call_is_logged_once_with_its_request_id() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let mut request_id = None;
    let (lines, log) = failure_log(compute, async || {
        let request = stand_in.receive().await?;
        request_id = request.header(REQUEST_ID_HEADER).map(str::to_owned);
        pass(Duration::from_secs(61)).await;
        Ok(())
    })
    .await?;
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "compute.call_failed");
    assert_eq!(lines[0]["timed_out"], true);
    let request_id = request_id.context("Edge sent no Request ID")?;
    request_id.parse::<RequestId>()?;
    assert_eq!(lines[0]["request_id"], request_id);
    for private in ["mail@example.test", "private-password", "fixture-secret"] {
        assert!(!log.contains(private), "{log}");
    }
    Ok(())
}

#[tokio::test]
async fn refused_connection_is_not_logged_as_a_timeout() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    drop(stand_in);
    let (lines, log) = failure_log(compute, async || Ok(())).await?;
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "compute.call_failed");
    assert_eq!(lines[0]["timed_out"], false);
    Ok(())
}

#[tokio::test]
async fn invalid_answer_is_logged_without_its_content() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let (lines, log) = failure_log(compute, async || {
        let mut request = stand_in.receive().await?;
        request
            .answer(r#"{"mail_account":"private@example.test"}"#)
            .await
    })
    .await?;
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "compute.invalid_answer");
    assert_eq!(lines[0]["timed_out"], false);
    assert!(lines[0]["request_id"].is_string(), "{log}");
    assert!(!log.contains("private@example.test"), "{log}");
    Ok(())
}
