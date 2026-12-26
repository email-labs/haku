//! Compute service for mail operations.

mod access;
mod changes;
mod config;
mod delivery;
mod dkim;
mod expiry;
mod imap;
mod instance_deletion;
mod jmap;
mod message_index;
mod outbox;
mod required_records;
mod routing;
mod sign_in;
mod status;
mod storage_quotas;
mod submission;
mod test_send;

use sqlx::types::Text;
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
    CHECK_RECIPIENT_PATH, CREATE_MAIL_ACCOUNT_PATH, CreateMailAccountRequest,
    CreateMailAccountResponse, DELIVER_MESSAGE_PATH, DKIM_PATH, JMAP_API_PATH, JMAP_DOWNLOAD_PATH,
    JMAP_EVENT_SOURCE_PATH, JMAP_SESSION_PATH, JMAP_UPLOAD_PATH, REMOVE_MAIL_ACCOUNT_PATH,
    REQUEST_ID_HEADER, RESET_MAIL_ACCOUNT_PASSWORD_PATH, ROUTING_CHANGES_PATH,
    RemoveMailAccountRequest, ResetMailAccountPasswordRequest,
};
use haku_id::{InstanceId, RequestId};
use haku_storage::{ExistingPassword, InstanceDatabases, MessageStorage};
use secrecy::{ExposeSecret, SecretString};
use sqlx::postgres::PgPoolOptions;
use subtle::ConstantTimeEq;
use tracing::Instrument;

use config::Config;

/// How long a lookup waits for a registry connection, so an outage fails fast and Edge falls back
/// to its routing cache.
const REGISTRY_ACQUIRE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

/// How often Compute sweeps the local SQLite pool cache to close idle Instance pools.
const IDLE_POOL_EVICTION_INTERVAL: std::time::Duration = std::time::Duration::from_mins(1);

/// Each calling service's token is 32 random bytes encoded in hex.
const SERVICE_SECRET_LENGTH: usize = 64;
/// Allows a full address and a password encoded with JSON escapes.
const CREATE_MAIL_ACCOUNT_BODY_LIMIT: usize = 16 * 1024;
/// Limit the amount of data fed to the password hasher.
const MAX_MAIL_PASSWORD_LENGTH: usize = 1024;
/// RFC 9106 recommends a fresh 128-bit random salt per credential.
const MAIL_PASSWORD_SALT_LENGTH: usize = 16;

