//! Exercise the Worker-to-Relay adapter against a scripted HTTP peer.

use std::{
    io::{self, Write as _},
    pin::Pin,
    sync::mpsc,
    task::{Context, Poll},
    time::Duration,
};

use haku_delivery::{
    BatchOutcome, DeliveryAdapter, DeliveryBatch, DeliveryFailure, DeliveryReason,
    RecipientOutcome,
    relay::{Correlation, RelayClient},
};
use secrecy::SecretString;
use tokio::{
    io::{
        AsyncBufReadExt as _, AsyncRead, AsyncReadExt as _, AsyncWriteExt as _, BufReader, ReadBuf,
    },
    net::{TcpListener, TcpStream},
    sync::oneshot,
};
use tokio_util::sync::CancellationToken;

const MESSAGE: &[u8] = b"Subject: Relay test\r\n\r\n.Dot\r\n";

async fn headers(listener: &TcpListener) -> io::Result<BufReader<TcpStream>> {
    headers_for(listener, MESSAGE.len() as u64).await
}

async fn headers_for(listener: &TcpListener, length: u64) -> io::Result<BufReader<TcpStream>> {
    let (stream, _) = listener.accept().await?;
    let mut stream = BufReader::new(stream);
    let mut headers = String::new();
    loop {
        let start = headers.len();
        if stream.read_line(&mut headers).await? == 0 || &headers[start..] == "\r\n" {
            break;
        }
    }
    let headers = headers.to_ascii_lowercase();
    assert!(headers.starts_with("post /deliver http/1.1\r\n"));
    assert!(headers.contains(&format!("content-length: {length}\r\n")));
    assert!(headers.contains("x-haku-destination-domain: recipient.test\r\n"));
    assert!(headers.contains("x-haku-submission-id: submission\r\n"));
    assert!(headers.contains("x-haku-job-id: job\r\n"));
    assert!(headers.contains("x-haku-attempt-id: attempt\r\n"));
    assert!(!headers.contains("transfer-encoding"));
    Ok(stream)
}

fn adapter(listener: &TcpListener) -> io::Result<impl DeliveryAdapter + use<>> {
    let client = RelayClient::new(
        listener
            .local_addr()?
            .to_string()
            .parse()
            .expect("socket authority"),
        SecretString::from("fixture-secret"),
    );
    Ok(client.attempt(
        "recipient.test",
        Correlation {
            submission_id: "submission".to_owned(),
            job_id: "job".to_owned(),
            attempt_id: "attempt".to_owned(),
        },
    ))
}

#[tokio::test]
async fn saturation_arrives_before_any_handoff_is_recorded() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let adapter = adapter(&listener)?;
    let peer = async {
        let mut stream = headers(&listener).await?;
        stream
            .write_all(
                b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            )
            .await?;
        let mut body = Vec::new();
        stream.read_to_end(&mut body).await?;
        assert_eq!(body, [] as [u8; 0]);
        Ok::<(), io::Error>(())
    };
    let recipients = ["one@recipient.test".parse().expect("test address")];
    let mut message = MESSAGE;
    let token = CancellationToken::new();
    let outcome = adapter.deliver(DeliveryBatch {
        envelope_sender: None,
        recipients: &recipients,
        message: &mut message,
        message_length: MESSAGE.len() as u64,
        has_8bit_body: false,
        handoff_permission: Box::new(|_| panic!("saturation must never authorize handoff")),
        cancellation: &token,
    });
    let (outcome, peer) = tokio::join!(outcome, peer);
    peer?;
    assert_eq!(outcome, BatchOutcome::RelaySaturated);
    Ok(())
}

