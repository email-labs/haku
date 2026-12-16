//! DNS lookups of a Domain's published records.

use std::{fmt, future::Future, net::SocketAddr};

use mail_auth::hickory_resolver::{
    TokioResolver,
    config::{NameServerConfig, ResolverConfig, ResolverOpts},
    net::{NetError, runtime::TokioRuntimeProvider},
    proto::rr::{Name, RData},
    system_conf::read_system_conf,
};

#[cfg(any(test, feature = "test-util"))]
pub mod testing;

/// Fresh TXT and MX lookups for Record Checks.
pub trait DnsResolver: Send + Sync {
    /// Returns each TXT record at `name` as its character strings. A name with no TXT records
    /// returns an empty list. `name` is absolute, with or without its trailing dot, so an
    /// implementation never appends a search domain to it.
    ///
    /// # Errors
    ///
    /// Returns an error if the lookup fails for a reason other than the name having no records.
    fn txt_records(
        &self,
        name: &str,
    ) -> impl Future<Output = Result<Vec<Vec<Vec<u8>>>, DnsLookupError>> + Send;

    /// Returns the published MX exchange names at an absolute `name`, including their trailing
    /// dots. A name with no MX records returns an empty list.
    ///
    /// # Errors
    ///
    /// Returns an error if the lookup fails for a reason other than the name having no records.
    fn mx_hosts(
        &self,
        name: &str,
    ) -> impl Future<Output = Result<Vec<String>, DnsLookupError>> + Send;
}

