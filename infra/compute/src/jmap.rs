//! Edge's JMAP operations: the session, API requests and blob downloads.
//!
//! Edge passes each client request whole, with the client's `Authorization`
//! value in [`MAIL_AUTHORIZATION_HEADER`]. Compute signs the client in with
//! HTTP Basic and the mail account's credentials, then executes the request
//! against that mail account's instance only.

mod concurrency;
mod events;
mod methods;

pub(crate) use concurrency::ConcurrencyLimits;
pub(crate) use events::event_source;

use std::sync::Arc;

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{FromRequestParts, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
};
use base64::Engine;
use haku_contract::{JMAP_BASIC_CHALLENGE, JMAP_ORIGIN_HEADER, MAIL_AUTHORIZATION_HEADER};
use haku_core::storage_quota::StorageQuotaScope;
use haku_protocol::jmap::{
    Limits,
    email::{part_content, split_blob_id},
    request::{RequestError, parse_request},
    session::Session,
    set::SetError,
};
use haku_storage::{MessageObjectKey, NewUpload};
use http_body_util::LengthLimitError;
use secrecy::SecretString;
use serde::Deserialize;

use crate::{
    Compute, internal_error, internal_error_caused_by,
    sign_in::{RecentChecks, SignIn, SignInCaller, SignedIn},
};

/// The limits Compute enforces and the session advertises.
pub(crate) const LIMITS: Limits = Limits::DEFAULT;

impl FromRequestParts<Arc<Compute>> for SignedIn {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        compute: &Arc<Compute>,
    ) -> Result<Self, Self::Rejection> {
        sign_in(compute, &parts.headers).await
    }
}

pub(crate) async fn session(
    State(compute): State<Arc<Compute>>,
    headers: HeaderMap,
) -> Result<Response, Response> {
    let signed_in = sign_in(&compute, &headers).await?;
    let origin = headers
        .get(JMAP_ORIGIN_HEADER)
        .and_then(|origin| origin.to_str().ok())
        .ok_or_else(|| StatusCode::BAD_REQUEST.into_response())?;
    let session = Session {
        origin,
        username: signed_in.address.as_str(),
        account_id: &signed_in.mail_account_id.to_string(),
        limits: &LIMITS,
    };
    Ok(no_store(Json(session.to_json()).into_response()))
}