#[tokio::test]
async fn final_byte_waits_for_permission_and_a_lost_reply_is_unconfirmed() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let adapter = adapter(&listener)?;
    let (permit, permission) = oneshot::channel();
    let peer = async {
        let mut stream = headers(&listener).await?;
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await?;
        let mut prefix = vec![0; MESSAGE.len() - 1];
        stream.read_exact(&mut prefix).await?;
        assert_eq!(prefix, &MESSAGE[..MESSAGE.len() - 1]);
        assert!(
            tokio::time::timeout(Duration::from_millis(20), stream.read_u8())
                .await
                .is_err()
        );
        permit.send(()).expect("adapter waiting for permission");
        assert_eq!(stream.read_u8().await?, b'\n');
        Ok::<(), io::Error>(())
    };
    let recipients = [
        "one@recipient.test".parse().expect("test address"),
        "two@recipient.test".parse().expect("test address"),
    ];
    let mut message = MESSAGE;
    let token = CancellationToken::new();
    let outcome = adapter.deliver(DeliveryBatch {
        envelope_sender: None,
        recipients: &recipients,
        message: &mut message,
        message_length: MESSAGE.len() as u64,
        has_8bit_body: false,
        handoff_permission: Box::new(|indices| {
            assert_eq!(indices, [0, 1]);
            Box::pin(async move { permission.await.is_ok() })
        }),
        cancellation: &token,
    });
    let (outcome, peer) = tokio::join!(outcome, peer);
    peer?;
    assert!(matches!(outcome, BatchOutcome::Recipients(ref outcomes)
        if matches!(&outcomes[..], [RecipientOutcome::Unconfirmed(_), RecipientOutcome::Unconfirmed(_)])));
    Ok(())
}

#[tokio::test]
async fn cancelling_during_authorization_closes_the_incomplete_upload() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let adapter = adapter(&listener)?;
    let cancellation = CancellationToken::new();
    let (started, authorizing) = oneshot::channel();
    let peer = async {
        let mut stream = headers(&listener).await?;
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await?;
        authorizing.await.expect("adapter asked permission");
        cancellation.cancel();
        let mut prefix = Vec::new();
        stream.read_to_end(&mut prefix).await?;
        assert_eq!(prefix, &MESSAGE[..MESSAGE.len() - 1]);
        Ok::<(), io::Error>(())
    };
    let recipients = ["one@recipient.test".parse().expect("test address")];
    let mut message = MESSAGE;
    let outcome = adapter.deliver(DeliveryBatch {
        envelope_sender: None,
        recipients: &recipients,
        message: &mut message,
        message_length: MESSAGE.len() as u64,
        has_8bit_body: false,
        handoff_permission: Box::new(|_| {
            started.send(()).expect("peer waiting for authorization");
            Box::pin(std::future::pending())
        }),
        cancellation: &cancellation,
    });
    let (outcome, peer) = tokio::join!(outcome, peer);
    peer?;
    assert!(matches!(outcome, BatchOutcome::Recipients(ref outcomes)
        if matches!(&outcomes[..], [RecipientOutcome::Temporary(_)])));
    Ok(())
}

#[tokio::test]
async fn an_early_data_failure_is_read_while_the_upload_is_incomplete() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let adapter = adapter(&listener)?;
    let (mut source, mut message) = tokio::io::duplex(MESSAGE.len());
    source.write_all(&MESSAGE[..8]).await?;
    let peer = async {
        let mut stream = headers(&listener).await?;
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await?;
        let mut prefix = [0; 8];
        stream.read_exact(&mut prefix).await?;
        assert_eq!(prefix, &MESSAGE[..8]);
        let result = br#"{"attempt_id":"attempt","outcomes":[{"outcome":"temporary","stage":"data","reason":"io"}]}"#;
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
            result.len()
        );
        stream.write_all(head.as_bytes()).await?;
        stream.write_all(result).await?;
        Ok::<(), io::Error>(())
    };
    let recipients = ["one@recipient.test".parse().expect("test address")];
    let token = CancellationToken::new();
    let outcome = adapter.deliver(DeliveryBatch {
        envelope_sender: None,
        recipients: &recipients,
        message: &mut message,
        message_length: MESSAGE.len() as u64,
        has_8bit_body: false,
        handoff_permission: Box::new(|_| panic!("early refusal must never authorize handoff")),
        cancellation: &token,
    });
    let (outcome, peer) = tokio::join!(outcome, peer);
    drop(source);
    peer?;
    assert!(matches!(outcome, BatchOutcome::Recipients(ref outcomes)
        if matches!(&outcomes[..], [RecipientOutcome::Temporary(failure)]
            if failure.stage == haku_telemetry::redact::ReplyStage::Data)));
    Ok(())
}

