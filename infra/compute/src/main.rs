//! Compute service for mail operations.

mod access;
mod changes;
mod config;
mod delivery;
mod dkim;
mod expiry;
mod imap;
mod jmap;
mod outbox;
mod record_checks;
mod routing;
mod status;
mod storage_quotas;
mod submission;
mod test_send;

use std::{fmt::Display, sync::Arc};

use anyhow::{Context, Result};
use argon2::{Argon2, PasswordHasher};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use haku_contract::{
    AUTHENTICATE_MAIL_ACCOUNT_PATH, CHECK_RECIPIENT_PATH, CREATE_MAIL_ACCOUNT_PATH,
    CreateMailAccountRequest, CreateMailAccountResponse, DELIVER_MESSAGE_PATH, DKIM_PATH,
    JMAP_API_PATH, JMAP_DOWNLOAD_PATH, JMAP_EVENT_SOURCE_PATH, JMAP_SESSION_PATH, JMAP_UPLOAD_PATH,
    LIST_MAILBOXES_PATH, READ_MAILBOX_PATH, READ_MESSAGE_PATH, REMOVE_MAIL_ACCOUNT_PATH,
    REQUEST_ID_HEADER, ROUTING_CHANGES_PATH, RemoveMailAccountRequest,
};
use haku_storage::{InstanceDatabases, InstanceId, MessageStorage};
use secrecy::{ExposeSecret, SecretString};
use sqlx::postgres::PgPoolOptions;
use subtle::ConstantTimeEq;
use tracing::Instrument;

use config::Config;

/// How long a lookup waits for a registry connection, so an outage fails fast and Edge falls back
/// to its routing cache.
const REGISTRY_ACQUIRE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

/// Each calling service's token is 32 random bytes encoded in hex.
const SERVICE_SECRET_LENGTH: usize = 64;
/// Allows a full address and a password encoded with JSON escapes.
const CREATE_MAIL_ACCOUNT_BODY_LIMIT: usize = 16 * 1024;
/// Limit the amount of data fed to the password hasher.
const MAX_MAIL_PASSWORD_LENGTH: usize = 1024;
/// RFC 9106 recommends a fresh 128-bit random salt per credential.
const MAIL_PASSWORD_SALT_LENGTH: usize = 16;

struct Compute {
    registry: sqlx::PgPool,
    routing_revision: tokio::sync::watch::Sender<uuid::Uuid>,
    mail_changes: tokio::sync::broadcast::Sender<InstanceId>,
    databases: InstanceDatabases,
    message_storage: MessageStorage,
    test_message_storage: MessageStorage,
    max_message_size: u64,
    sending_limits: haku_storage::SendingLimits,
    /// Seconds a Submission's record is kept after Compute applies its terminal status.
    submission_retention: u64,
    outbox: outbox::OutboxPublisher,
    /// Checked when a sign-in names no mail account, so that takes as long as a wrong password.
    stand_in_password_hash: String,
    authenticator: haku_auth::Authenticator,
    dkim: dkim::DkimService<haku_auth::dns::HickoryDnsResolver>,
    jmap_concurrency: jmap::ConcurrencyLimits,
    credential_cache: jmap::CredentialCache,
}

