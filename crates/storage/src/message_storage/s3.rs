//! S3-compatible Message Storage for native services.

use std::{
    collections::BTreeMap,
    ffi::OsString,
    io,
    sync::Arc,
    time::{Duration, SystemTime},
};

use bytes::Bytes;
use reqwest::{Client, Method, Response, StatusCode, Url};
use secrecy::SecretString;

use super::{InstanceId, MessageObjectKey};

mod signing;

/// The deadline includes backoff, response reads and duplicate verification.
const OPERATION_TIMEOUT: Duration = Duration::from_secs(30);

/// An individual request can time out while the operation still has retry time.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);

/// Maximum number of attempts for one HTTP request, including the first.
const REQUEST_ATTEMPTS: u32 = 4;

/// Initial upper bound for full-jitter exponential backoff.
const INITIAL_BACKOFF_MS: u32 = 100;

/// Maximum backoff between attempts.
const MAX_BACKOFF_MS: u32 = 500;

/// SHA-256 digest of the empty body used for GET and DELETE.
const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/// Minimum length of an S3 bucket name.
const MIN_BUCKET_NAME_LENGTH: usize = 3;

/// Maximum length of an S3 bucket name.
const MAX_BUCKET_NAME_LENGTH: usize = 63;

/// An S3 setting is missing or invalid, or the HTTP client could not be initialized.
#[derive(Debug, thiserror::Error)]
#[error(transparent)]
pub struct S3ConfigError(#[from] ConfigFailure);

#[derive(Debug, thiserror::Error)]
enum ConfigFailure {
    #[error("HAKU_S3_BUCKET is required when other S3 Message Storage settings are present.")]
    MissingBucket,
    #[error("{0} must be valid UTF-8.")]
    Encoding(&'static str),
    #[error("HAKU_S3_BUCKET must be a valid S3 bucket name.")]
    Bucket,
    #[error("HAKU_S3_REGION must be an S3 signing region.")]
    Region,
    #[error("HAKU_S3_ENDPOINT is required when HAKU_S3_REGION is auto.")]
    AutoEndpoint,
    #[error("HAKU_S3_ENDPOINT must be an HTTP(S) origin without credentials.")]
    Endpoint,
    #[error("{0} must contain a nonempty S3 Message Storage credential without whitespace.")]
    Credential(&'static str),
    #[error("Could not initialize the S3 Message Storage HTTP client.")]
    Client(#[source] reqwest::Error),
}

#[derive(Clone, Debug)]
pub(super) struct S3 {
    connection: Arc<Connection>,
    test_sends: bool,
}

#[derive(Debug)]
struct Connection {
    client: Client,
    endpoint: Url,
    bucket: BucketName,
    signer: signing::Signer,
    max_message_size: u64,
}

#[derive(Debug)]
struct BucketName(String);

impl BucketName {
    fn new(value: String) -> Result<Self, ConfigFailure> {
        if !(MIN_BUCKET_NAME_LENGTH..=MAX_BUCKET_NAME_LENGTH).contains(&value.len())
            || !value.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'-' | b'.')
            })
            || !value.starts_with(|c: char| c.is_ascii_alphanumeric())
            || !value.ends_with(|c: char| c.is_ascii_alphanumeric())
            || value.contains("..")
            || value.parse::<std::net::Ipv4Addr>().is_ok()
        {
            return Err(ConfigFailure::Bucket);
        }
        Ok(Self(value))
    }
}

#[derive(Debug)]
struct Region(String);

impl Region {
    fn new(value: Option<String>) -> Result<Self, ConfigFailure> {
        value
            .filter(|value| {
                !value.is_empty()
                    && value.bytes().all(|byte| {
                        byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'
                    })
            })
            .map(Self)
            .ok_or(ConfigFailure::Region)
    }

    fn endpoint(&self, setting: Option<String>) -> Result<Url, ConfigFailure> {
        let endpoint = match setting {
            Some(endpoint) => endpoint,
            None if self.0 == "auto" => return Err(ConfigFailure::AutoEndpoint),
            None => format!("https://s3.{}.amazonaws.com", self.0),
        };
        super::parse_http_origin(&endpoint).ok_or(ConfigFailure::Endpoint)
    }
}

impl S3 {
    pub(super) fn from_settings(
        settings: impl IntoIterator<Item = (OsString, OsString)>,
        now: fn() -> SystemTime,
        max_message_size: u64,
    ) -> Result<Option<Self>, S3ConfigError> {
        let mut settings: BTreeMap<_, _> = settings
            .into_iter()
            .filter(|(name, _)| name.as_encoded_bytes().starts_with(b"HAKU_S3_"))
            .collect();
        if settings.is_empty() {
            return Ok(None);
        }
        let mut setting = |name| {
            settings
                .remove(std::ffi::OsStr::new(name))
                .map(|value| {
                    value
                        .into_string()
                        .map_err(|_value| ConfigFailure::Encoding(name))
                })
                .transpose()
        };
        let mut build = || -> Result<Self, ConfigFailure> {
            let bucket = setting("HAKU_S3_BUCKET")?.ok_or(ConfigFailure::MissingBucket)?;
            let region = setting("HAKU_S3_REGION")?;
            let endpoint = setting("HAKU_S3_ENDPOINT")?;
            let access_key = setting("HAKU_S3_ACCESS_KEY_ID")?;
            let secret_key = setting("HAKU_S3_SECRET_ACCESS_KEY")?;
            let token = setting("HAKU_S3_SESSION_TOKEN")?;
            let bucket = BucketName::new(bucket)?;
            let region = Region::new(region)?;
            let endpoint = region.endpoint(endpoint)?;
            let signer = signing::Signer::new(
                region,
                credential(access_key, "HAKU_S3_ACCESS_KEY_ID")?,
                credential(secret_key, "HAKU_S3_SECRET_ACCESS_KEY")?,
                token
                    .map(|value| credential(Some(value), "HAKU_S3_SESSION_TOKEN"))
                    .transpose()?,
                now,
            );
            let client = Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .build()
                .map_err(|error| ConfigFailure::Client(error.without_url()))?;

            Ok(Self {
                connection: Arc::new(Connection {
                    client,
                    endpoint,
                    bucket,
                    signer,
                    max_message_size,
                }),
                test_sends: false,
            })
        };
        Ok(Some(build().map_err(S3ConfigError::from)?))
    }

    pub(super) fn test_sends(&self) -> Self {
        Self {
            connection: Arc::clone(&self.connection),
            test_sends: true,
        }
    }

    pub(super) async fn put(
        &self,
        instance: InstanceId,
        key: &MessageObjectKey,
        body: Bytes,
    ) -> io::Result<()> {
        within_deadline(async {
            let response = self.send(Method::PUT, instance, key, Some(body)).await?;
            match response.status() {
                StatusCode::OK => Ok(()),
                // An existing object is only reusable if it contains the expected bytes.
                StatusCode::PRECONDITION_FAILED => {
                    drop(response);
                    self.read(instance, key).await?;
                    Ok(())
                }
                status => Err(unexpected_status("PUT", status)),
            }
        })
        .await
    }

    pub(super) async fn get(
        &self,
        instance: InstanceId,
        key: &MessageObjectKey,
    ) -> io::Result<Vec<u8>> {
        within_deadline(self.read(instance, key)).await
    }

    async fn read(&self, instance: InstanceId, key: &MessageObjectKey) -> io::Result<Vec<u8>> {
        retry(|| self.read_once(instance, key)).await
    }

    async fn read_once(&self, instance: InstanceId, key: &MessageObjectKey) -> io::Result<Vec<u8>> {
        let mut response = self.send_once(Method::GET, instance, key, None).await?;
        if response.status() != StatusCode::OK {
            return Err(unexpected_status("GET", response.status()));
        }
        let limit = usize::try_from(self.connection.max_message_size).unwrap_or(usize::MAX);
        if response
            .content_length()
            .is_some_and(|length| length > limit as u64)
        {
            return Err(oversized());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
            let length = bytes.len().saturating_add(chunk.len());
            if length > limit {
                return Err(oversized());
            }
            if length > bytes.capacity() {
                let capacity = bytes.capacity().saturating_mul(2).max(length).min(limit);
                bytes
                    .try_reserve_exact(capacity - bytes.len())
                    .map_err(io::Error::other)?;
            }
            bytes.extend_from_slice(&chunk);
        }
        if MessageObjectKey::of(&bytes) != *key {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "S3 Message Storage returned a Message Object with an incorrect SHA-256 digest.",
            ));
        }
        Ok(bytes)
    }

    pub(super) async fn remove(
        &self,
        instance: InstanceId,
        key: &MessageObjectKey,
    ) -> io::Result<()> {
        let response = within_deadline(self.send(Method::DELETE, instance, key, None)).await?;
        match response.status() {
            StatusCode::NO_CONTENT | StatusCode::NOT_FOUND => Ok(()),
            status => Err(unexpected_status("DELETE", status)),
        }
    }

    async fn send(
        &self,
        method: Method,
        instance: InstanceId,
        key: &MessageObjectKey,
        body: Option<Bytes>,
    ) -> io::Result<Response> {
        retry(|| self.send_once(method.clone(), instance, key, body.clone())).await
    }

    async fn send_once(
        &self,
        method: Method,
        instance: InstanceId,
        key: &MessageObjectKey,
        body: Option<Bytes>,
    ) -> io::Result<Response> {
        let mut request = self.request(method.clone(), instance, key, body.is_some())?;
        if let Some(body) = body {
            request = request.body(body);
        }
        let response = request.send().await.map_err(transport_error)?;
        if retryable_status(response.status()) {
            return Err(unexpected_status(method.as_str(), response.status()));
        }
        Ok(response)
    }

    fn request(
        &self,
        method: Method,
        instance: InstanceId,
        key: &MessageObjectKey,
        create_once: bool,
    ) -> io::Result<reqwest::RequestBuilder> {
        let connection = &self.connection;
        let mut url = connection.endpoint.clone();
        let bucket = &connection.bucket.0;
        // The namespace is fixed and validated by the signer alongside the typed key and bucket.
        let path = if self.test_sends {
            let namespace = haku_contract::TEST_SEND_DIRECTORY;
            format!("/{bucket}/messages/{namespace}/{instance}/{key}")
        } else {
            format!("/{bucket}/messages/{instance}/{key}")
        };
        url.set_path(&path);
        let payload = if create_once {
            key.as_str()
        } else {
            EMPTY_SHA256
        };
        let headers = connection
            .signer
            .headers(&method, &url, payload, create_once)?;
        Ok(connection.client.request(method, url).headers(headers))
    }
}

