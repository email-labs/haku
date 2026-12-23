//! A stand-in for Compute on a local socket, which tests stall at a chosen point.

use std::time::Duration;

use anyhow::{Context as _, Result, ensure};
use haku_contract::MailAccountAccess;
use haku_id::{InstanceId, MailAccountId};
use secrecy::SecretString;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    task::JoinHandle,
    time::{pause, resume, sleep, timeout},
};
use tracing::instrument::WithSubscriber as _;

use super::Compute;

/// How long a test waits, in real time, for something that should happen at once.
pub(crate) const TEST_IO_TIMEOUT: Duration = Duration::from_secs(2);

pub(crate) const MIB: usize = 1024 * 1024;

/// A signed-in Mail Account.
pub(crate) const ACCESS: MailAccountAccess = MailAccountAccess {
    instance_id: InstanceId::from_u128(1),
    mail_account_id: MailAccountId::from_u128(2),
};

/// Accepts Edge's connections and answers only when told to.
pub(crate) struct StandIn {
    listener: TcpListener,
    pub(crate) url: String,
}

/// One request, read whole, and the connection waiting for its answer.
pub(crate) struct Received {
    connection: BufReader<TcpStream>,
    /// The request line and headers, lowercased.
    pub(crate) head: String,
}

impl StandIn {
    pub(crate) async fn start() -> Result<(Self, Compute)> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?);
        let compute = Compute::new(url.parse()?, SecretString::from("fixture-secret"))?;
        Ok((Self { listener, url }, compute))
    }

    /// Accepts a connection and reads its first request.
    pub(crate) async fn receive(&self) -> Result<Received> {
        read_request(self.accept().await?).await
    }

    /// Accepts a connection and reads only the headers of its first request.
    pub(crate) async fn receive_head(&self) -> Result<Received> {
        read_head(self.accept().await?).await
    }

    async fn accept(&self) -> Result<BufReader<TcpStream>> {
        let (stream, _) = timeout(TEST_IO_TIMEOUT, self.listener.accept())
            .await
            .context("Edge did not connect")??;
        Ok(BufReader::new(stream))
    }

    /// Whether Edge opened another connection.
    pub(crate) async fn is_called_again(&self) -> bool {
        timeout(Duration::from_millis(100), self.listener.accept())
            .await
            .is_ok()
    }
}

impl Received {
    /// Sends a complete `200` answer, leaving the connection open for another request.
    pub(crate) async fn answer(&mut self, json: &str) -> Result<()> {
        self.start_answer(json.len(), json).await
    }

    /// Sends a `200` answer that announces `length` bytes, with only its first `part`.
    pub(crate) async fn start_answer(&mut self, length: usize, part: &str) -> Result<()> {
        self.write(&format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {length}\r\n\r\n{part}"
        ))
        .await
    }

    pub(crate) async fn write(&mut self, raw: &str) -> Result<()> {
        self.connection
            .get_mut()
            .write_all(raw.as_bytes())
            .await
            .context("cannot answer Edge")
    }

    /// Reads the next request on the same connection.
    pub(crate) async fn next(self) -> Result<Self> {
        read_request(self.connection).await
    }

    /// Reads the next part of a streamed body; `None` once Edge ended the body.
    pub(crate) async fn part(&mut self) -> Result<Option<Vec<u8>>> {
        timeout(TEST_IO_TIMEOUT, async {
            let mut size = String::new();
            ensure!(
                self.connection.read_line(&mut size).await? > 0,
                "Edge closed the connection before ending the body"
            );
            let size = usize::from_str_radix(size.trim_end(), 16)?;
            let mut part = vec![0; size + "\r\n".len()];
            self.connection.read_exact(&mut part).await?;
            part.truncate(size);
            Ok((size > 0).then_some(part))
        })
        .await
        .context("Edge did not send the next part")?
    }

    /// Reads the rest of a streamed body, which Edge must end.
    pub(crate) async fn body(&mut self) -> Result<Vec<u8>> {
        let mut body = Vec::new();
        while let Some(part) = self.part().await? {
            body.extend(part);
        }
        Ok(body)
    }

    /// Reads the next `length` bytes of a body sent with a `Content-Length`.
    pub(crate) async fn bytes(&mut self, length: usize) -> Result<Vec<u8>> {
        let mut bytes = vec![0; length];
        timeout(TEST_IO_TIMEOUT, self.connection.read_exact(&mut bytes))
            .await
            .context("Edge did not send the next bytes")??;
        Ok(bytes)
    }

    /// Succeeds once Edge has closed the connection.
    pub(crate) async fn closed(&mut self) -> Result<()> {
        timeout(
            TEST_IO_TIMEOUT,
            self.connection.read_to_end(&mut Vec::new()),
        )
        .await
        .context("Edge kept the connection open")??;
        Ok(())
    }

    /// The value of a header.
    pub(crate) fn header(&self, name: &str) -> Option<&str> {
        self.head
            .lines()
            .find_map(|line| line.strip_prefix(&format!("{name}: ")))
    }
}

/// Lets time pass without waiting for it, firing the timers due on the way in order.
///
/// Nothing may be in flight on a socket meanwhile, because the paused clock does not wait for it.
pub(crate) async fn pass(time: Duration) {
    pause();
    sleep(time).await;
    resume();
}

/// Lets bytes in flight arrive, because the clock is about to be paused.
pub(crate) async fn settle() {
    sleep(Duration::from_millis(200)).await;
}

/// The result of a call that must still wait just before `limit` has passed and end just after.
pub(crate) async fn ended_at<T>(limit: Duration, call: JoinHandle<T>) -> Result<T> {
    const MARGIN: Duration = Duration::from_secs(10);
    settle().await;
    pass(limit.saturating_sub(MARGIN)).await;
    ensure!(!call.is_finished(), "a slow Compute was cut off");
    pass(2 * MARGIN).await;
    ended(call).await
}

/// The result of a call that should have ended by now.
pub(crate) async fn ended<T>(call: JoinHandle<T>) -> Result<T> {
    Ok(timeout(TEST_IO_TIMEOUT, call)
        .await
        .context("the call is still waiting for Compute")??)
}

/// Runs a call that fails and returns its result, the log lines it wrote and the raw log.
pub(crate) async fn failure_log<T: Send + 'static>(
    call: impl Future<Output = T> + Send + 'static,
    act_as_compute: impl AsyncFnOnce() -> Result<()>,
) -> Result<(T, Vec<serde_json::Value>, String)> {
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
    let call = tokio::spawn(call.with_subscriber(subscriber));
    act_as_compute().await?;
    let outcome = ended(call).await?;
    let log = std::fs::read_to_string(file)?;
    let lines = log
        .lines()
        .map(serde_json::from_str)
        .collect::<Result<_, _>>()?;
    Ok((outcome, lines, log))
}

async fn read_request(connection: BufReader<TcpStream>) -> Result<Received> {
    let mut request = read_head(connection).await?;
    let length = request.header("content-length").map_or(Ok(0), str::parse)?;
    request.bytes(length).await?;
    Ok(request)
}

async fn read_head(mut connection: BufReader<TcpStream>) -> Result<Received> {
    let head = timeout(TEST_IO_TIMEOUT, async {
        let mut head = String::new();
        while !head.ends_with("\r\n\r\n") {
            ensure!(
                connection.read_line(&mut head).await? > 0,
                "Edge closed the connection before sending a request"
            );
        }
        Ok(head.to_ascii_lowercase())
    })
    .await
    .context("Edge did not send a whole request")??;
    Ok(Received { connection, head })
}