#[tokio::main]
async fn main() -> Result<()> {
    let config = Config::read()?;
    config.logging.install()?;
    let message_directory = config.instance_directory.join("messages");
    let test_message_directory = message_directory.join(haku_contract::TEST_SEND_DIRECTORY);
    tokio::fs::create_dir_all(&test_message_directory)
        .await
        .context("cannot create Message Storage under HAKU_INSTANCE_DIRECTORY")?;
    // Driver errors can include deployment credentials or connection details.
    let registry = PgPoolOptions::new()
        .acquire_timeout(REGISTRY_ACQUIRE_TIMEOUT)
        .connect_with(config.registry)
        .await
        .map_err(|_connection_error| anyhow::anyhow!("cannot connect using HAKU_REGISTRY_URL"))?;
    let stand_in_password_hash = stand_in_password_hash().await?;
    let mut routing_revision = [0; 16];
    getrandom::fill(&mut routing_revision).context("cannot generate a routing revision")?;
    let mut credential_cache_key = [0; jmap::CREDENTIAL_CACHE_KEY_LENGTH];
    getrandom::fill(&mut credential_cache_key)
        .context("cannot generate a JMAP credential cache key")?;
    let dns_resolver = match config.dns_server {
        Some(address) => haku_auth::dns::HickoryDnsResolver::from_name_server(address),
        None => haku_auth::dns::HickoryDnsResolver::from_system(),
    }?;
    let compute = Arc::new(Compute {
        sending_limits: config.sending_limits,
        submission_retention: config.submission_retention,
        outbox: outbox::OutboxPublisher::new(config.retry_window_days),
        credential_cache: jmap::CredentialCache::new(&credential_cache_key),
        dkim: dkim::DkimService::new(
            config.key_encryption_key,
            dns_resolver.clone(),
            config.dkim_retention,
        ),
        routing_revision: routing::listen(
            registry.clone(),
            uuid::Uuid::from_bytes(routing_revision),
        ),
        mail_changes: changes::listen(registry.clone()),
        registry,
        message_storage: MessageStorage::new(message_directory),
        test_message_storage: MessageStorage::new(test_message_directory),
        databases: InstanceDatabases::new(config.instance_directory),
        max_message_size: config.max_message_size,
        stand_in_password_hash,
        authenticator: haku_auth::Authenticator::from_system()
            .context("cannot read the system DNS configuration")?,
        jmap_concurrency: jmap::ConcurrencyLimits::new(&jmap::LIMITS),
    });
    tokio::spawn(outbox::publish(Arc::clone(&compute)));
    tokio::spawn(expiry::run(Arc::clone(&compute)));
    let application = router(
        compute,
        dns_resolver,
        config.edge_hostname,
        config.control_plane_secret,
        config.edge_secret,
        config.worker_secret,
    );

    let listener = tokio::net::TcpListener::bind(config.bind)
        .await
        .context("cannot listen on HAKU_COMPUTE_BIND")?;
    axum::serve(listener, application)
        .await
        .context("Compute HTTP server failed")
}

