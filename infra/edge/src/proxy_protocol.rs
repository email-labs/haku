//! Reads connection addresses supplied by a trusted TCP proxy.

use std::{
    io::{Error, ErrorKind, Result},
    net::{IpAddr, SocketAddr},
    time::Duration,
};

use tokio::io::{AsyncRead, AsyncReadExt};

/// PROXY v1 reserves up to 107 bytes including CRLF.
const MAX_HEADER: usize = 107;
const HEADER_TIMEOUT: Duration = Duration::from_secs(5);

/// Returns the original client address when the listener requires PROXY v1.
pub(crate) async fn peer(
    stream: &mut (impl AsyncRead + Unpin),
    socket_peer: SocketAddr,
    enabled: bool,
) -> Result<SocketAddr> {
    if !enabled {
        return Ok(socket_peer);
    }
    tokio::time::timeout(HEADER_TIMEOUT, read_peer(stream)).await?
}

async fn read_peer(stream: &mut (impl AsyncRead + Unpin)) -> Result<SocketAddr> {
    let mut header = [0; MAX_HEADER];
    for index in 0..header.len() {
        // Leave the first application byte unread for SMTP or the TLS handshake.
        header[index] = stream.read_u8().await?;
        if header[index] == b'\n' {
            return parse(&header[..=index]).ok_or_else(invalid_header);
        }
    }
    Err(invalid_header())
}

fn invalid_header() -> Error {
    Error::new(ErrorKind::InvalidData, "invalid PROXY v1 header")
}

fn parse(header: &[u8]) -> Option<SocketAddr> {
    let mut fields = std::str::from_utf8(header)
        .ok()?
        .strip_prefix("PROXY ")?
        .strip_suffix("\r\n")?
        .split(' ');
    let family = fields.next()?;
    let source: IpAddr = fields.next()?.parse().ok()?;
    let destination: IpAddr = fields.next()?.parse().ok()?;
    let port = fields.next()?.parse().ok()?;
    let _destination_port: u16 = fields.next()?.parse().ok()?;
    let valid_family = match family {
        "TCP4" => source.is_ipv4() && destination.is_ipv4(),
        "TCP6" => source.is_ipv6() && destination.is_ipv6(),
        _ => false,
    };
    (valid_family && fields.next().is_none()).then_some(SocketAddr::new(source, port))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn uses_proxy_peer_and_leaves_application_bytes_unread() -> Result<()> {
        let socket_peer = SocketAddr::from(([127, 0, 0, 1], 1234));
        for (mut stream, expected) in [
            (
                &b"PROXY TCP4 192.0.2.1 192.0.2.2 12345 25\r\nEHLO"[..],
                "192.0.2.1:12345",
            ),
            (
                &b"PROXY TCP6 2001:db8::1 2001:db8::2 12345 25\r\nEHLO"[..],
                "[2001:db8::1]:12345",
            ),
        ] {
            assert_eq!(
                peer(&mut stream, socket_peer, true).await?.to_string(),
                expected
            );
            assert_eq!(stream, b"EHLO");
        }
        Ok(())
    }

    #[tokio::test]
    async fn proxied_connections_require_a_bounded_valid_header() -> Result<()> {
        let socket_peer = SocketAddr::from(([127, 0, 0, 1], 1234));
        for mut stream in [
            &b"EHLO example.test\r\n"[..],
            &b"PROXY TCP6 192.0.2.1 192.0.2.2 12345 25\r\n"[..],
            &[b'a'; MAX_HEADER + 1][..],
        ] {
            assert!(matches!(
                peer(&mut stream, socket_peer, true).await,
                Err(error) if error.kind() == ErrorKind::InvalidData
            ));
        }
        let mut direct = &b"EHLO"[..];
        assert_eq!(peer(&mut direct, socket_peer, false).await?, socket_peer);
        assert_eq!(direct, b"EHLO");
        Ok(())
    }
}