struct Compute {
    storage_quotas: storage_quotas::StorageQuotaLookup,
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
    credential_cache: sign_in::CredentialCache,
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
    let mut credential_cache_key = [0; sign_in::CREDENTIAL_CACHE_KEY_LENGTH];
    getrandom::fill(&mut credential_cache_key).context("cannot generate a credential cache key")?;
    let dns_resolver = match config.dns_server {
        Some(address) => haku_auth::dns::HickoryDnsResolver::from_name_server(address),
        None => haku_auth::dns::HickoryDnsResolver::from_system(),
    }?;
    let compute = Arc::new(Compute {
        sending_limits: config.sending_limits,
        submission_retention: config.submission_retention,
        outbox: outbox::OutboxPublisher::new(config.retry_window_days),
        credential_cache: sign_in::CredentialCache::new(&credential_cache_key),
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
        storage_quotas: storage_quotas::StorageQuotaLookup::Registry(registry.clone()),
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
    tokio::spawn(evict_idle_databases(Arc::clone(&compute)));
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

/// Builds the control plane's HTTP routes, behind its secret.
fn control_plane_routes(
    record_checks: Router<Arc<Compute>>,
    control_plane_secret: SecretString,
) -> Router<Arc<Compute>> {
    Router::new()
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
            RESET_MAIL_ACCOUNT_PASSWORD_PATH,
            post(reset_mail_account_password)
                .layer(DefaultBodyLimit::max(CREATE_MAIL_ACCOUNT_BODY_LIMIT)),
        )
        .route(
            haku_contract::DELETE_INSTANCE_PATH,
            post(instance_deletion::delete)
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
        .route(
            haku_contract::MAIL_ACCOUNTS_STORAGE_USAGE_PATH,
            post(storage_quotas::mail_accounts_usage).layer(DefaultBodyLimit::max(
                storage_quotas::MAIL_ACCOUNTS_STORAGE_USAGE_BODY_LIMIT,
            )),
        )
        .route_layer(middleware::from_fn_with_state(
            control_plane_secret,
            authenticate_service,
        ))
}

/// Builds the HTTP routes: the control plane's, Edge's and Worker's, each behind its own secret.
fn router(
    compute: Arc<Compute>,
    dns_resolver: impl haku_auth::dns::DnsResolver + 'static,
    edge_hostname: String,
    control_plane_secret: SecretString,
    edge_secret: SecretString,
    worker_secret: SecretString,
) -> Router {
    let record_checks = required_records::routes(Arc::clone(&compute), dns_resolver, edge_hostname);
    let control_plane = control_plane_routes(record_checks, control_plane_secret);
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
        .merge(access::routes())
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
    let span = tracing::info_span!(
        "request",
        request_id = request_id.map(tracing::field::display)
    );
    next.run(request).instrument(span).await
}

/// Reads Edge's request ID. Any other value is dropped, so a client cannot write
/// arbitrary text into the logs.
fn request_id(headers: &HeaderMap) -> Option<RequestId> {
    headers
        .get(REQUEST_ID_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<RequestId>().ok())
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

/// Refuses a Mail Account password that is empty or too long to hash.
fn require_password_length(password: &SecretString) -> Result<(), StatusCode> {
    if (1..=MAX_MAIL_PASSWORD_LENGTH).contains(&password.expose_secret().len()) {
        Ok(())
    } else {
        Err(StatusCode::UNPROCESSABLE_ENTITY)
    }
}

/// Hashes a Mail Account's new password with a fresh salt, off the async threads.
async fn hash_new_password(password: SecretString) -> Result<String, StatusCode> {
    let mut salt = [0; MAIL_PASSWORD_SALT_LENGTH];
    getrandom::fill(&mut salt).map_err(|cause| {
        internal_error_caused_by("cannot generate a mail credential salt", cause)
    })?;
    tokio::task::spawn_blocking(move || hash_password(&password, &salt))
        .await
        .map_err(|cause| internal_error_caused_by("mail credential hashing task failed", cause))?
        .map_err(|cause| internal_error_caused_by("cannot hash mail credential", cause))
}

async fn create_mail_account(
    State(compute): State<Arc<Compute>>,
    request: Result<Json<CreateMailAccountRequest>, axum::extract::rejection::JsonRejection>,
) -> Result<(StatusCode, Json<CreateMailAccountResponse>), StatusCode> {
    // JSON rejection details can contain rejected input, including a credential.
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    require_password_length(&request.password)?;
    let instance_id = compute
        .authorized_route(request.address.domain(), request.instance_id)
        .await?
        .ok_or(StatusCode::NOT_FOUND)?;

    let password_hash = hash_new_password(request.password).await?;
    let outcome = compute
        .databases
        .provision_mail_account(
            instance_id,
            request.id,
            &request.address,
            &password_hash,
            if request.replace_password {
                ExistingPassword::Replace
            } else {
                ExistingPassword::Keep
            },
        )
        .await
        .map_err(|cause| internal_error_caused_by("cannot store mail account", cause))?;
    if outcome.created || request.replace_password {
        routing::account_changed(&compute).await;
    }
    let status = if outcome.created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((
        status,
        Json(CreateMailAccountResponse {
            created: outcome.created,
            id: outcome.id,
        }),
    ))
}

async fn remove_mail_account(
    State(compute): State<Arc<Compute>>,
    Json(request): Json<RemoveMailAccountRequest>,
) -> Result<StatusCode, StatusCode> {
    // An Instance deletion that failed halfway leaves mail accounts whose domains no longer route.
    let instance_id = compute
        .authorized_route(request.address.domain(), request.instance_id)
        .await?
        .unwrap_or(request.instance_id);
    let removed = compute
        .databases
        .remove_mail_account(instance_id, request.id)
        .await
        .map_err(|cause| internal_error_caused_by("cannot remove mail account", cause))?;
    if removed {
        routing::account_changed(&compute).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn reset_mail_account_password(
    State(compute): State<Arc<Compute>>,
    request: Result<Json<ResetMailAccountPasswordRequest>, axum::extract::rejection::JsonRejection>,
) -> Result<StatusCode, StatusCode> {
    // JSON rejection details can contain rejected input, including a credential.
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    require_password_length(&request.password)?;
    let instance_id = compute
        .authorized_route(request.address.domain(), request.instance_id)
        .await?
        .ok_or(StatusCode::NOT_FOUND)?;

    let password_hash = hash_new_password(request.password).await?;
    let updated = compute
        .databases
        .reset_mail_account_password(instance_id, request.id, &password_hash)
        .await
        .map_err(|cause| internal_error_caused_by("cannot update mail account password", cause))?;
    if !updated {
        return Err(StatusCode::NOT_FOUND);
    }
    routing::account_changed(&compute).await;
    Ok(StatusCode::NO_CONTENT)
}

impl Compute {
    /// Answers `NOT_FOUND` for an Instance the platform registry does not have. An Instance that a
    /// failed deletion left without routes still has its Mail Accounts, so routes do not matter.
    async fn require_instance(&self, id: InstanceId) -> Result<(), StatusCode> {
        sqlx::query_scalar::<_, Text<InstanceId>>("SELECT id FROM instances WHERE id = $1")
            .bind(Text(id))
            .fetch_optional(&self.registry)
            .await
            .map_err(|cause| internal_error_caused_by("cannot look up instance", cause))?
            .map(|_instance| ())
            .ok_or(StatusCode::NOT_FOUND)
    }

    /// Resolves the instance a domain is routed to in the platform registry.
    async fn route(&self, domain: &str) -> Result<Option<InstanceId>, StatusCode> {
        sqlx::query_scalar::<_, Text<InstanceId>>(
            "SELECT instance_id FROM domain_routes WHERE domain = $1",
        )
        .bind(domain)
        .fetch_optional(&self.registry)
        .await
        .map(|instance| instance.map(Text::into_inner))
        .map_err(|cause| internal_error_caused_by("cannot resolve a domain route", cause))
    }

    /// Resolves a domain's route like [`Self::route`], and refuses one that leads to an Instance
    /// other than the one the control plane authorized.
    async fn authorized_route(
        &self,
        domain: &str,
        authorized: InstanceId,
    ) -> Result<Option<InstanceId>, StatusCode> {
        let routed = self.route(domain).await?;
        if routed.is_some_and(|instance_id| instance_id != authorized) {
            tracing::warn!(
                event = "mail_account.instance_mismatch",
                instance_id = %authorized,
                "refused a Mail Account change outside the authorized Instance"
            );
            return Err(StatusCode::PRECONDITION_FAILED);
        }
        Ok(routed)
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

/// Periodically closes idle local Instance Database pools even when no new Instance opens.
async fn evict_idle_databases(compute: Arc<Compute>) {
    let mut tick = tokio::time::interval(IDLE_POOL_EVICTION_INTERVAL);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tick.tick().await;
        let _evicted = compute.databases.evict_idle().await;
    }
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
pub(crate) mod tests {
    use std::{net::SocketAddr, sync::Arc};

    use argon2::{ARGON2ID_IDENT, Argon2, PasswordHash, PasswordVerifier};
    use secrecy::{ExposeSecret, SecretString};

    use axum::http::{HeaderMap, HeaderValue};
    use haku_auth::dns::testing::FakeDns;
    use haku_contract::{
        CHECK_RECORDS_PATH, DELETE_INSTANCE_PATH, DKIM_PATH, PREPARE_TEST_SEND_PATH,
        READ_MESSAGE_METADATA_PATH, RELEASE_TEST_SEND_PATH, REQUEST_ID_HEADER,
        RemoveMailAccountRequest, SUBMISSION_STATUS_PATH, SUBMIT_MESSAGE_PATH,
    };
    use sqlx::{
        PgPool,
        postgres::{PgConnectOptions, PgPoolOptions},
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::{Compute, MAIL_PASSWORD_SALT_LENGTH, hash_password, request_id, router};

    pub(crate) async fn post(
        address: std::net::SocketAddr,
        path: &str,
        token: Option<&str>,
        body: Option<&str>,
    ) -> anyhow::Result<String> {
        post_with_headers(address, path, token, "", body).await
    }

    /// Posts with more headers, each ending in CRLF.
    pub(crate) async fn post_with_headers(
        address: std::net::SocketAddr,
        path: &str,
        token: Option<&str>,
        headers: &str,
        body: Option<&str>,
    ) -> anyhow::Result<String> {
        let mut stream = tokio::net::TcpStream::connect(address).await?;
        let authorization = token.map_or_else(String::new, |token| {
            format!("Authorization: Bearer {token}\r\n")
        });
        let content_type = body.map_or("", |_| "Content-Type: application/json\r\n");
        let body = body.unwrap_or_default();
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: compute\r\n{authorization}{content_type}{headers}\
             Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len(),
        );
        stream.write_all(request.as_bytes()).await?;
        let mut response = String::new();
        stream.read_to_string(&mut response).await?;
        Ok(response)
    }

    /// The one connection to a test registry that holds only what `tables` creates, or `None` when
    /// no test registry is configured.
    ///
    /// `tables` creates temporary tables, which no other connection can see. An unqualified name
    /// never falls back to a shared table, so a table missing from `tables` is an error.
    pub(crate) async fn private_registry(tables: &'static str) -> anyhow::Result<Option<PgPool>> {
        let Some(url) = haku_jobs::testing::registry_url() else {
            return Ok(None);
        };
        let options: PgConnectOptions = url.parse()?;
        let registry = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(options.options([("search_path", "pg_temp")]))
            .await?;
        sqlx::raw_sql(tables).execute(&registry).await?;
        Ok(Some(registry))
    }

    /// A Compute using a [`private_registry`], or `None` when no test registry is configured.
    pub(crate) async fn compute_with_registry(
        tables: &'static str,
    ) -> anyhow::Result<Option<(tempfile::TempDir, Compute)>> {
        let Some(registry) = private_registry(tables).await? else {
            return Ok(None);
        };
        let (directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let mut compute = Arc::into_inner(compute).expect("the only handle to Compute");
        compute.storage_quotas =
            crate::storage_quotas::StorageQuotaLookup::Registry(registry.clone());
        compute.registry = registry;
        Ok(Some((directory, compute)))
    }

    /// A Compute whose registry has an empty routing table, or `None` when no test registry is
    /// configured.
    pub(crate) async fn registry_compute() -> anyhow::Result<Option<(tempfile::TempDir, Compute)>> {
        compute_with_registry(
            "CREATE TEMP TABLE domains (LIKE public.domains INCLUDING ALL);
             CREATE TEMP VIEW domain_routes AS SELECT name AS domain, instance_id FROM domains;",
        )
        .await
    }

    pub(crate) async fn serve(compute: Arc<Compute>) -> anyhow::Result<SocketAddr> {
        let application = router(
            compute,
            FakeDns::default(),
            EDGE_HOSTNAME.to_owned(),
            SecretString::from("c".repeat(64)),
            SecretString::from("e".repeat(64)),
            SecretString::from("a".repeat(64)),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let address = listener.local_addr()?;
        tokio::spawn(async move { axum::serve(listener, application).await });
        Ok(address)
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
                DELETE_INSTANCE_PATH,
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
            (
                READ_MESSAGE_METADATA_PATH,
                &edge,
                [&control_plane, &worker],
                missing_json,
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

    #[tokio::test]
    async fn removes_a_mail_account_whose_domain_no_longer_routes() -> anyhow::Result<()> {
        let Some((_directory, compute)) = compute_with_registry(
            "CREATE TEMP TABLE domain_routes (domain text, instance_id text)",
        )
        .await?
        else {
            return Ok(());
        };
        let compute = std::sync::Arc::new(compute);
        let instance_id = haku_id::InstanceId::generate();
        let address: haku_core::email_address::EmailAddress = "mail@example.test".parse()?;
        let id = compute
            .databases
            .provision_mail_account(
                instance_id,
                None,
                &address,
                "hash",
                haku_storage::ExistingPassword::Keep,
            )
            .await?
            .id;

        for _attempt in 0..2 {
            let request = RemoveMailAccountRequest {
                instance_id,
                id,
                address: address.clone(),
            };
            let removed = super::remove_mail_account(
                axum::extract::State(std::sync::Arc::clone(&compute)),
                axum::Json(request),
            )
            .await;
            assert_eq!(removed, Ok(axum::http::StatusCode::NO_CONTENT));
            assert!(
                !compute
                    .databases
                    .mail_account_exists(instance_id, &address)
                    .await?
            );
        }
        Ok(())
    }

    pub(crate) const EDGE_HOSTNAME: &str = "mx.example.test";

    #[test]
    fn request_id_keeps_a_request_id_and_drops_anything_else() {
        let mut headers = HeaderMap::new();
        headers.insert(
            REQUEST_ID_HEADER,
            HeaderValue::from_static("req_01jcap8t00efzr8r4w2zj6m7qk"),
        );
        assert_eq!(
            request_id(&headers).map(|id| id.to_string()).as_deref(),
            Some("req_01jcap8t00efzr8r4w2zj6m7qk")
        );
        for other in [
            "forged event=job.claimed",
            "0f8fad5b-d9cb-469f-a165-70867728950e",
            "inst_01jcap8t00efzr8r4w2zj6m7qk",
        ] {
            headers.insert(REQUEST_ID_HEADER, HeaderValue::from_static(other));
            assert_eq!(request_id(&headers), None, "{other}");
        }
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
