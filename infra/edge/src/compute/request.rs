//! The only way to send a request to Compute, which makes the sender name its kind.

use anyhow::Context as _;
use axum::http;
use haku_contract::REQUEST_ID_HEADER;
use haku_id::RequestId;
use reqwest::{
    Body, Client, Method, RequestBuilder, Response, Url,
    header::{AUTHORIZATION, HeaderValue},
    redirect, retry,
};
use secrecy::{ExposeSecret, SecretString};
use serde::Serialize;

use super::call::{CallFailure, CallKind};

/// Compute's address, Edge's secret for it and the connections every request shares.
#[derive(Clone, Debug)]
pub(super) struct ComputeClient {
    client: Client,
    url: Url,
    secret: SecretString,
}

/// A request that carries Edge's secret and its own Request ID.
///
/// It never gives out the HTTP request it holds, so it can only be sent as one of the kinds of
/// call, which decides its limits.
pub(super) struct ComputeRequest {
    request: RequestBuilder,
    id: RequestId,
}

impl ComputeClient {
    pub(super) fn new(url: Url, secret: SecretString) -> anyhow::Result<Self> {
        // A redirect would carry Edge's secret and people's credentials elsewhere, and a request
        // Compute may have received must not run twice.
        let client = Client::builder()
            .redirect(redirect::Policy::none())
            .retry(retry::never())
            .build()
            .context("cannot initialize the Compute client")?;
        Ok(Self {
            client,
            url,
            secret,
        })
    }

    pub(super) fn post(&self, route: &'static str) -> ComputeRequest {
        self.request(Method::POST, route, None)
    }

    pub(super) fn request(
        &self,
        method: Method,
        route: &'static str,
        query: Option<&str>,
    ) -> ComputeRequest {
        let mut url = self.url.clone();
        url.set_path(route);
        url.set_query(query);
        self.request_to(method, url)
    }

    /// A request to `route` followed by `rest`, which a client wrote.
    ///
    /// Setting a URL's path resolves its `.` and `..` segments, encoded ones too. It answers `None`
    /// when that leads out of `route`, because Compute trusts Edge's secret on its other routes.
    pub(super) fn request_within(
        &self,
        method: Method,
        route: &'static str,
        rest: &str,
        query: Option<&str>,
    ) -> Option<ComputeRequest> {
        let mut url = self.url.clone();
        url.set_path(&format!("{route}{rest}"));
        url.set_query(query);
        let within = url.path().strip_prefix(route)?;
        (within.is_empty() || within.starts_with('/')).then(|| self.request_to(method, url))
    }

    fn request_to(&self, method: Method, url: Url) -> ComputeRequest {
        let id = RequestId::generate();
        let authorization = format!("Bearer {}", self.secret.expose_secret());
        ComputeRequest {
            request: self
                .client
                .request(method, url)
                .header(AUTHORIZATION, authorization)
                .header(REQUEST_ID_HEADER, id.to_string()),
            id,
        }
    }
}

impl ComputeRequest {
    pub(super) fn id(&self) -> RequestId {
        self.id
    }

    pub(super) fn header<V>(self, name: &str, value: V) -> Self
    where
        HeaderValue: TryFrom<V>,
        <HeaderValue as TryFrom<V>>::Error: Into<http::Error>,
    {
        self.map(|request| request.header(name, value))
    }

    pub(super) fn json(self, body: &impl Serialize) -> Self {
        self.map(|request| request.json(body))
    }

    pub(super) fn body(self, body: impl Into<Body>) -> Self {
        self.map(|request| request.body(body))
    }

    fn map(self, change: impl FnOnce(RequestBuilder) -> RequestBuilder) -> Self {
        Self {
            request: change(self.request),
            id: self.id,
        }
    }

    /// Sends a call that has a total limit, which also covers reading the answer.
    pub(super) async fn send(self, kind: CallKind) -> Result<Response, CallFailure> {
        self.request
            .timeout(kind.total_limit())
            .send()
            .await
            .map_err(CallFailure::incomplete)
    }

    /// Sends a stream, which has no total limit. [`super::stream`] limits each wait for Compute.
    pub(super) async fn send_stream(self) -> Result<Response, CallFailure> {
        self.request.send().await.map_err(CallFailure::incomplete)
    }
}