/// Builds the HTTP routes: the control plane's, behind its secret, and Edge's, behind Edge's secret.
fn router(
    compute: Arc<Compute>,
    dns_resolver: impl haku_auth::dns::DnsResolver + 'static,
    edge_hostname: String,
    control_plane_secret: SecretString,
    edge_secret: SecretString,
    worker_secret: SecretString,
) -> Router {
    let record_checks = record_checks::routes(Arc::clone(&compute), dns_resolver, edge_hostname);
    let control_plane = Router::new()
        .route(
            CREATE_MAIL_ACCOUNT_PATH,
            post(create_mail_account).layer(DefaultBodyLimit::max(CREATE_MAIL_ACCOUNT_BODY_LIMIT)),
        )
        .route(
            REMOVE_MAIL_ACCOUNT_PATH,
            post(remove_mail_account)
                .layer(DefaultBodyLimit::max(delivery::CHECK_RECIPIENT_BODY_LIMIT)),
        )
        .route(
            DKIM_PATH,
            post(dkim::dkim).layer(DefaultBodyLimit::max(dkim::DKIM_BODY_LIMIT)),
        )
        .merge(record_checks)
        .route(
            haku_contract::PREPARE_TEST_SEND_PATH,
            post(test_send::prepare),
        )
        .route(
            haku_contract::STORAGE_USAGE_PATH,
            post(storage_quotas::usage)
                .layer(DefaultBodyLimit::max(delivery::CHECK_RECIPIENT_BODY_LIMIT)),
        )
        .route_layer(middleware::from_fn_with_state(
            control_plane_secret,
            authenticate_service,
        ));
    let edge = Router::new()
        .route(ROUTING_CHANGES_PATH, get(routing::changes))
        .route(
            CHECK_RECIPIENT_PATH,
            post(delivery::check_recipient)
                .layer(DefaultBodyLimit::max(delivery::CHECK_RECIPIENT_BODY_LIMIT)),
        )
        .route(DELIVER_MESSAGE_PATH, post(delivery::deliver_message))
        .route(
            haku_contract::SUBMIT_MESSAGE_PATH,
            post(submission::submit_smtp),
        )
        .route(
            AUTHENTICATE_MAIL_ACCOUNT_PATH,
            post(access::authenticate).layer(DefaultBodyLimit::max(access::ACCESS_BODY_LIMIT)),
        )
        .route(
            LIST_MAILBOXES_PATH,
            post(access::list_mailboxes).layer(DefaultBodyLimit::max(access::ACCESS_BODY_LIMIT)),
        )
        .route(
            READ_MAILBOX_PATH,
            post(access::read_mailbox).layer(DefaultBodyLimit::max(access::ACCESS_BODY_LIMIT)),
        )
        .route(
            READ_MESSAGE_PATH,
            post(access::read_message).layer(DefaultBodyLimit::max(access::ACCESS_BODY_LIMIT)),
        )
        .merge(imap::routes())
        .route(JMAP_SESSION_PATH, get(jmap::session))
        .route(JMAP_EVENT_SOURCE_PATH, get(jmap::event_source))
        .route(
            JMAP_API_PATH,
            post(jmap::api).layer(DefaultBodyLimit::disable()),
        )
        .route(
            &format!("{JMAP_DOWNLOAD_PATH}/{{account_id}}/{{blob_id}}/{{name}}"),
            get(jmap::download),
        )
        .route(
            &format!("{JMAP_UPLOAD_PATH}/{{account_id}}"),
            post(jmap::upload).layer(DefaultBodyLimit::disable()),
        )
        .route(
            &format!("{JMAP_UPLOAD_PATH}/{{account_id}}/"),
            post(jmap::upload).layer(DefaultBodyLimit::disable()),
        )
        .route_layer(middleware::from_fn_with_state(
            edge_secret,
            authenticate_service,
        ));
    let worker = Router::new()
        .route(
            haku_contract::SUBMISSION_STATUS_PATH,
            post(status::apply).layer(DefaultBodyLimit::max(status::STATUS_BODY_LIMIT)),
        )
        .route(
            haku_contract::RELEASE_TEST_SEND_PATH,
            post(test_send::release),
        )
        .route_layer(middleware::from_fn_with_state(
            worker_secret,
            authenticate_service,
        ));
    control_plane
        .merge(edge)
        .merge(worker)
        .layer(middleware::from_fn(request_span))
        .with_state(compute)
}

async fn authenticate_service(
    State(secret): State<SecretString>,
    request: Request,
    next: Next,
) -> Response {
    if authorized(request.headers(), &secret) {
        next.run(request).await
    } else {
        StatusCode::UNAUTHORIZED.into_response()
    }
}

/// Runs a request inside a span that names Edge's request ID, so every event logged for it carries
/// `request_id`.
async fn request_span(request: Request, next: Next) -> Response {
    let request_id = request_id(request.headers());
    let span = tracing::info_span!("request", request_id = request_id.as_deref());
    next.run(request).instrument(span).await
}

/// Reads Edge's request ID. A value that is not a UUID is dropped, so a client cannot write
/// arbitrary text into the logs.
fn request_id(headers: &HeaderMap) -> Option<String> {
    headers
        .get(REQUEST_ID_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<uuid::Uuid>().ok())
        .map(|id| id.to_string())
}

fn authorized(headers: &HeaderMap, secret: &SecretString) -> bool {
    let Some(token) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.as_bytes().strip_prefix(b"Bearer "))
    else {
        return false;
    };
    token.len() == SERVICE_SECRET_LENGTH
        && bool::from(token.ct_eq(secret.expose_secret().as_bytes()))
}