/// Bytes returned per read. It is small enough that the upload passes through many reads, so
/// the peer's reply lands in the middle of the upload rather than after it.
const UPLOAD_BLOCK: usize = 16 * 1024;

/// A Message length far above the socket buffers on both sides. The peer departs while most of
/// the upload is still unsent, so a write after its departure must hit a broken pipe or reset.
const OVERSIZED_MESSAGE: u64 = 256 * 1024 * 1024;

/// A Message that makes the peer reply and reset the connection from inside a read, so the
/// adapter's next upload write fails with a broken pipe or reset before it can notice the reply.
struct ReplyThenReset {
    reads: usize,
    peer: mpsc::Receiver<std::net::TcpStream>,
}

impl ReplyThenReset {
    /// The read at which the peer sends its reply and closes.
    const RESETS_AT: usize = 3;
}

impl AsyncRead for ReplyThenReset {
    fn poll_read(
        mut self: Pin<&mut Self>,
        _context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        self.reads += 1;
        if self.reads == Self::RESETS_AT {
            let mut peer = self
                .peer
                .try_recv()
                .expect("the peer socket was handed over");
            peer.set_nonblocking(false)?;
            let result = br#"{"attempt_id":"attempt","outcomes":[{"outcome":"permanent","stage":"data","reason":"rejected","smtp_code":552}]}"#;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                result.len()
            );
            peer.write_all(head.as_bytes())?;
            peer.write_all(result)?;
            // The earlier upload blocks are unread, so closing resets the connection.
            drop(peer);
        }
        let count = buffer.remaining().min(UPLOAD_BLOCK);
        buffer.put_slice(&vec![b'x'; count]);
        Poll::Ready(Ok(()))
    }
}

#[tokio::test]
async fn an_early_reply_is_reported_when_the_upload_hits_a_broken_pipe() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let adapter = adapter(&listener)?;
    let (handover, peer_socket) = mpsc::channel();
    let peer = async {
        let stream = headers_for(&listener, OVERSIZED_MESSAGE).await?;
        let mut stream = stream.into_inner();
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await?;
        stream.flush().await?;
        // The upload only starts after the 100 reply, so the Message holds the socket first.
        handover
            .send(stream.into_std()?)
            .expect("the Message is waiting for the peer socket");
        Ok::<(), io::Error>(())
    };
    let recipients = ["one@recipient.test".parse().expect("test address")];
    let mut message = ReplyThenReset {
        reads: 0,
        peer: peer_socket,
    };
    let token = CancellationToken::new();
    let outcome = adapter.deliver(DeliveryBatch {
        envelope_sender: None,
        recipients: &recipients,
        message: &mut message,
        message_length: OVERSIZED_MESSAGE,
        has_8bit_body: false,
        handoff_permission: Box::new(|_| panic!("early refusal must never authorize handoff")),
        cancellation: &token,
    });
    let (outcome, peer) = tokio::join!(outcome, peer);
    peer?;
    assert!(
        message.reads >= ReplyThenReset::RESETS_AT,
        "the upload never reached the peer's departure"
    );
    // The Relay's reply, not the broken pipe (which would be a temporary `io` failure).
    let BatchOutcome::Recipients(outcomes) = outcome else {
        panic!("expected recipient outcomes, got {outcome:?}");
    };
    assert!(
        matches!(
            &outcomes[..],
            [RecipientOutcome::Permanent(DeliveryFailure {
                stage: haku_telemetry::redact::ReplyStage::Data,
                reason: DeliveryReason::Rejected,
                smtp_code: Some(552),
                ..
            })]
        ),
        "{outcomes:?}"
    );
    Ok(())
}