pub(crate) async fn api(
    State(compute): State<Arc<Compute>>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Response> {
    let signed_in = sign_in(&compute, &headers).await?;
    api_for(&compute, &signed_in, &headers, body).await
}

async fn api_for(
    compute: &Compute,
    signed_in: &SignedIn,
    headers: &HeaderMap,
    body: Body,
) -> Result<Response, Response> {
    let _permit = compute
        .jmap_concurrency
        .acquire_request(signed_in.instance_id, &signed_in.mail_account_id)
        .ok_or_else(|| {
            limit_exceeded(
                StatusCode::TOO_MANY_REQUESTS,
                "maxConcurrentRequests",
                "the request exceeds the server's maxConcurrentRequests limit",
            )
        })?;
    // Requiring JSON makes a cross-origin request preflight, so a page on
    // another origin cannot use a browser's remembered Basic credentials.
    let is_json = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_some_and(|media_type| media_type.trim().eq_ignore_ascii_case("application/json"));
    if !is_json {
        return Ok(problem_response(
            StatusCode::BAD_REQUEST,
            RequestError::NotJson.problem(),
        ));
    }
    if declared_content_length(headers).is_some_and(|len| len > LIMITS.max_size_request) {
        return Ok(problem_response(
            StatusCode::BAD_REQUEST,
            RequestError::Limit("maxSizeRequest").problem(),
        ));
    }
    let limit = usize::try_from(LIMITS.max_size_request).unwrap_or(usize::MAX);
    let bytes = to_bytes(body, limit.saturating_add(1))
        .await
        .map_err(|body_error| body_read_error(&body_error))?;
    let request = match parse_request(&bytes, &LIMITS) {
        Ok(request) => request,
        Err(error) => return Ok(problem_response(StatusCode::BAD_REQUEST, error.problem())),
    };
    let mail = methods::Reader {
        compute: Some(compute),
        databases: &compute.databases,
        message_storage: &compute.message_storage,
        storage_quotas: &compute.storage_quotas,
        registry: Some(&compute.registry),
        instance_id: signed_in.instance_id,
        mail_account_id: &signed_in.mail_account_id,
        limits: &LIMITS,
    };
    let session_state = Session {
        origin: "",
        username: signed_in.address.as_str(),
        account_id: &signed_in.mail_account_id.to_string(),
        limits: &LIMITS,
    }
    .state();
    let response = methods::execute(&mail, request, session_state).await;
    Ok(no_store(Json(response).into_response()))
}

/// The media type the client wants the blob served as (RFC 8620 section 6.2).
#[derive(Debug, Deserialize)]
pub(crate) struct DownloadQuery {
    #[serde(rename = "type")]
    media_type: Option<String>,
}

pub(crate) async fn download(
    State(compute): State<Arc<Compute>>,
    Path((account_id, blob_id, name)): Path<(String, String, String)>,
    Query(query): Query<DownloadQuery>,
    headers: HeaderMap,
) -> Result<Response, Response> {
    let signed_in = sign_in(&compute, &headers).await?;
    let not_found = || StatusCode::NOT_FOUND.into_response();
    if account_id != signed_in.mail_account_id.to_string() {
        return Err(not_found());
    }
    let (message_blob, part) = split_blob_id(&blob_id);
    let key: MessageObjectKey = message_blob.parse().map_err(|_invalid_key| not_found())?;
    let owned = if part.is_some() {
        compute
            .databases
            .mail_account_has_message_object(
                signed_in.instance_id,
                &signed_in.mail_account_id,
                &key,
            )
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot look up a blob", cause).into_response()
            })?
    } else {
        let now = crate::delivery::received_at().ok_or_else(|| {
            internal_error("system clock is before the Unix epoch").into_response()
        })?;
        compute
            .databases
            .mail_account_has_blob(signed_in.instance_id, &signed_in.mail_account_id, &key, now)
            .await
            .map_err(|cause| {
                internal_error_caused_by("cannot look up a blob", cause).into_response()
            })?
    };
    if !owned {
        return Err(not_found());
    }
    let message = compute
        .message_storage
        .get(signed_in.instance_id, &key)
        .await
        .map_err(|cause| {
            internal_error_caused_by("cannot read a message object", cause).into_response()
        })?;
    let content = match part {
        Some(part) => part_content(&message, part).ok_or_else(not_found)?,
        None => message,
    };
    let media_type = query
        .media_type
        .as_deref()
        .and_then(|media_type| HeaderValue::from_str(media_type).ok())
        .unwrap_or_else(|| HeaderValue::from_static("application/octet-stream"));
    let mut response = content.into_response();
    let response_headers = response.headers_mut();
    response_headers.insert(header::CONTENT_TYPE, media_type);
    if let Ok(disposition) = HeaderValue::from_str(&attachment_disposition(&name)) {
        response_headers.insert(header::CONTENT_DISPOSITION, disposition);
    }
    // A blob ID always names the same bytes (RFC 8620 section 6).
    response_headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, immutable, max-age=31536000"),
    );
    Ok(response)
}

pub(crate) async fn upload(
    State(compute): State<Arc<Compute>>,
    Path(account_id): Path<String>,
    signed_in: SignedIn,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Response> {
    if account_id != signed_in.mail_account_id.to_string() {
        return Err(StatusCode::NOT_FOUND.into_response());
    }
    let _permit = compute
        .jmap_concurrency
        .acquire_upload(signed_in.instance_id, &signed_in.mail_account_id)
        .ok_or_else(|| {
            limit_exceeded(
                StatusCode::TOO_MANY_REQUESTS,
                "maxConcurrentUpload",
                "the upload exceeds the server's maxConcurrentUpload limit",
            )
        })?;
    if declared_content_length(&headers).is_some_and(|len| len > LIMITS.max_size_upload) {
        return Err(upload_too_large());
    }
    let limit = usize::try_from(LIMITS.max_size_upload).unwrap_or(usize::MAX);
    let bytes = to_bytes(body, limit.saturating_add(1))
        .await
        .map_err(|_body_error| StatusCode::BAD_REQUEST.into_response())?;
    let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    if size > LIMITS.max_size_upload {
        return Err(upload_too_large());
    }
    let storage_limits = compute
        .storage_quotas
        .limits(signed_in.instance_id, &signed_in.address)
        .await
        .map_err(IntoResponse::into_response)?;
    let media_type = upload_media_type(&headers);
    let key = MessageObjectKey::of(&bytes);
    let uploaded_at = crate::delivery::received_at()
        .ok_or_else(|| internal_error("system clock is before the Unix epoch").into_response())?;
    if let Some(scope) = compute
        .databases
        .check_upload_storage(
            signed_in.instance_id,
            &signed_in.mail_account_id,
            &key,
            size,
            storage_limits,
            uploaded_at,
        )
        .await
        .map_err(|cause| {
            internal_error_caused_by("cannot check storage limits", cause).into_response()
        })?
    {
        return Err(upload_over_quota(scope));
    }
    compute
        .message_storage
        .put(signed_in.instance_id, &bytes)
        .await
        .map_err(|cause| {
            internal_error_caused_by("cannot store uploaded blob", cause).into_response()
        })?;
    compute
        .databases
        .record_upload(
            signed_in.instance_id,
            &signed_in.mail_account_id,
            NewUpload {
                blob_id: &key,
                size,
                media_type,
                uploaded_at,
            },
            storage_limits,
        )
        .await
        .map_err(|cause| {
            if let Some(scope) = cause.storage_quota_scope() {
                return upload_over_quota(scope);
            }
            internal_error_caused_by("cannot record uploaded blob", cause).into_response()
        })?;
    let response = (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "accountId": signed_in.mail_account_id,
            "blobId": key.as_str(),
            "type": media_type,
            "size": size,
        })),
    )
        .into_response();
    Ok(no_store(response))
}