async fn create_mail_account(
    State(compute): State<Arc<Compute>>,
    request: Result<Json<CreateMailAccountRequest>, axum::extract::rejection::JsonRejection>,
) -> Result<(StatusCode, Json<CreateMailAccountResponse>), StatusCode> {
    // JSON rejection details can contain rejected input, including a credential.
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    let password_length = request.password.expose_secret().len();
    if !(1..=MAX_MAIL_PASSWORD_LENGTH).contains(&password_length) {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let instance_id = compute
        .route(request.address.domain())
        .await?
        .ok_or(StatusCode::NOT_FOUND)?;

    let mut salt = [0; MAIL_PASSWORD_SALT_LENGTH];
    getrandom::fill(&mut salt).map_err(|cause| {
        internal_error_caused_by("cannot generate a mail credential salt", cause)
    })?;
    let password_hash =
        tokio::task::spawn_blocking(move || hash_password(&request.password, &salt))
            .await
            .map_err(|cause| {
                internal_error_caused_by("mail credential hashing task failed", cause)
            })?
            .map_err(|cause| internal_error_caused_by("cannot hash mail credential", cause))?;
    let created = compute
        .databases
        .create_mail_account(instance_id, &request.address, &password_hash)
        .await
        .map_err(|cause| internal_error_caused_by("cannot store mail account", cause))?;
    let status = if created {
        routing::account_changed(&compute).await;
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(CreateMailAccountResponse { created })))
}

