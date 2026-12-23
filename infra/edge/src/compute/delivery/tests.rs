//! Inbound deliveries against a Compute that stalls and a client that is slow.

use std::time::Duration;

use anyhow::{Context as _, Result};
use haku_contract::{DeliveryRecipient, REQUEST_ID_HEADER};
use haku_core::storage_quota::StorageLimits;
use haku_id::InstanceId;
use haku_protocol::smtp::TransmissionProtocol;

use crate::compute::{
    Compute, DeliveryOutcome, DeliveryUpload, Envelope,
    testing::{MIB, StandIn, ended, ended_at, failure_log, pass, settle},
};

fn start_delivery(compute: &Compute) -> Result<DeliveryUpload> {
    Ok(compute.deliver_message(&Envelope {
        client_ip: "192.0.2.1".parse()?,
        received_by: "mx.example.test",
        protocol: TransmissionProtocol::Esmtp,
        helo: "client.example",
        mail_from: "sender@outside.example",
        recipients: &[DeliveryRecipient {
            instance_id: InstanceId::from_u128(1),
            address: "mail@example.test".parse()?,
            storage_limits: StorageLimits::default(),
        }],
    }))
}

#[tokio::test]
async fn delivery_ends_when_compute_accepts_nothing_for_three_minutes() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    let sending = tokio::spawn(async move {
        // More than the socket holds, so a part has to wait for Compute.
        for _ in 0..32 {
            upload.send(vec![b'x'; MIB]).await?;
        }
        Ok(())
    });
    let mut request = stand_in.receive().await?;
    assert_eq!(ended_at(Duration::from_mins(3), sending).await?, Err(()));
    request.closed().await
}

#[tokio::test]
async fn delivery_ends_when_compute_stops_reading_its_last_part() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    let delivery = tokio::spawn(async move {
        // More than the socket holds, so most of the only part waits for Compute.
        upload.send(vec![b'x'; 32 * MIB]).await?;
        Ok::<_, ()>(upload.finish().await)
    });
    let mut request = stand_in.receive().await?;
    let outcome = ended_at(Duration::from_mins(3), delivery).await?;
    assert_eq!(outcome, Ok(DeliveryOutcome::Unavailable));
    request.closed().await
}

#[tokio::test]
async fn delivery_that_keeps_moving_outlasts_every_limit() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    let delivery = tokio::spawn(async move {
        for _ in 0..8 {
            upload.send(vec![b'x'; 4 * MIB]).await?;
        }
        Ok::<_, ()>(upload.finish().await)
    });
    let mut request = stand_in.receive().await?;
    let mut received = 0;
    for _ in 0..5 {
        settle().await;
        pass(Duration::from_secs(170)).await;
        received += request.part().await?.context("the body ended early")?.len();
    }
    received += request.body().await?.len();
    assert_eq!(received, 32 * MIB);
    request.answer("").await?;
    assert_eq!(ended(delivery).await?, Ok(DeliveryOutcome::Stored));
    Ok(())
}

#[tokio::test]
async fn delivery_ends_when_compute_never_sends_its_final_answer() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    assert_eq!(upload.send(b"example\r\n".to_vec()).await, Ok(()));
    let finish = tokio::spawn(upload.finish());
    let mut request = stand_in.receive().await?;
    assert_eq!(request.body().await?, b"example\r\n");
    let outcome = ended_at(Duration::from_mins(10), finish).await?;
    assert_eq!(outcome, DeliveryOutcome::Unavailable);
    request.closed().await
}

#[tokio::test]
async fn client_slower_than_the_limits_is_not_cut_off() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    let mut request = stand_in.receive().await?;
    for part in [b"one", b"two"] {
        pass(Duration::from_mins(30)).await;
        assert_eq!(upload.send(part.to_vec()).await, Ok(()));
        assert_eq!(request.part().await?.as_deref(), Some(&part[..]));
    }
    pass(Duration::from_mins(30)).await;
    let finish = tokio::spawn(upload.finish());
    assert_eq!(request.part().await?, None);
    request.answer("").await?;
    assert_eq!(ended(finish).await?, DeliveryOutcome::Stored);
    Ok(())
}

#[tokio::test]
async fn abandoned_delivery_never_looks_complete_to_compute() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    assert_eq!(upload.send(b"half".to_vec()).await, Ok(()));
    let mut request = stand_in.receive().await?;
    assert_eq!(request.part().await?.as_deref(), Some(&b"half"[..]));
    drop(upload);
    assert!(request.body().await.is_err());
    Ok(())
}

#[tokio::test]
async fn timed_out_delivery_is_logged_once_with_its_request_id() -> Result<()> {
    let (stand_in, compute) = StandIn::start().await?;
    let upload = start_delivery(&compute)?;
    let mut request_id = None;
    let (outcome, lines, log) = failure_log(upload.finish(), async || {
        let mut request = stand_in.receive().await?;
        request_id = request.header(REQUEST_ID_HEADER).map(str::to_owned);
        request.body().await?;
        pass(Duration::from_secs(610)).await;
        Ok(())
    })
    .await?;
    assert_eq!(outcome, DeliveryOutcome::Unavailable);
    assert_eq!(lines.len(), 1, "{log}");
    assert_eq!(lines[0]["event"], "message.delivery_failed");
    assert_eq!(lines[0]["timed_out"], true);
    assert_eq!(
        lines[0]["request_id"],
        request_id.context("Edge sent no Request ID")?
    );
    for private in ["example.test", "outside.example", "fixture-secret"] {
        assert!(!log.contains(private), "{log}");
    }
    Ok(())
}
