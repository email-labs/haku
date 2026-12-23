//! A stand-in for Compute on a local socket, which tests stall at a chosen point.

use std::time::Duration;

use anyhow::{Context as _, Result, ensure};
use secrecy::SecretString;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    time::{pause, resume, sleep, timeout},
};

use super::Compute;

/// How long a test waits, in real time, for something that should happen at once.
pub(crate) const TEST_IO_TIMEOUT: Duration = Duration::from_secs(2);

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
        let (stream, _) = timeout(TEST_IO_TIMEOUT, self.listener.accept())
            .await
            .context("Edge did not connect")??;
        read_request(BufReader::new(stream)).await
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

async fn read_request(mut connection: BufReader<TcpStream>) -> Result<Received> {
    let head = timeout(TEST_IO_TIMEOUT, async {
        let mut head = String::new();
        while !head.ends_with("\r\n\r\n") {
            ensure!(
                connection.read_line(&mut head).await? > 0,
                "Edge closed the connection before sending a request"
            );
        }
        let head = head.to_ascii_lowercase();
        let length = head
            .lines()
            .find_map(|line| line.strip_prefix("content-length: "))
            .map_or(Ok(0), str::parse)?;
        connection.read_exact(&mut vec![0; length]).await?;
        Ok(head)
    })
    .await
    .context("Edge did not send a whole request")??;
    Ok(Received { connection, head })
}