async fn remove_mail_account(
    State(compute): State<Arc<Compute>>,
    Json(request): Json<RemoveMailAccountRequest>,
) -> Result<StatusCode, StatusCode> {
    let Some(instance_id) = compute.route(request.address.domain()).await? else {
        return Ok(StatusCode::NO_CONTENT);
    };
    let removed = compute
        .databases
        .remove_mail_account(instance_id, &request.address)
        .await
        .map_err(|cause| internal_error_caused_by("cannot remove mail account", cause))?;
    if removed {
        routing::account_changed(&compute).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

impl Compute {
    /// Resolves the instance a domain is routed to in the platform registry.
    async fn route(&self, domain: &str) -> Result<Option<InstanceId>, StatusCode> {
        sqlx::query_scalar::<_, uuid::Uuid>(
            "SELECT instance_id FROM domain_routes WHERE domain = $1",
        )
        .bind(domain)
        .fetch_optional(&self.registry)
        .await
        .map(|instance| instance.map(InstanceId::from))
        .map_err(|cause| internal_error_caused_by("cannot resolve a domain route", cause))
    }
}

/// Hashes a random password once, to check sign-ins that name no mail account against.
async fn stand_in_password_hash() -> Result<String> {
    let mut password = [0; MAIL_PASSWORD_SALT_LENGTH];
    let mut salt = [0; MAIL_PASSWORD_SALT_LENGTH];
    getrandom::fill(&mut password).context("cannot generate a stand-in credential")?;
    getrandom::fill(&mut salt).context("cannot generate a stand-in credential salt")?;
    let password = SecretString::from(
        uuid::Builder::from_random_bytes(password)
            .into_uuid()
            .to_string(),
    );
    tokio::task::spawn_blocking(move || hash_password(&password, &salt))
        .await
        .context("stand-in credential task failed")?
        .map_err(|_hash_error| anyhow::anyhow!("cannot hash the stand-in credential"))
}

fn hash_password(
    password: &SecretString,
    salt: &[u8; MAIL_PASSWORD_SALT_LENGTH],
) -> argon2::password_hash::Result<String> {
    Argon2::default()
        .hash_password_with_salt(password.expose_secret().as_bytes(), salt)
        .map(|hash| hash.to_string())
}

/// Logs an internal failure that has no underlying error, and returns the status to send.
fn internal_error(message: &'static str) -> StatusCode {
    tracing::error!(event = "request.internal_error", message);
    StatusCode::INTERNAL_SERVER_ERROR
}

/// Logs an internal failure with the error that caused it, and returns the status to send.
fn internal_error_caused_by(message: &'static str, cause: impl Display) -> StatusCode {
    tracing::error!(event = "request.internal_error", %cause, message);
    StatusCode::INTERNAL_SERVER_ERROR
}

/// Logs a write that other writes to its Mail Account kept beating, and returns the status to send.
///
/// The condition is transient, so the status tells the caller to try again later.
fn write_conflict_caused_by(message: &'static str, cause: impl Display) -> StatusCode {
    tracing::warn!(event = "request.write_conflict", %cause, message);
    StatusCode::SERVICE_UNAVAILABLE
}

#[cfg(test)]
mod tests {
    use std::{net::SocketAddr, sync::Arc};

    use argon2::{ARGON2ID_IDENT, Argon2, PasswordHash, PasswordVerifier};
    use secrecy::{ExposeSecret, SecretString};

    use axum::http::{HeaderMap, HeaderValue};
    use haku_auth::dns::testing::FakeDns;
    use haku_contract::{
        CHECK_RECORDS_PATH, DKIM_PATH, PREPARE_TEST_SEND_PATH, RELEASE_TEST_SEND_PATH,
        REQUEST_ID_HEADER, SUBMISSION_STATUS_PATH, SUBMIT_MESSAGE_PATH,
    };
    use haku_storage::{InstanceId, NewSelector};
    use serde_json::{Value, json};
    use sqlx::postgres::PgPoolOptions;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use uuid::Uuid;

    use super::{Compute, MAIL_PASSWORD_SALT_LENGTH, hash_password, request_id, router};

    async fn post(
        address: std::net::SocketAddr,
        path: &str,
        token: Option<&str>,
        body: Option<&str>,
    ) -> anyhow::Result<String> {
        let mut stream = tokio::net::TcpStream::connect(address).await?;
        let authorization = token.map_or_else(String::new, |token| {
            format!("Authorization: Bearer {token}\r\n")
        });
        let content_type = body.map_or("", |_| "Content-Type: application/json\r\n");
        let body = body.unwrap_or_default();
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: compute\r\n{authorization}{content_type}\
             Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len(),
        );
        stream.write_all(request.as_bytes()).await?;
        let mut response = String::new();
        stream.read_to_string(&mut response).await?;
        Ok(response)
    }

    async fn post_status(
        address: std::net::SocketAddr,
        path: &str,
        token: Option<&str>,
    ) -> anyhow::Result<String> {
        let response = post(address, path, token, None).await?;
        Ok(response.lines().next().unwrap_or_default().to_owned())
    }

    #[tokio::test]
    async fn each_internal_operation_requires_its_callers_secret() -> anyhow::Result<()> {
        let (_directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let control_plane = "c".repeat(64);
        let edge = "e".repeat(64);
        let worker = "a".repeat(64);
        let application = router(
            compute,
            FakeDns::default(),
            EDGE_HOSTNAME.to_owned(),
            SecretString::from(control_plane.clone()),
            SecretString::from(edge.clone()),
            SecretString::from(worker.clone()),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let address = listener.local_addr()?;
        tokio::spawn(async move { axum::serve(listener, application).await });

        assert_eq!(
            post_status(address, CHECK_RECORDS_PATH, None).await?,
            "HTTP/1.1 401 Unauthorized",
        );
        let missing_json = "HTTP/1.1 415 Unsupported Media Type";
        for (path, allowed, denied, handler_status) in [
            (DKIM_PATH, &control_plane, [&edge, &worker], missing_json),
            (
                CHECK_RECORDS_PATH,
                &control_plane,
                [&edge, &worker],
                missing_json,
            ),
            (
                PREPARE_TEST_SEND_PATH,
                &control_plane,
                [&edge, &worker],
                missing_json,
            ),
            (
                RELEASE_TEST_SEND_PATH,
                &worker,
                [&edge, &control_plane],
                missing_json,
            ),
            (
                SUBMISSION_STATUS_PATH,
                &worker,
                [&edge, &control_plane],
                missing_json,
            ),
            (
                SUBMIT_MESSAGE_PATH,
                &edge,
                [&control_plane, &worker],
                "HTTP/1.1 400 Bad Request",
            ),
        ] {
            for token in denied {
                assert_eq!(
                    post_status(address, path, Some(token)).await?,
                    "HTTP/1.1 401 Unauthorized",
                    "unexpected status from {path} for another caller"
                );
            }
            // The authorized caller reaches the handler, which requires request data.
            assert_eq!(
                post_status(address, path, Some(allowed)).await?,
                handler_status,
                "unexpected status from {path} for its authorized caller"
            );
        }
        Ok(())
    }

    const OWNERSHIP_NAME: &str = "_haku.example.test";
    const OWNERSHIP_VALUE: &str = "haku-verification=claim-token";
    const DOMAIN: &str = "example.test";
    const CLAIM_INSTANCE: Uuid = Uuid::from_u128(1);
    const DKIM_KEK_ID: &str = "test-kek";
    const EDGE_HOSTNAME: &str = "mx.example.test";

    async fn record_check_compute() -> anyhow::Result<Option<(tempfile::TempDir, Compute)>> {
        let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
            return Ok(None);
        };
        let (directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let mut compute = Arc::into_inner(compute).expect("the only handle to Compute");
        compute.registry = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await?;
        sqlx::raw_sql(
            "CREATE TEMP TABLE domains (LIKE public.domains INCLUDING ALL);
             CREATE TEMP VIEW domain_routes AS SELECT name AS domain, instance_id FROM domains;",
        )
        .execute(&compute.registry)
        .await?;
        Ok(Some((directory, compute)))
    }

    async fn serve_record_checks(
        compute: Arc<Compute>,
        dns: FakeDns,
    ) -> anyhow::Result<SocketAddr> {
        let control_plane = "c".repeat(64);
        let application = router(
            compute,
            dns,
            EDGE_HOSTNAME.to_owned(),
            SecretString::from(control_plane.clone()),
            SecretString::from("e".repeat(64)),
            SecretString::from("a".repeat(64)),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let address = listener.local_addr()?;
        tokio::spawn(async move { axum::serve(listener, application).await });
        Ok(address)
    }

    async fn control_plane_json(
        address: SocketAddr,
        path: &str,
        request: Value,
    ) -> anyhow::Result<Value> {
        let response = post(
            address,
            path,
            Some(&"c".repeat(64)),
            Some(&request.to_string()),
        )
        .await?;
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
        let (_, body) = response
            .split_once("\r\n\r\n")
            .ok_or_else(|| anyhow::anyhow!("Compute returned no body"))?;
        Ok(serde_json::from_str(body)?)
    }

    async fn checked_records(address: SocketAddr, instance_id: Uuid) -> anyhow::Result<Value> {
        control_plane_json(
            address,
            CHECK_RECORDS_PATH,
            json!({ "instance_id": instance_id, "domain": DOMAIN, "token": "claim-token" }),
        )
        .await
    }

    async fn check_records(dns: FakeDns) -> anyhow::Result<Option<Value>> {
        let Some((_directory, compute)) = record_check_compute().await? else {
            return Ok(None);
        };
        let address = serve_record_checks(Arc::new(compute), dns).await?;
        Ok(Some(checked_records(address, CLAIM_INSTANCE).await?))
    }

    async fn stage_selector(compute: &Compute, name: &str, key: u8) -> anyhow::Result<()> {
        let selector = NewSelector {
            name: name.to_owned(),
            public_key_spki_der: vec![key],
            private_key_nonce: vec![0; 12],
            private_key_ciphertext: vec![0; 64],
            kek_id: DKIM_KEK_ID.to_owned(),
        };
        compute
            .databases
            .dkim_stage(CLAIM_INSTANCE.into(), DOMAIN, &selector, 1)
            .await?;
        Ok(())
    }

    async fn seed_selector_history(compute: &Compute) -> anyhow::Result<()> {
        let instance = InstanceId::from(CLAIM_INSTANCE);
        let databases = &compute.databases;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?;
        let now = i64::try_from(now.as_secs())?;
        for (name, key, activated_at, retention) in [
            ("expired", 1, now - 3, 0),
            ("retiring", 2, now - 2, 0),
            ("active", 3, now - 1, crate::config::SECONDS_PER_DAY),
        ] {
            stage_selector(compute, name, key).await?;
            databases
                .dkim_activate(instance, DOMAIN, name, DKIM_KEK_ID, activated_at, retention)
                .await?;
        }
        for (name, key) in [("revoked", 4), ("removed", 5)] {
            stage_selector(compute, name, key).await?;
            databases
                .dkim_discard(instance, DOMAIN, name, DKIM_KEK_ID, now)
                .await?;
        }
        databases
            .dkim_mark_removed(instance, DOMAIN, "removed", DKIM_KEK_ID, now)
            .await?;
        stage_selector(compute, "pending", 6).await
    }

    fn dkim_checks(records: &Value) -> Vec<&Value> {
        let suffix = format!("._domainkey.{DOMAIN}");
        records
            .as_array()
            .expect("Compute returns a list of Record Checks")
            .iter()
            .filter(|record| {
                record["name"]
                    .as_str()
                    .is_some_and(|name| name.ends_with(&suffix))
            })
            .collect()
    }

    #[tokio::test]
    async fn record_checks_report_dkim_selectors_that_should_be_published_by_the_owner()
    -> anyhow::Result<()> {
        let Some((_directory, compute)) = record_check_compute().await? else {
            return Ok(());
        };
        seed_selector_history(&compute).await?;

        let compute = Arc::new(compute);
        let address = serve_record_checks(Arc::clone(&compute), FakeDns::default()).await?;
        let before_admission = checked_records(address, CLAIM_INSTANCE).await?;
        assert_eq!(dkim_checks(&before_admission), Vec::<&Value>::new());
        sqlx::query("INSERT INTO domains (name, instance_id) VALUES ($1, $2)")
            .bind(DOMAIN)
            .bind(CLAIM_INSTANCE)
            .execute(&compute.registry)
            .await?;
        assert_eq!(
            checked_records(address, Uuid::from_u128(2)).await?,
            before_admission
        );

        let status = control_plane_json(
            address,
            DKIM_PATH,
            json!({ "action": "status", "instance_id": CLAIM_INSTANCE, "domain": DOMAIN }),
        )
        .await?;
        let selectors = status["selectors"]
            .as_array()
            .expect("DKIM status lists selectors");
        let records = checked_records(address, CLAIM_INSTANCE).await?;
        let records = dkim_checks(&records);
        assert_eq!(records.len(), 3);
        for name in ["active", "pending", "retiring"] {
            let dns_name = format!("{name}._domainkey.{DOMAIN}");
            let selector = selectors
                .iter()
                .find(|selector| selector["name"] == name)
                .expect("DKIM status includes the staged selector");
            let check = records
                .iter()
                .find(|record| record["name"] == dns_name)
                .expect("the Record Checks include the selector's DNS name");
            assert_eq!(check["type"], "TXT");
            assert_eq!(check["expected_value"], selector["txt_value"]);
            assert_eq!(check["result"], "missing");
            assert_eq!(check["found_value"], Value::Null);
        }

        let dns = FakeDns::default();
        dns.publish_txt(
            "active._domainkey.example.test",
            vec![vec![b"v=DKIM1; ".to_vec(), b"p=Aw==".to_vec()]],
        );
        dns.publish_txt(
            "pending._domainkey.example.test",
            vec![vec![b"v=DKIM1; p=AAAA".to_vec()]],
        );
        dns.fail_txt("retiring._domainkey.example.test");
        let address = serve_record_checks(compute, dns).await?;
        let records = checked_records(address, CLAIM_INSTANCE).await?;
        let records = dkim_checks(&records);
        for (name, result, found) in [
            ("active", "passes", json!("v=DKIM1; p=Aw==")),
            ("pending", "mismatched", json!("v=DKIM1; p=AAAA")),
            ("retiring", "unknown", Value::Null),
        ] {
            let dns_name = format!("{name}._domainkey.{DOMAIN}");
            let check = records
                .iter()
                .find(|record| record["name"] == dns_name)
                .expect("the Record Checks include the selector's DNS name");
            assert_eq!(check["result"], result);
            assert_eq!(check["found_value"], found);
        }
        Ok(())
    }

    #[tokio::test]
    async fn record_check_passes_if_any_txt_record_matches_after_joining_its_strings()
    -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.publish_txt(
            OWNERSHIP_NAME,
            vec![
                vec![b"another-record".to_vec()],
                vec![b"haku-verification=".to_vec(), b"claim-token".to_vec()],
            ],
        );
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(
            records[0],
            json!({
                "type": "TXT",
                "name": OWNERSHIP_NAME,
                "expected_value": OWNERSHIP_VALUE,
                "found_value": OWNERSHIP_VALUE,
                "result": "passes",
            }),
        );
        Ok(())
    }

    #[tokio::test]
    async fn record_check_reports_missing_when_no_txt_is_published() -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.withdraw_txt(OWNERSHIP_NAME);
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[0]["result"], "missing");
        assert_eq!(records[0]["found_value"], Value::Null);
        Ok(())
    }

    #[tokio::test]
    async fn record_check_reports_the_published_txt_when_the_token_differs() -> anyhow::Result<()> {
        let dns = FakeDns::default();
        let published = "haku-verification=CLAIM-TOKEN";
        dns.publish_txt(OWNERSHIP_NAME, vec![vec![published.as_bytes().to_vec()]]);
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[0]["result"], "mismatched");
        assert_eq!(records[0]["found_value"], published);
        Ok(())
    }

    #[tokio::test]
    async fn record_check_reports_unknown_when_dns_cannot_answer() -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.fail_txt(OWNERSHIP_NAME);
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[0]["result"], "unknown");
        assert_eq!(records[0]["found_value"], Value::Null);
        Ok(())
    }

    #[tokio::test]
    async fn mx_check_passes_if_any_host_matches_ignoring_case_and_trailing_dot()
    -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.set_mx(
            "example.test",
            Some(vec![
                "other.example.test.".into(),
                "MX.Example.Test.".into(),
            ]),
        );
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(
            records[1],
            json!({
                "type": "MX",
                "name": "example.test",
                "expected_value": "mx.example.test",
                "found_value": "MX.Example.Test.",
                "result": "passes",
            }),
        );
        Ok(())
    }

    #[tokio::test]
    async fn mx_check_reports_mismatched_when_no_host_matches() -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.set_mx("example.test", Some(vec!["other.example.test.".into()]));
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[1]["result"], "mismatched");
        assert_eq!(records[1]["found_value"], "other.example.test.");
        Ok(())
    }

    #[tokio::test]
    async fn mx_check_distinguishes_missing_records_from_dns_failure() -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.set_mx("example.test", Some(Vec::new()));
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[1]["result"], "missing");
        assert_eq!(records[1]["found_value"], Value::Null);

        let dns = FakeDns::default();
        dns.set_mx("example.test", None);
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[1]["result"], "unknown");
        assert_eq!(records[1]["found_value"], Value::Null);
        Ok(())
    }

    #[test]
    fn request_id_keeps_a_uuid_and_drops_anything_else() {
        let mut headers = HeaderMap::new();
        headers.insert(
            REQUEST_ID_HEADER,
            HeaderValue::from_static("0f8fad5b-d9cb-469f-a165-70867728950e"),
        );
        assert_eq!(
            request_id(&headers).as_deref(),
            Some("0f8fad5b-d9cb-469f-a165-70867728950e")
        );
        headers.insert(
            REQUEST_ID_HEADER,
            HeaderValue::from_static("forged event=job.claimed"),
        );
        assert_eq!(request_id(&headers), None);
        assert_eq!(request_id(&HeaderMap::new()), None);
    }

    #[test]
    fn stored_credential_is_salted_argon2id_and_verifies() -> anyhow::Result<()> {
        let password = SecretString::from("synthetic credential");
        let first = hash_password(&password, &[1; MAIL_PASSWORD_SALT_LENGTH])?;
        let second = hash_password(&password, &[2; MAIL_PASSWORD_SALT_LENGTH])?;
        let hash = PasswordHash::new(&first)?;
        assert_eq!(hash.algorithm, ARGON2ID_IDENT);
        assert_ne!(hash.salt, PasswordHash::new(&second)?.salt);
        Argon2::default().verify_password(password.expose_secret().as_bytes(), &hash)?;
        Ok(())
    }
}