fn declared_content_length(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(header::CONTENT_LENGTH)?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()
}

fn upload_media_type(headers: &HeaderMap) -> &str {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("application/octet-stream")
}

fn problem_response(status: StatusCode, problem: serde_json::Value) -> Response {
    let mut response = (status, Json(problem)).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/problem+json"),
    );
    response
}

/// Maps a failed request body read to its response.
///
/// A body longer than the limit gets the same `maxSizeRequest` problem as a declared
/// oversize one. Any other read failure is logged server-side and answered without detail.
fn body_read_error(body_error: &axum::Error) -> Response {
    let exceeds_limit = std::error::Error::source(body_error)
        .is_some_and(<dyn std::error::Error>::is::<LengthLimitError>);
    if exceeds_limit {
        return limit_exceeded(
            StatusCode::BAD_REQUEST,
            "maxSizeRequest",
            "the request exceeds the server's maxSizeRequest limit",
        );
    }
    tracing::warn!(event = "jmap.body_unreadable", error = %body_error, "JMAP request body could not be read");
    StatusCode::BAD_REQUEST.into_response()
}

fn limit_exceeded(status: StatusCode, limit: &'static str, detail: &'static str) -> Response {
    problem_response(
        status,
        serde_json::json!({
            "type": "urn:ietf:params:jmap:error:limit",
            "status": status.as_u16(),
            "detail": detail,
            "limit": limit,
        }),
    )
}

fn upload_over_quota(scope: StorageQuotaScope) -> Response {
    let status = StatusCode::INSUFFICIENT_STORAGE;
    let error = over_quota(scope);
    problem_response(
        status,
        serde_json::json!({
            "type": format!("urn:ietf:params:jmap:error:{}", error.kind),
            "status": status.as_u16(),
            "detail": error.description,
        }),
    )
}

fn upload_too_large() -> Response {
    limit_exceeded(
        StatusCode::PAYLOAD_TOO_LARGE,
        "maxSizeUpload",
        "the upload exceeds the server's maxSizeUpload limit",
    )
}

/// A `Content-Disposition` naming the file, with RFC 8187 encoding for any non-ASCII name.
fn attachment_disposition(name: &str) -> String {
    let fallback: String = name
        .chars()
        .map(|character| {
            if character.is_ascii_graphic() && character != '"' && character != '\\'
                || character == ' '
            {
                character
            } else {
                '_'
            }
        })
        .collect();
    let mut encoded = String::new();
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            const HEX: &[u8; 16] = b"0123456789ABCDEF";
            encoded.push('%');
            encoded.push(char::from(HEX[usize::from(byte >> 4)]));
            encoded.push(char::from(HEX[usize::from(byte & 0xf)]));
        }
    }
    format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn unauthorized() -> Response {
    let mut response = StatusCode::UNAUTHORIZED.into_response();
    response.headers_mut().insert(
        header::WWW_AUTHENTICATE,
        HeaderValue::from_static(JMAP_BASIC_CHALLENGE),
    );
    response
}

/// Signs the client in with the Basic credentials Edge passed along.
///
/// JMAP signs in on every request, so a recent check is reused.
async fn sign_in(compute: &Compute, headers: &HeaderMap) -> Result<SignedIn, Response> {
    let (username, password) = basic_credentials(headers).ok_or_else(unauthorized)?;
    match compute
        .sign_in(&username, password, SignInCaller::Jmap, RecentChecks::Reuse)
        .await
    {
        SignIn::SignedIn(signed_in) => Ok(signed_in),
        SignIn::Refused => Err(unauthorized()),
        SignIn::NotChecked => Err(StatusCode::INTERNAL_SERVER_ERROR.into_response()),
    }
}

