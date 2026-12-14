//! Reads connection addresses supplied by a trusted TCP proxy.

use std::{
    io::{Error, ErrorKind, Result},
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use ipnet::IpNet;
use tokio::{io::AsyncReadExt, net::TcpStream};

/// PROXY v1 reserves up to 107 bytes including CRLF.
const MAX_HEADER: usize = 107;
/// The `HAProxy` PROXY specification recommends at least three seconds to allow a TCP retransmit.
/// Edge allows five seconds and bounds the number of connections that can wait.
const HEADER_TIMEOUT: Duration = Duration::from_secs(5);

/// Controls which socket peers must send a PROXY v1 header.
#[derive(Clone, Debug)]
pub(crate) enum ProxyProtocol {
    Disabled,
    Trusted(Arc<[IpNet]>),
}

impl ProxyProtocol {
    /// Chooses the header policy before reading any client data.
    pub(crate) fn header_from(&self, peer: SocketAddr) -> ProxyHeader {
        let ip = peer.ip().to_canonical();
        let peer = if ip == peer.ip() {
            peer
        } else {
            SocketAddr::new(ip, peer.port())
        };
        match self {
            Self::Trusted(networks) if networks.iter().any(|network| network.contains(&ip)) => {
                ProxyHeader::Required(peer)
            }
            Self::Trusted(_) | Self::Disabled => ProxyHeader::Direct(peer),
        }
    }
}

/// A connection's source address policy, based on the TCP peer.
#[derive(Debug)]
pub(crate) enum ProxyHeader {
    Direct(SocketAddr),
    Required(SocketAddr),
}

impl ProxyHeader {
    /// Whether this connection needs a slot for reading a header.
    pub(crate) fn required(&self) -> bool {
        matches!(self, Self::Required(_))
    }

    /// Returns the canonical client address and leaves application bytes in the socket.
    pub(crate) async fn peer(self, stream: &mut TcpStream) -> Result<SocketAddr> {
        match self {
            Self::Direct(peer) => Ok(peer),
            Self::Required(peer) => {
                tokio::time::timeout(HEADER_TIMEOUT, read_peer(stream, peer)).await?
            }
        }
    }
}

async fn read_peer(stream: &mut TcpStream, socket_peer: SocketAddr) -> Result<SocketAddr> {
    let mut header = [0; MAX_HEADER];
    let mut length = 0;
    while length < header.len() {
        let available = stream.peek(&mut header[length..]).await?;
        if available == 0 {
            return Err(invalid_header());
        }
        let newline = header[length..length + available]
            .iter()
            .position(|byte| *byte == b'\n');
        let end = length + newline.map_or(available, |index| index + 1);
        // Peek so bytes following CRLF stay available to the mail or TLS listener.
        stream.read_exact(&mut header[length..end]).await?;
        length = end;
        if newline.is_some() {
            return parse(&header[..length], socket_peer).ok_or_else(invalid_header);
        }
    }
    Err(invalid_header())
}

fn invalid_header() -> Error {
    Error::new(ErrorKind::InvalidData, "invalid PROXY v1 header")
}

fn parse(header: &[u8], socket_peer: SocketAddr) -> Option<SocketAddr> {
    let header = header.strip_prefix(b"PROXY ")?.strip_suffix(b"\r\n")?;
    if header == b"UNKNOWN" || header.starts_with(b"UNKNOWN ") {
        return Some(socket_peer);
    }
    let mut fields = std::str::from_utf8(header).ok()?.split(' ');
    let family = fields.next()?;
    let source: IpAddr = fields.next()?.parse().ok()?;
    let destination: IpAddr = fields.next()?.parse().ok()?;
    let port = parse_port(fields.next()?)?;
    parse_port(fields.next()?)?;
    let valid_family = match family {
        "TCP4" => source.is_ipv4() && destination.is_ipv4(),
        "TCP6" => source.is_ipv6() && destination.is_ipv6(),
        _ => false,
    };
    (valid_family && fields.next().is_none())
        .then_some(SocketAddr::new(source.to_canonical(), port))
}

fn parse_port(field: &str) -> Option<u16> {
    if !field.bytes().all(|byte| byte.is_ascii_digit())
        || (field.len() > 1 && field.starts_with('0'))
    {
        return None;
    }
    field.parse().ok()
}

#[cfg(test)]
mod tests {
    use tokio::{io::AsyncWriteExt, net::TcpListener};

    use super::*;

    async fn connect() -> Result<(TcpStream, TcpStream, SocketAddr)> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let client = TcpStream::connect(listener.local_addr()?).await?;
        let (server, peer) = listener.accept().await?;
        Ok((client, server, peer))
    }

    fn trusted_localhost() -> Result<ProxyProtocol> {
        let networks = ["127.0.0.0/8", "2001:db8:1::/48"]
            .map(str::parse::<IpNet>)
            .into_iter()
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Error::other)?;
        Ok(ProxyProtocol::Trusted(networks.into()))
    }

    #[tokio::test]
    async fn reads_one_header_and_preserves_coalesced_application_bytes() -> Result<()> {
        let mode = trusted_localhost()?;
        for (header, expected) in [
            (
                "PROXY TCP4 192.0.2.1 192.0.2.2 12345 25",
                Some("192.0.2.1:12345"),
            ),
            (
                "PROXY TCP6 2001:db8::1 2001:db8::2 12345 25",
                Some("[2001:db8::1]:12345"),
            ),
            (
                "PROXY TCP6 ::ffff:192.0.2.1 2001:db8::2 12345 25",
                Some("192.0.2.1:12345"),
            ),
            ("PROXY UNKNOWN", None),
            ("PROXY UNKNOWN ignored data", None),
        ] {
            let (mut client, mut server, peer) = connect().await?;
            client
                .write_all(format!("{header}\r\nEHLO").as_bytes())
                .await?;
            let actual = mode.header_from(peer).peer(&mut server).await?;
            let expected = expected
                .map_or(Ok(peer), str::parse)
                .map_err(Error::other)?;
            assert_eq!(actual, expected);
            let mut payload = [0; 4];
            server.read_exact(&mut payload).await?;
            assert_eq!(&payload, b"EHLO");
        }
        Ok(())
    }

    #[tokio::test]
    async fn untrusted_header_stays_in_the_application_stream() -> Result<()> {
        let network = "192.0.2.0/24".parse::<IpNet>().map_err(Error::other)?;
        let header = b"PROXY TCP4 192.0.2.1 192.0.2.2 12345 25\r\n";
        for mode in [
            ProxyProtocol::Trusted(Arc::new([network])),
            ProxyProtocol::Disabled,
        ] {
            let (mut client, mut server, peer) = connect().await?;
            client.write_all(header).await?;
            assert_eq!(mode.header_from(peer).peer(&mut server).await?, peer);
            let mut payload = vec![0; header.len()];
            server.read_exact(&mut payload).await?;
            assert_eq!(payload, header);
        }
        Ok(())
    }

    #[tokio::test]
    async fn trusted_connections_require_a_bounded_valid_header() -> Result<()> {
        let mode = trusted_localhost()?;
        for input in [
            &b"EHLO example.test\r\n"[..],
            &b"PROXY TCP6 192.0.2.1 192.0.2.2 12345 25\r\n"[..],
            &b"PROXY TCP4 192.0.2.1 192.0.2.2 +12345 25\r\n"[..],
            &b"PROXY TCP4 192.0.2.1 192.0.2.2 12345 025\r\n"[..],
            &b"PROXY UNKNOWNED\r\n"[..],
            &[b'a'; MAX_HEADER + 1][..],
        ] {
            let (mut client, mut server, peer) = connect().await?;
            client.write_all(input).await?;
            assert!(matches!(
                mode.header_from(peer).peer(&mut server).await,
                Err(error) if error.kind() == ErrorKind::InvalidData
            ));
        }
        Ok(())
    }

    #[tokio::test]
    async fn reads_a_header_split_across_writes() -> Result<()> {
        let mode = trusted_localhost()?;
        let (mut client, mut server, peer) = connect().await?;
        let write = async {
            client.write_all(b"PROXY UNKNOWN\r").await?;
            tokio::task::yield_now().await;
            client.write_all(b"\n").await
        };
        let (written, actual) = tokio::join!(write, mode.header_from(peer).peer(&mut server));
        written?;
        assert_eq!(actual?, peer);
        Ok(())
    }

    #[test]
    fn checks_cidr_membership_for_ipv6_and_mapped_ipv4() -> Result<()> {
        let mode = trusted_localhost()?;
        for (peer, required) in [
            ("[2001:db8:1::10]:25", true),
            ("[2001:db8:2::10]:25", false),
            ("[::ffff:127.0.0.1]:25", true),
        ] {
            assert_eq!(
                mode.header_from(peer.parse().map_err(Error::other)?)
                    .required(),
                required
            );
        }
        Ok(())
    }
}