/// A DNS lookup failed in a way that does not tell whether the record exists.
#[derive(Debug, thiserror::Error)]
#[error("the DNS lookup failed")]
pub struct DnsLookupError(#[source] Box<dyn std::error::Error + Send + Sync>);

impl DnsLookupError {
    /// Records why a [`DnsResolver`] could not answer.
    pub fn new(cause: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> Self {
        Self(cause.into())
    }
}

/// Looks up TXT and MX records through Hickory, with caching turned off.
#[derive(Clone)]
pub struct HickoryDnsResolver {
    resolver: TokioResolver,
}

impl fmt::Debug for HickoryDnsResolver {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("HickoryDnsResolver")
            .finish_non_exhaustive()
    }
}

/// The resolver could not be configured.
#[derive(Debug, thiserror::Error)]
#[error("cannot configure the DNS resolver")]
pub struct ResolverConfigError(#[source] NetError);

impl HickoryDnsResolver {
    /// Uses the system's name servers.
    ///
    /// # Errors
    ///
    /// Returns an error if the system configuration cannot be read or the resolver cannot be built.
    pub fn from_system() -> Result<Self, ResolverConfigError> {
        let (config, options) = read_system_conf().map_err(ResolverConfigError)?;
        Self::build(config, options)
    }

    /// Uses one name server, for deployments whose DNS is not the system's. It is asked over UDP,
    /// and over TCP for an answer too large for UDP.
    ///
    /// # Errors
    ///
    /// Returns an error if the resolver cannot be built.
    pub fn from_name_server(address: SocketAddr) -> Result<Self, ResolverConfigError> {
        let mut server = NameServerConfig::udp_and_tcp(address.ip());
        for connection in &mut server.connections {
            connection.port = address.port();
        }
        Self::build(
            ResolverConfig::from_name_servers(vec![server]),
            ResolverOpts::default(),
        )
    }

    fn build(
        config: ResolverConfig,
        mut options: ResolverOpts,
    ) -> Result<Self, ResolverConfigError> {
        options.cache_size = 0;
        let resolver = TokioResolver::builder_with_config(config, TokioRuntimeProvider::default())
            .with_options(options)
            .build()
            .map_err(ResolverConfigError)?;
        Ok(Self { resolver })
    }
}

impl DnsResolver for HickoryDnsResolver {
    async fn txt_records(&self, name: &str) -> Result<Vec<Vec<Vec<u8>>>, DnsLookupError> {
        match self.resolver.txt_lookup(absolute_name(name)?).await {
            Ok(lookup) => Ok(lookup
                .answers()
                .iter()
                .filter_map(|record| {
                    let RData::TXT(text) = &record.data else {
                        return None;
                    };
                    Some(
                        text.txt_data
                            .iter()
                            .map(|character_string| character_string.to_vec())
                            .collect(),
                    )
                })
                .collect()),
            Err(error) if no_records(&error) => Ok(Vec::new()),
            Err(error) => Err(DnsLookupError::new(error)),
        }
    }

    async fn mx_hosts(&self, name: &str) -> Result<Vec<String>, DnsLookupError> {
        match self.resolver.mx_lookup(absolute_name(name)?).await {
            Ok(lookup) => Ok(lookup
                .answers()
                .iter()
                .filter_map(|record| {
                    let RData::MX(mx) = &record.data else {
                        return None;
                    };
                    Some(mx.exchange.to_ascii())
                })
                .collect()),
            Err(error) if no_records(&error) => Ok(Vec::new()),
            Err(error) => Err(DnsLookupError::new(error)),
        }
    }
}

fn absolute_name(name: &str) -> Result<Name, DnsLookupError> {
    let mut name = Name::from_str_relaxed(name).map_err(DnsLookupError::new)?;
    // A relative name would be tried under the system's search domains, where a wildcard or a
    // broken zone could answer for the record.
    name.set_fqdn(true);
    Ok(name)
}

fn no_records(error: &NetError) -> bool {
    error.is_no_records_found() || error.is_nx_domain()
}

#[cfg(test)]
mod tests {
    use std::{
        net::SocketAddr,
        sync::{Arc, Mutex},
    };

    use hickory_proto::{
        op::{Message, MessageType, ResponseCode},
        rr::{
            Record,
            rdata::{MX, TXT},
        },
    };
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::{TcpListener, UdpSocket},
    };

    use mail_auth::hickory_resolver::config::ConnectionConfig;

    use super::{
        DnsResolver, HickoryDnsResolver, Name, NameServerConfig, RData, ResolverConfig,
        ResolverOpts,
    };

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    /// A name server that serves the given answers and records each name it is asked for.
    async fn recording_dns(
        code: ResponseCode,
        answers: Vec<RData>,
        asked: Arc<Mutex<Vec<String>>>,
    ) -> Result<SocketAddr, Box<dyn std::error::Error>> {
        let socket = UdpSocket::bind("127.0.0.1:0").await?;
        let address = socket.local_addr()?;
        tokio::spawn(async move {
            let mut buffer = vec![0; 4096];
            while let Ok((length, peer)) = socket.recv_from(&mut buffer).await {
                let Ok(query) = Message::from_vec(&buffer[..length]) else {
                    continue;
                };
                let Some(question) = query.queries.first().cloned() else {
                    continue;
                };
                if let Ok(mut asked) = asked.lock() {
                    asked.push(question.name().to_ascii());
                }
                let mut reply = Message::new(
                    query.metadata.id,
                    MessageType::Response,
                    query.metadata.op_code,
                );
                reply.metadata.response_code = code;
                for answer in &answers {
                    if answer.record_type() == question.query_type() {
                        reply.add_answer(Record::from_rdata(
                            question.name().clone(),
                            60,
                            answer.clone(),
                        ));
                    }
                }
                reply.add_query(question);
                let Ok(reply) = reply.to_vec() else {
                    continue;
                };
                if socket.send_to(&reply, peer).await.is_err() {
                    break;
                }
            }
        });
        Ok(address)
    }

    /// The reply to a one-question query: truncated and empty, or complete with one TXT record.
    fn txt_reply(query: &[u8], value: &str, truncated: bool) -> Option<Vec<u8>> {
        let query = Message::from_vec(query).ok()?;
        let question = query.queries.first()?.clone();
        let mut reply = Message::new(
            query.metadata.id,
            MessageType::Response,
            query.metadata.op_code,
        );
        reply.metadata.truncation = truncated;
        reply.add_query(question.clone());
        if !truncated {
            reply.add_answer(Record::from_rdata(
                question.name().clone(),
                60,
                hickory_proto::rr::RData::TXT(
                    TXT::try_new(std::iter::once(value.as_bytes().to_vec())).ok()?,
                ),
            ));
        }
        reply.to_vec().ok()
    }

    /// A name server whose answers do not fit in UDP, so they can only be read over TCP.
    async fn tcp_only_answers(
        value: &'static str,
    ) -> Result<SocketAddr, Box<dyn std::error::Error>> {
        let udp = UdpSocket::bind("127.0.0.1:0").await?;
        let address = udp.local_addr()?;
        let tcp = TcpListener::bind(address).await?;
        tokio::spawn(async move {
            let mut buffer = vec![0; 4096];
            while let Ok((length, peer)) = udp.recv_from(&mut buffer).await {
                let Some(reply) = txt_reply(&buffer[..length], value, true) else {
                    continue;
                };
                if udp.send_to(&reply, peer).await.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            while let Ok((mut stream, _peer)) = tcp.accept().await {
                // Each message on a DNS TCP connection follows its length, RFC 1035 4.2.2.
                while let Ok(length) = stream.read_u16().await {
                    let mut query = vec![0; usize::from(length)];
                    if stream.read_exact(&mut query).await.is_err() {
                        break;
                    }
                    let Some(reply) = txt_reply(&query, value, false) else {
                        break;
                    };
                    let Ok(length) = u16::try_from(reply.len()) else {
                        break;
                    };
                    if stream.write_u16(length).await.is_err()
                        || stream.write_all(&reply).await.is_err()
                    {
                        break;
                    }
                }
            }
        });
        Ok(address)
    }

    #[tokio::test]
    async fn a_configured_name_server_is_asked_again_over_tcp_when_udp_truncates() -> TestResult {
        let server = tcp_only_answers("v=DKIM1; p=").await?;
        let records = HickoryDnsResolver::from_name_server(server)?
            .txt_records("haku-a._domainkey.example.test")
            .await?;
        assert_eq!(records, [[b"v=DKIM1; p=".to_vec()]]);
        Ok(())
    }

    #[tokio::test]
    async fn a_configured_name_server_returns_the_published_mx_hosts() -> TestResult {
        let server = recording_dns(
            ResponseCode::NoError,
            vec![
                RData::MX(MX::new(10, Name::from_ascii("mx.example.test.")?)),
                RData::MX(MX::new(20, Name::from_ascii("backup.example.test.")?)),
            ],
            Arc::default(),
        )
        .await?;
        let mut hosts = HickoryDnsResolver::from_name_server(server)?
            .mx_hosts("example.test")
            .await?;
        hosts.sort_unstable();
        assert_eq!(hosts, ["backup.example.test.", "mx.example.test."]);
        Ok(())
    }

    #[tokio::test]
    async fn mx_lookups_distinguish_missing_records_from_dns_failure() -> TestResult {
        for code in [ResponseCode::NoError, ResponseCode::NXDomain] {
            let server = recording_dns(code, Vec::new(), Arc::default()).await?;
            let hosts = HickoryDnsResolver::from_name_server(server)?
                .mx_hosts("example.test")
                .await?;
            assert_eq!(hosts, Vec::<String>::new());
        }

        let server = recording_dns(ResponseCode::ServFail, Vec::new(), Arc::default()).await?;
        let result = HickoryDnsResolver::from_name_server(server)?
            .mx_hosts("example.test")
            .await;
        assert!(result.is_err());
        Ok(())
    }

    #[tokio::test]
    async fn a_failed_lookup_keeps_its_cause() -> TestResult {
        let server = recording_dns(ResponseCode::ServFail, Vec::new(), Arc::default()).await?;
        let failed = HickoryDnsResolver::from_name_server(server)?
            .txt_records("haku-a._domainkey.example.test")
            .await;
        let Err(error) = failed else {
            return Err("a server failure must fail the lookup".into());
        };
        assert!(std::error::Error::source(&error).is_some());
        Ok(())
    }

    #[tokio::test]
    async fn a_lookup_asks_for_the_absolute_name_and_never_a_search_domain() -> TestResult {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let server = recording_dns(ResponseCode::NXDomain, Vec::new(), Arc::clone(&asked)).await?;
        let mut connection = ConnectionConfig::udp();
        connection.port = server.port();
        let config = ResolverConfig::from_parts(
            None,
            vec![Name::from_ascii("corp.test.")?],
            vec![NameServerConfig::new(server.ip(), true, vec![connection])],
        );
        // Container platforms often raise ndots, which puts the search domains first.
        let mut options = ResolverOpts::default();
        options.ndots = 5;
        let resolver = HickoryDnsResolver::build(config, options)?;

        let records = resolver
            .txt_records(&crate::dkim::record_name("haku-a", "example.test"))
            .await?;

        assert_eq!(records, Vec::<Vec<Vec<u8>>>::new());
        let asked = asked.lock().map_err(|_poisoned| "poisoned")?.clone();
        assert_eq!(asked, ["haku-a._domainkey.example.test."]);
        Ok(())
    }
}
