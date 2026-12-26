//! An adapter that trusts a test server's own certificate, for the tests of this and other crates.

use std::sync::Arc;

use rustls::{ClientConfig, RootCertStore, crypto::aws_lc_rs};
use tokio_rustls::TlsConnector;

use super::{ExternalSmtp, ExternalTls, SmtpCredentials, SmtpEndpoint};

impl ExternalSmtp {
    /// Creates an adapter that verifies certificates against explicit trust roots.
    ///
    /// # Panics
    ///
    /// Panics only if rustls's aws-lc-rs provider stops supporting rustls's
    /// safe default protocol versions, which would be a bug in rustls.
    #[must_use]
    pub fn with_roots(
        endpoint: SmtpEndpoint,
        mode: ExternalTls,
        credentials: SmtpCredentials,
        roots: RootCertStore,
    ) -> Self {
        let config = ClientConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .expect("aws-lc-rs's default provider supports rustls's safe default protocol versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        let connector = TlsConnector::from(Arc::new(config));
        Self {
            endpoint,
            mode,
            credentials,
            connector,
        }
    }
}