/// Reads `Basic` credentials (RFC 7617): the username as the client sent it, and the password.
fn basic_credentials(headers: &HeaderMap) -> Option<(String, SecretString)> {
    let value = headers.get(MAIL_AUTHORIZATION_HEADER)?.to_str().ok()?;
    let (scheme, encoded) = value.trim().split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("basic") {
        return None;
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .ok()?;
    let decoded = String::from_utf8(decoded).ok()?;
    let (username, password) = decoded.split_once(':')?;
    Some((username.to_owned(), SecretString::from(password.to_owned())))
}

fn over_quota(scope: StorageQuotaScope) -> SetError {
    SetError::over_quota(scope.to_string())
}

#[cfg(test)]
mod tests {
    use std::{io, sync::Arc};

    use anyhow::Context;
    use axum::{
        body::{Body, Bytes, to_bytes},
        extract::{Path, State},
        http::{HeaderMap, HeaderValue, StatusCode, header},
        response::Response,
    };
    use base64::Engine as _;
    use haku_contract::{JMAP_ORIGIN_HEADER, MAIL_AUTHORIZATION_HEADER};
    use haku_core::email_address::EmailAddress;
    use haku_id::InstanceId;
    use haku_storage::{InstanceDatabases, MessageStorage};
    use serde_json::Value;
    use sqlx::postgres::PgPoolOptions;
    use tokio::sync::{broadcast, mpsc, oneshot};

    use super::{
        ConcurrencyLimits, LIMITS, SignedIn, api_for, attachment_disposition, session, upload,
    };
    use crate::{
        Compute,
        sign_in::tests::{
            Logs, PASSWORD, add_mail_account, hash, sign_in_compute, unreachable_registry,
            unrouted_compute,
        },
    };

    type BodySender = mpsc::Sender<io::Result<Bytes>>;

    struct TestHarness {
        _dir: tempfile::TempDir,
        compute: Arc<Compute>,
        mail_account_one: SignedIn,
        mail_account_two: SignedIn,
        other_instance: SignedIn,
    }

    impl TestHarness {
        async fn new() -> anyhow::Result<Self> {
            let dir = tempfile::tempdir()?;
            let databases = InstanceDatabases::new(dir.path().join("instances"));
            tokio::fs::create_dir_all(dir.path().join("instances")).await?;
            let message_storage = MessageStorage::new(dir.path().join("messages"));
            let inst1 = InstanceId::from_u128(101);
            let inst2 = InstanceId::from_u128(202);
            let mail_account_one =
                create_mail_account(&databases, inst1, "one@example.test").await?;
            let mail_account_two =
                create_mail_account(&databases, inst1, "two@example.test").await?;
            let other_instance = create_mail_account(&databases, inst2, "one@other.test").await?;
            let registry =
                PgPoolOptions::new().connect_lazy("postgres://postgres@127.0.0.1:1/haku")?;
            let (mail_changes, _) = broadcast::channel(8);
            let compute = Arc::new(Compute {
                sending_limits: haku_storage::SendingLimits::default(),
                submission_retention: crate::config::DEFAULT_SUBMISSION_RETENTION,
                outbox: crate::outbox::OutboxPublisher::default(),
                credential_cache: crate::sign_in::CredentialCache::new(
                    &[0; crate::sign_in::CREDENTIAL_CACHE_KEY_LENGTH],
                ),
                routing_revision: tokio::sync::watch::channel(uuid::Uuid::nil()).0,
                storage_quotas: crate::storage_quotas::StorageQuotaLookup::in_memory(),
                registry,
                mail_changes,
                databases,
                message_storage,
                test_message_storage: MessageStorage::new(dir.path().join("test-sends")),
                max_message_size: 1024 * 1024,
                stand_in_password_hash: "stand-in".to_owned(),
                authenticator: haku_auth::Authenticator::from_system()?,
                dkim: crate::dkim::unconfigured(),
                jmap_concurrency: ConcurrencyLimits::new(&LIMITS),
            });
            Ok(Self {
                _dir: dir,
                compute,
                mail_account_one,
                mail_account_two,
                other_instance,
            })
        }
    }

    async fn create_mail_account(
        databases: &InstanceDatabases,
        instance_id: InstanceId,
        raw_address: &str,
    ) -> anyhow::Result<SignedIn> {
        let address: EmailAddress = raw_address.parse()?;
        databases
            .provision_mail_account(
                instance_id,
                None,
                &address,
                "hash",
                haku_storage::ExistingPassword::Keep,
            )
            .await?;
        let credential = databases
            .mail_account_credential(instance_id, &address)
            .await?
            .context("created mail account exists")?;
        Ok(SignedIn {
            instance_id,
            mail_account_id: credential.id,
            address,
        })
    }

    fn json_headers() -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers
    }

    fn waiting_body() -> (oneshot::Receiver<()>, BodySender, Body) {
        let (started_tx, started_rx) = oneshot::channel();
        let (sender, receiver) = mpsc::channel(4);
        let stream = futures_util::stream::unfold(
            (Some(started_tx), receiver),
            |(mut started_tx, mut receiver)| async move {
                if let Some(tx) = started_tx.take() {
                    let _sent = tx.send(());
                }
                let item = receiver.recv().await?;
                Some((item, (None, receiver)))
            },
        );
        (started_rx, sender, Body::from_stream(stream))
    }

    fn spawn_api(
        compute: &Arc<Compute>,
        signed_in: &SignedIn,
        body: Body,
    ) -> tokio::task::JoinHandle<Result<Response, Response>> {
        let compute = Arc::clone(compute);
        let signed_in = signed_in.clone();
        tokio::spawn(async move { api_for(&compute, &signed_in, &json_headers(), body).await })
    }

    fn spawn_upload(
        compute: &Arc<Compute>,
        signed_in: &SignedIn,
        body: Body,
    ) -> tokio::task::JoinHandle<Result<Response, Response>> {
        let compute = Arc::clone(compute);
        let signed_in = signed_in.clone();
        let account_id = signed_in.mail_account_id.to_string();
        tokio::spawn(async move {
            upload(
                State(compute),
                Path(account_id),
                signed_in,
                HeaderMap::new(),
                body,
            )
            .await
        })
    }

    fn unwrap_response(result: Result<Response, Response>) -> Response {
        match result {
            Ok(response) | Err(response) => response,
        }
    }

    async fn read_json_response(
        result: Result<Response, Response>,
    ) -> anyhow::Result<(StatusCode, Option<String>, Value)> {
        let response = unwrap_response(result);
        let status = response.status();
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(ToOwned::to_owned);
        let body = to_bytes(response.into_body(), 64 * 1024).await?;
        let json = serde_json::from_slice(&body)?;
        Ok((status, content_type, json))
    }

    async fn finish_api_echo(
        sender: BodySender,
        handle: tokio::task::JoinHandle<Result<Response, Response>>,
    ) -> anyhow::Result<()> {
        let payload = br#"{"using":["urn:ietf:params:jmap:core"],"methodCalls":[["Core/echo",{"ok":true},"c1"]]}"#;
        sender
            .send(Ok(Bytes::from_static(payload)))
            .await
            .map_err(|_closed| anyhow::anyhow!("body receiver closed"))?;
        drop(sender);
        let (status, _, body) = read_json_response(handle.await?).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["methodResponses"][0][0], "Core/echo");
        Ok(())
    }

    async fn finish_upload_ok(
        sender: BodySender,
        handle: tokio::task::JoinHandle<Result<Response, Response>>,
    ) -> anyhow::Result<()> {
        sender
            .send(Ok(Bytes::from_static(b"hello blob")))
            .await
            .map_err(|_closed| anyhow::anyhow!("body receiver closed"))?;
        drop(sender);
        let (status, _, body) = read_json_response(handle.await?).await?;
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(body["size"], 10);
        Ok(())
    }

    fn assert_concurrency_limit(
        status: StatusCode,
        content_type: Option<&str>,
        body: &Value,
        expected_limit: &str,
    ) {
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(content_type, Some("application/problem+json"));
        assert_eq!(body["type"], "urn:ietf:params:jmap:error:limit");
        assert_eq!(body["status"], 429);
        assert_eq!(body["limit"], expected_limit);
    }

    /// Asks for the session, with an `Authorization` value unless it is empty.
    async fn session_response(compute: Compute, authorization: &str) -> anyhow::Result<Response> {
        let mut headers = HeaderMap::new();
        if !authorization.is_empty() {
            headers.insert(MAIL_AUTHORIZATION_HEADER, authorization.parse()?);
        }
        headers.insert(
            JMAP_ORIGIN_HEADER,
            HeaderValue::from_static("https://mail.example.test"),
        );
        Ok(unwrap_response(
            session(State(Arc::new(compute)), headers).await,
        ))
    }

    fn basic(username: &str, password: &str) -> String {
        let encoded =
            base64::engine::general_purpose::STANDARD.encode(format!("{username}:{password}"));
        format!("Basic {encoded}")
    }

    fn assert_challenged(response: &Response) {
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            response.headers().get(header::WWW_AUTHENTICATE),
            Some(&HeaderValue::from_static(
                r#"Basic realm="Haku", charset="UTF-8""#
            ))
        );
    }

    #[tokio::test]
    async fn the_right_password_opens_the_session() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let response = session_response(compute, &basic("ada@example.test", PASSWORD)).await?;
        let (status, _, body) = read_json_response(Ok(response)).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["username"], "ada@example.test");
        Ok(())
    }

    #[tokio::test]
    async fn a_password_may_contain_a_colon() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        add_mail_account(&compute, "someone@example.test", &hash("pa:ss")?).await?;
        // "someone@example.test:pa:ss"
        let authorization = "Basic c29tZW9uZUBleGFtcGxlLnRlc3Q6cGE6c3M=";
        let response = session_response(compute, authorization).await?;
        assert_eq!(response.status(), StatusCode::OK);
        Ok(())
    }

    #[tokio::test]
    async fn a_refusal_is_a_challenge_logged_as_a_jmap_sign_in() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let logs = Logs::capture()?;
        let response = session_response(compute, &basic("ada@example.test", "wrong")).await?;
        assert_challenged(&response);
        let lines = logs.lines()?;
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(lines[0]["event"], "mail_account.sign_in_failed");
        assert_eq!(lines[0]["caller"], "jmap");
        assert_eq!(lines[0]["domain"], "example.test");
        Ok(())
    }

    #[tokio::test]
    async fn a_failed_check_is_a_server_error_without_a_challenge() -> anyhow::Result<()> {
        let (_directory, mut compute) = unrouted_compute().await?;
        compute.registry = unreachable_registry()?;
        let response = session_response(compute, &basic("ada@example.test", PASSWORD)).await?;
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        assert!(!response.headers().contains_key(header::WWW_AUTHENTICATE));
        Ok(())
    }

    #[tokio::test]
    async fn only_readable_credentials_cost_a_check() -> anyhow::Result<()> {
        // A stand-in hash that cannot be read turns every check against it into a server error.
        for (authorization, status) in [
            (
                basic("not an address", PASSWORD),
                StatusCode::INTERNAL_SERVER_ERROR,
            ),
            ("Basic !!!".to_owned(), StatusCode::UNAUTHORIZED),
            ("Bearer abc".to_owned(), StatusCode::UNAUTHORIZED),
            (String::new(), StatusCode::UNAUTHORIZED),
        ] {
            let (_directory, mut compute) = unrouted_compute().await?;
            compute.stand_in_password_hash = "not a hash".to_owned();
            let response = session_response(compute, &authorization).await?;
            assert_eq!(response.status(), status, "{authorization}");
        }
        Ok(())
    }

    #[test]
    fn disposition_cannot_break_out_of_the_header() {
        let disposition = attachment_disposition("a\"b\r\nc é.txt");
        assert!(disposition.starts_with("attachment; filename=\"a_b__c _.txt\""));
        assert!(disposition.ends_with("filename*=UTF-8''a%22b%0D%0Ac%20%C3%A9.txt"));
    }

    #[test]
    fn upload_media_type_falls_back_to_octet_stream() {
        assert_eq!(
            super::upload_media_type(&HeaderMap::new()),
            "application/octet-stream"
        );
        let mut headers = HeaderMap::new();
        headers.insert(
            axum::http::header::CONTENT_TYPE,
            HeaderValue::from_static("message/rfc822"),
        );
        assert_eq!(super::upload_media_type(&headers), "message/rfc822");
    }

    #[tokio::test]
    async fn api_requests_enforce_max_concurrent_requests_and_recover() -> anyhow::Result<()> {
        let harness = TestHarness::new().await?;
        let max_requests = usize::try_from(LIMITS.max_concurrent_requests)?;
        let mut in_flight = Vec::with_capacity(max_requests);
        for _ in 0..max_requests {
            let (started, sender, body) = waiting_body();
            let handle = spawn_api(&harness.compute, &harness.mail_account_one, body);
            started.await?;
            in_flight.push((sender, handle));
        }

        let overflow = api_for(
            &harness.compute,
            &harness.mail_account_one,
            &json_headers(),
            Body::from("{}"),
        )
        .await;
        let (status, content_type, body) = read_json_response(overflow).await?;
        assert_concurrency_limit(
            status,
            content_type.as_deref(),
            &body,
            "maxConcurrentRequests",
        );

        let upload_res = upload(
            State(Arc::clone(&harness.compute)),
            Path(harness.mail_account_one.mail_account_id.to_string()),
            harness.mail_account_one.clone(),
            HeaderMap::new(),
            Body::from("upload ok"),
        )
        .await;
        assert_eq!(unwrap_response(upload_res).status(), StatusCode::CREATED);
        for other in [&harness.mail_account_two, &harness.other_instance] {
            let res = api_for(
                &harness.compute,
                other,
                &json_headers(),
                Body::from(r#"{"using":["urn:ietf:params:jmap:core"],"methodCalls":[]}"#),
            )
            .await;
            assert_eq!(unwrap_response(res).status(), StatusCode::OK);
        }

        let (sender, handle) = in_flight.remove(0);
        finish_api_echo(sender, handle).await?;
        let (started, sender, body) = waiting_body();
        let handle = spawn_api(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        let (sender, handle) = in_flight.remove(0);
        sender
            .send(Ok(Bytes::from_static(b"{")))
            .await
            .map_err(|_closed| anyhow::anyhow!("body receiver closed"))?;
        drop(sender);
        let (status, _, err_body) = read_json_response(handle.await?).await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(err_body["type"], "urn:ietf:params:jmap:error:notJSON");
        let (started, sender, body) = waiting_body();
        let handle = spawn_api(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        let (sender, handle) = in_flight.remove(0);
        sender
            .send(Err(io::Error::other("stream aborted")))
            .await
            .map_err(|_closed| anyhow::anyhow!("body receiver closed"))?;
        drop(sender);
        assert_eq!(
            unwrap_response(handle.await?).status(),
            StatusCode::BAD_REQUEST
        );
        let (started, sender, body) = waiting_body();
        let handle = spawn_api(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        let (sender, handle) = in_flight.remove(0);
        handle.abort();
        let join_err = handle
            .await
            .err()
            .context("aborted task should return JoinError")?;
        assert!(join_err.is_cancelled());
        drop(sender);
        let (started, sender, body) = waiting_body();
        let handle = spawn_api(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        for (sender, handle) in in_flight {
            finish_api_echo(sender, handle).await?;
        }
        Ok(())
    }

    #[tokio::test]
    async fn streamed_request_body_over_the_limit_reports_max_size_request() -> anyhow::Result<()> {
        let harness = TestHarness::new().await?;
        let oversized = vec![b' '; usize::try_from(LIMITS.max_size_request)? + 1];
        let result = api_for(
            &harness.compute,
            &harness.mail_account_one,
            &json_headers(),
            Body::from(oversized),
        )
        .await;
        let (status, content_type, body) = read_json_response(result).await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(content_type.as_deref(), Some("application/problem+json"));
        assert_eq!(body["type"], "urn:ietf:params:jmap:error:limit");
        assert_eq!(body["limit"], "maxSizeRequest");
        Ok(())
    }

    #[tokio::test]
    async fn uploads_over_the_instance_storage_quota_are_refused_with_over_quota()
    -> anyhow::Result<()> {
        let harness = TestHarness::new().await?;
        let account_id = harness.mail_account_one.mail_account_id.to_string();
        let upload_with_limits =
            async |body: &'static str, limits: haku_core::storage_quota::StorageLimits| {
                harness.compute.storage_quotas.set_limits(
                    harness.mail_account_one.instance_id,
                    &harness.mail_account_one.address,
                    limits,
                )?;
                Ok::<_, anyhow::Error>(
                    upload(
                        State(Arc::clone(&harness.compute)),
                        Path(account_id.clone()),
                        harness.mail_account_one.clone(),
                        HeaderMap::new(),
                        Body::from(body),
                    )
                    .await,
                )
            };
        let instance_limit = |bytes| haku_core::storage_quota::StorageLimits {
            mail_account: None,
            instance: Some(bytes),
        };

        let refused = upload_with_limits("four", instance_limit(3)).await?;
        let (status, content_type, body) = read_json_response(refused).await?;
        assert_eq!(status, StatusCode::INSUFFICIENT_STORAGE);
        assert_eq!(content_type.as_deref(), Some("application/problem+json"));
        assert_eq!(body["type"], "urn:ietf:params:jmap:error:overQuota");
        assert_eq!(body["detail"], "The organization's storage is full");

        let key = haku_storage::MessageObjectKey::of(b"four");
        assert!(
            !harness
                .compute
                .message_storage
                .object_path(harness.mail_account_one.instance_id, &key)
                .try_exists()?
        );

        let fits = upload_with_limits("fit", instance_limit(3)).await?;
        assert_eq!(unwrap_response(fits).status(), StatusCode::CREATED);

        let repeated = upload_with_limits(
            "fit",
            haku_core::storage_quota::StorageLimits {
                mail_account: Some(0),
                instance: Some(3),
            },
        )
        .await?;
        assert_eq!(unwrap_response(repeated).status(), StatusCode::CREATED);

        // A Mail Account's limit applies to its Messages, not to its uploads.
        let account_limit = haku_core::storage_quota::StorageLimits {
            mail_account: Some(0),
            instance: None,
        };
        let unaffected = upload_with_limits("another", account_limit).await?;
        assert_eq!(unwrap_response(unaffected).status(), StatusCode::CREATED);
        Ok(())
    }

    #[tokio::test]
    async fn uploads_enforce_max_concurrent_upload_and_recover() -> anyhow::Result<()> {
        let harness = TestHarness::new().await?;
        let max_uploads = usize::try_from(LIMITS.max_concurrent_upload)?;
        let mut in_flight = Vec::with_capacity(max_uploads);
        for _ in 0..max_uploads {
            let (started, sender, body) = waiting_body();
            let handle = spawn_upload(&harness.compute, &harness.mail_account_one, body);
            started.await?;
            in_flight.push((sender, handle));
        }

        let overflow = upload(
            State(Arc::clone(&harness.compute)),
            Path(harness.mail_account_one.mail_account_id.to_string()),
            harness.mail_account_one.clone(),
            HeaderMap::new(),
            Body::from("excess"),
        )
        .await;
        let (status, content_type, body) = read_json_response(overflow).await?;
        assert_concurrency_limit(
            status,
            content_type.as_deref(),
            &body,
            "maxConcurrentUpload",
        );

        let api_res = api_for(
            &harness.compute,
            &harness.mail_account_one,
            &json_headers(),
            Body::from(r#"{"using":["urn:ietf:params:jmap:core"],"methodCalls":[]}"#),
        )
        .await;
        assert_eq!(unwrap_response(api_res).status(), StatusCode::OK);
        for other in [&harness.mail_account_two, &harness.other_instance] {
            let res = upload(
                State(Arc::clone(&harness.compute)),
                Path(other.mail_account_id.to_string()),
                other.clone(),
                HeaderMap::new(),
                Body::from("isolated upload"),
            )
            .await;
            assert_eq!(unwrap_response(res).status(), StatusCode::CREATED);
        }

        let (sender, handle) = in_flight.remove(0);
        finish_upload_ok(sender, handle).await?;
        let (started, sender, body) = waiting_body();
        let handle = spawn_upload(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        let (sender, handle) = in_flight.remove(0);
        sender
            .send(Err(io::Error::other("upload aborted")))
            .await
            .map_err(|_closed| anyhow::anyhow!("body receiver closed"))?;
        drop(sender);
        assert_eq!(
            unwrap_response(handle.await?).status(),
            StatusCode::BAD_REQUEST
        );

        let mut oversized_headers = HeaderMap::new();
        oversized_headers.insert(
            header::CONTENT_LENGTH,
            HeaderValue::from_str(&(LIMITS.max_size_upload + 1).to_string())?,
        );
        let oversized = upload(
            State(Arc::clone(&harness.compute)),
            Path(harness.mail_account_one.mail_account_id.to_string()),
            harness.mail_account_one.clone(),
            oversized_headers,
            Body::empty(),
        )
        .await;
        let (status, _, err_body) = read_json_response(oversized).await?;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(err_body["limit"], "maxSizeUpload");

        let (started, sender, body) = waiting_body();
        let handle = spawn_upload(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        let (sender, handle) = in_flight.remove(0);
        handle.abort();
        let join_err = handle
            .await
            .err()
            .context("aborted task should return JoinError")?;
        assert!(join_err.is_cancelled());
        drop(sender);
        let (started, sender, body) = waiting_body();
        let handle = spawn_upload(&harness.compute, &harness.mail_account_one, body);
        started.await?;
        in_flight.push((sender, handle));

        for (sender, handle) in in_flight {
            finish_upload_ok(sender, handle).await?;
        }
        Ok(())
    }
}
