//! Native S3 requests for content-addressed Message Objects.

use std::{
    io,
    sync::Arc,
    time::{Duration, SystemTime},
};

use bytes::Bytes;
use reqwest::{Client, Method, Response, StatusCode, Url};
use secrecy::SecretString;

use super::{InstanceId, MessageObjectKey};

mod signing;

/// The request deadline bounds the time a stalled object store can hold an operation.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// S3 asks clients to retry a conditional write after a conflicting operation.
const PUT_ATTEMPTS: usize = 3;

const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/// An S3 setting is missing or invalid, or the HTTPS client could not be initialized.
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct S3ConfigError(&'static str);

#[derive(Clone, Debug)]
pub(super) struct S3 {
    connection: Arc<Connection>,
    prefix: String,
}

#[derive(Debug)]
struct Connection {
    client: Client,
    endpoint: Url,
    bucket: String,
    signer: signing::Signer,
}

impl S3 {
    pub(super) fn from_settings<E: From<S3ConfigError>>(
        setting: impl Fn(&str) -> Result<Option<String>, E>,
        now: fn() -> SystemTime,
    ) -> Result<Option<Self>, E> {
        let Some(bucket) = setting("HAKU_S3_BUCKET")? else {
            return Ok(None);
        };
        if !(3..=63).contains(&bucket.len())
            || !bucket.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'-' | b'.')
            })
            || !bucket.starts_with(|c: char| c.is_ascii_alphanumeric())
            || !bucket.ends_with(|c: char| c.is_ascii_alphanumeric())
            || bucket.contains("..")
        {
            return Err(S3ConfigError("HAKU_S3_BUCKET must be an S3 bucket name").into());
        }

        let region = setting("HAKU_S3_REGION")?
            .filter(|value| {
                !value.is_empty()
                    && value.bytes().all(|byte| {
                        byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'
                    })
            })
            .ok_or(S3ConfigError("HAKU_S3_REGION must be an S3 signing region"))?;
        let endpoint = setting("HAKU_S3_ENDPOINT")?
            .unwrap_or_else(|| format!("https://s3.{region}.amazonaws.com"));
        let endpoint = endpoint_url(&endpoint)?;
        let signer = signing::Signer::new(
            region,
            credential(setting("HAKU_S3_ACCESS_KEY_ID")?, "HAKU_S3_ACCESS_KEY_ID")?,
            credential(
                setting("HAKU_S3_SECRET_ACCESS_KEY")?,
                "HAKU_S3_SECRET_ACCESS_KEY",
            )?,
            setting("HAKU_S3_SESSION_TOKEN")?
                .map(|value| credential(Some(value), "HAKU_S3_SESSION_TOKEN"))
                .transpose()?,
            now,
        );
        let client = Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .build()
            .map_err(|_error| {
                S3ConfigError("cannot initialize the HAKU_S3_ENDPOINT HTTP client")
            })?;

        Ok(Some(Self {
            connection: Arc::new(Connection {
                client,
                endpoint,
                bucket,
                signer,
            }),
            prefix: "messages".to_owned(),
        }))
    }

    pub(super) fn in_namespace(&self, namespace: &str) -> Self {
        Self {
            connection: Arc::clone(&self.connection),
            prefix: format!("{}/{namespace}", self.prefix),
        }
    }

    pub(super) async fn put(
        &self,
        instance: InstanceId,
        key: &MessageObjectKey,
        bytes: &[u8],
    ) -> io::Result<()> {
        let body = Bytes::copy_from_slice(bytes);
        let upload = || async {
            self.request(Method::PUT, instance, key, key.as_str(), true)?
                .body(body.clone())
                .send()
                .await
                .map_err(transport_error)
        };
        let mut response = upload().await?;
        for _ in 1..PUT_ATTEMPTS {
            if response.status() != StatusCode::CONFLICT {
                break;
            }
            response = upload().await?;
        }
        match response.status() {
            StatusCode::OK => Ok(()),
            // An existing object is only reusable if it contains the expected bytes.
            StatusCode::PRECONDITION_FAILED => {
                self.get(instance, key).await?;
                Ok(())
            }
            status => Err(unexpected_status("PUT", status)),
        }
    }

    pub(super) async fn get(
        &self,
        instance: InstanceId,
        key: &MessageObjectKey,
    ) -> io::Result<Vec<u8>> {
        let response = self.send(Method::GET, instance, key).await?;
        if response.status() != StatusCode::OK {
            return Err(unexpected_status("GET", response.status()));
        }
        let bytes = response.bytes().await.map_err(transport_error)?;
        if MessageObjectKey::of(&bytes) != *key {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "S3 Message Object SHA-256 mismatch",
            ));
        }
        Ok(bytes.into())
    }

    pub(super) async fn remove(
        &self,
        instance: InstanceId,
        key: &MessageObjectKey,
    ) -> io::Result<()> {
        let response = self.send(Method::DELETE, instance, key).await?;
        match response.status() {
            StatusCode::NO_CONTENT => Ok(()),
            status => Err(unexpected_status("DELETE", status)),
        }
    }

    async fn send(
        &self,
        method: Method,
        instance: InstanceId,
        key: &MessageObjectKey,
    ) -> io::Result<Response> {
        self.request(method, instance, key, EMPTY_SHA256, false)?
            .send()
            .await
            .map_err(transport_error)
    }

    fn request(
        &self,
        method: Method,
        instance: InstanceId,
        key: &MessageObjectKey,
        payload: &str,
        create_once: bool,
    ) -> io::Result<reqwest::RequestBuilder> {
        let connection = &self.connection;
        let mut url = connection.endpoint.clone();
        // These path segments contain only URI-unreserved characters.
        url.set_path(&format!(
            "/{}/{}/{instance}/{key}",
            connection.bucket, self.prefix
        ));
        let headers = connection
            .signer
            .headers(&method, &url, payload, create_once)?;
        Ok(connection.client.request(method, url).headers(headers))
    }
}

fn endpoint_url(value: &str) -> Result<Url, S3ConfigError> {
    Url::parse(value)
        .ok()
        .filter(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.host().is_some()
                && url.username().is_empty()
                && url.password().is_none()
                && url.path() == "/"
                && url.query().is_none()
                && url.fragment().is_none()
        })
        .ok_or(S3ConfigError(
            "HAKU_S3_ENDPOINT must be an HTTP(S) origin without credentials",
        ))
}

fn credential(value: Option<String>, name: &'static str) -> Result<SecretString, S3ConfigError> {
    value
        .filter(|value| !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_graphic()))
        .map(SecretString::from)
        .ok_or(S3ConfigError(name))
}

fn transport_error(error: reqwest::Error) -> io::Error {
    io::Error::other(error.without_url())
}

fn unexpected_status(operation: &str, status: StatusCode) -> io::Error {
    let kind = match status {
        StatusCode::NOT_FOUND => io::ErrorKind::NotFound,
        StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED => io::ErrorKind::PermissionDenied,
        _ => io::ErrorKind::Other,
    };
    // Provider error bodies can include object names, headers and credentials.
    io::Error::new(
        kind,
        format!("S3 {operation} returned HTTP {}", status.as_u16()),
    )
}