async fn retry<T, F: Future<Output = io::Result<T>>>(
    mut operation: impl FnMut() -> F,
) -> io::Result<T> {
    let mut attempt = 0;
    loop {
        match operation().await {
            Err(error)
                if attempt + 1 < REQUEST_ATTEMPTS
                    && matches!(
                        error.kind(),
                        io::ErrorKind::TimedOut
                            | io::ErrorKind::WouldBlock
                            | io::ErrorKind::ConnectionAborted
                    ) => {}
            result => return result,
        }
        tokio::time::sleep(backoff(attempt)?).await;
        attempt += 1;
    }
}

async fn within_deadline<T>(operation: impl Future<Output = io::Result<T>>) -> io::Result<T> {
    tokio::time::timeout(OPERATION_TIMEOUT, operation)
        .await
        .map_err(|cause| io::Error::new(io::ErrorKind::TimedOut, cause))?
}

fn backoff(attempt: u32) -> io::Result<Duration> {
    let ceiling = (INITIAL_BACKOFF_MS << attempt).min(MAX_BACKOFF_MS);
    let mut random = [0; 4];
    getrandom::fill(&mut random).map_err(|cause| {
        io::Error::other(format!(
            "Could not generate S3 Message Storage retry jitter: {cause}"
        ))
    })?;
    Ok(Duration::from_millis(u64::from(
        u32::from_ne_bytes(random) % (ceiling + 1),
    )))
}

fn credential(value: Option<String>, name: &'static str) -> Result<SecretString, ConfigFailure> {
    value
        .filter(|value| !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_graphic()))
        .map(SecretString::from)
        .ok_or(ConfigFailure::Credential(name))
}

fn transport_error(error: reqwest::Error) -> io::Error {
    let kind = if error.is_timeout() {
        io::ErrorKind::TimedOut
    } else if error.is_connect() || error.is_request() || error.is_body() {
        io::ErrorKind::ConnectionAborted
    } else {
        io::ErrorKind::Other
    };
    io::Error::new(kind, error.without_url())
}

fn retryable_status(status: StatusCode) -> bool {
    matches!(status, StatusCode::CONFLICT | StatusCode::TOO_MANY_REQUESTS)
        || status.is_server_error()
}

fn unexpected_status(operation: &str, status: StatusCode) -> io::Error {
    let kind = match status {
        StatusCode::NOT_FOUND => io::ErrorKind::NotFound,
        StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED => io::ErrorKind::PermissionDenied,
        status if retryable_status(status) => io::ErrorKind::WouldBlock,
        _ => io::ErrorKind::Other,
    };
    // Provider error bodies can include object names, headers and credentials.
    io::Error::new(
        kind,
        format!(
            "S3 Message Storage {operation} returned HTTP {}.",
            status.as_u16()
        ),
    )
}

fn oversized() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "S3 Message Storage returned a Message Object exceeding the configured byte limit.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    fn configure(settings: &[(&str, &str)]) -> Result<Option<S3>, S3ConfigError> {
        S3::from_settings(
            settings
                .iter()
                .map(|&(name, value)| (name.into(), value.into())),
            || SystemTime::UNIX_EPOCH,
            16,
        )
    }

    #[test]
    fn partial_s3_settings_prevent_filesystem_fallback() -> Result<(), S3ConfigError> {
        assert!(configure(&[])?.is_none());
        for key in [
            "HAKU_S3_REGION",
            "HAKU_S3_ENDPOINT",
            "HAKU_S3_ACCESS_KEY_ID",
            "HAKU_S3_SECRET_ACCESS_KEY",
            "HAKU_S3_SESSION_TOKEN",
            "HAKU_S3_UNKNOWN_SETTING",
        ] {
            let error =
                configure(&[(key, "")]).expect_err("even an empty S3 setting requires a bucket");
            assert!(error.to_string().contains("HAKU_S3_BUCKET is required"));
        }
        Ok(())
    }

    #[test]
    fn invalid_startup_settings_never_echo_values() {
        let settings = [
            ("HAKU_S3_BUCKET", "test-bucket"),
            ("HAKU_S3_REGION", "auto"),
        ];
        let error = configure(&settings).expect_err("auto requires an explicit endpoint");
        assert!(error.to_string().contains("HAKU_S3_ENDPOINT is required"));
        let mut settings = settings.to_vec();
        settings.push(("HAKU_S3_ENDPOINT", "http://secret:test@example.test"));
        let error = configure(&settings).expect_err("endpoint credentials are forbidden");
        assert!(error.to_string().contains("without credentials"));
        assert!(!error.to_string().contains("secret"));

        settings[2].1 = "http://example.test";
        settings.push(("HAKU_S3_ACCESS_KEY_ID", "secret with spaces"));
        let error = configure(&settings).expect_err("credential whitespace is forbidden");
        assert!(
            error
                .to_string()
                .contains("HAKU_S3_ACCESS_KEY_ID must contain")
        );
        assert!(!error.to_string().contains("secret with spaces"));
    }

    #[test]
    fn validated_bucket_and_region_reject_invalid_values() {
        for bucket in [
            "ab",
            &"a".repeat(64),
            "bad+bucket",
            "bad..bucket",
            "127.0.0.1",
        ] {
            assert!(BucketName::new(bucket.into()).is_err());
        }
        for bucket in ["abc", &"a".repeat(63), "valid.bucket-1"] {
            assert!(BucketName::new(bucket.into()).is_ok());
        }
        for region in ["", "US", "us/east", "us east"] {
            assert!(Region::new(Some(region.into())).is_err());
        }
    }

    #[tokio::test(start_paused = true)]
    async fn operation_deadline_interrupts_request_and_backoff() {
        let start = tokio::time::Instant::now();
        let error = within_deadline(retry(|| async {
            tokio::time::sleep(REQUEST_TIMEOUT).await;
            Err::<(), _>(io::Error::from(io::ErrorKind::ConnectionAborted))
        }))
        .await
        .expect_err("the total deadline must interrupt the fourth attempt");
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
        assert_eq!(start.elapsed(), OPERATION_TIMEOUT);
    }

    #[test]
    fn client_configuration_preserves_the_reqwest_source() {
        let cause = Client::builder()
            .user_agent("invalid\n")
            .build()
            .expect_err("an invalid HTTP header prevents client initialization");
        let error = S3ConfigError::from(ConfigFailure::Client(cause.without_url()));
        assert!(
            error
                .source()
                .is_some_and(<dyn Error>::is::<reqwest::Error>)
        );
        assert!(!error.to_string().contains("invalid"));
    }
}
