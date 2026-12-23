//! Prepares, queues and releases isolated Test Send Message Objects.

use std::sync::Arc;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use haku_contract::{
    PrepareTestSendRequest, PrepareTestSendResponse, ReleaseTestSendRequest, TestSendErrorResponse,
};
use haku_core::submission::SubmissionRejection;
use haku_id::TestSendId;
use haku_jobs::{
    claims::JobRegistryError,
    test_send::producer::{self, AvailableSlot, TestSendSlot},
};
use haku_protocol::submission::prepare_submission;

use crate::{Compute, internal_error_caused_by};

/// A fixed 7-bit body, with a leading dot to exercise the same DATA escaping as regular mail.
const TEST_BODY: &str = "This is a Haku Test Send.\r\n.No reply is needed.";
/// Separates RFC 5322 header fields and the body.
const CRLF: &str = "\r\n";

/// Why a Test Send was not queued.
pub(crate) enum Refusal {
    /// The status alone describes the refusal.
    Status(StatusCode),
    /// The Test Send Message could not be prepared.
    Preparation(SubmissionRejection),
}

impl From<StatusCode> for Refusal {
    fn from(status: StatusCode) -> Self {
        Self::Status(status)
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        match self {
            Self::Status(status) => status.into_response(),
            Self::Preparation(reason) => (
                if reason == SubmissionRejection::TooLarge {
                    StatusCode::PAYLOAD_TOO_LARGE
                } else if matches!(
                    reason,
                    SubmissionRejection::BareLineEnding
                        | SubmissionRejection::WhitespaceBeforeHeaderColon
                ) {
                    StatusCode::UNPROCESSABLE_ENTITY
                } else {
                    StatusCode::SERVICE_UNAVAILABLE
                },
                Json(TestSendErrorResponse {
                    error: reason.as_str().to_owned(),
                }),
            )
                .into_response(),
        }
    }
}

pub(crate) async fn prepare(
    State(compute): State<Arc<Compute>>,
    request: Result<Json<PrepareTestSendRequest>, JsonRejection>,
) -> Result<Response, Refusal> {
    // JSON rejection details can echo the rejected input, so only the status is returned.
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    if !request.domain.eq_ignore_ascii_case(request.from.domain()) {
        return Err(StatusCode::BAD_REQUEST.into());
    }
    let test_id = request.test_id;
    match queue(&compute, request).await {
        Ok(None) => Ok((
            StatusCode::ACCEPTED,
            Json(PrepareTestSendResponse { test_id }),
        )
            .into_response()),
        Ok(Some(test_id)) => Ok((
            StatusCode::CONFLICT,
            Json(PrepareTestSendResponse { test_id }),
        )
            .into_response()),
        Err(refusal) => Err(refusal),
    }
}

/// One registry transaction reserves the Domain and publishes the Job after the file is durable.
async fn queue(
    compute: &Compute,
    request: PrepareTestSendRequest,
) -> Result<Option<TestSendId>, Refusal> {
    let slot = match producer::lock_slot(&compute.registry, &request)
        .await
        .map_err(|error| registry_error(&error))?
    {
        TestSendSlot::Available(slot) => slot,
        TestSendSlot::NoOwner => return Err(StatusCode::NOT_FOUND.into()),
        TestSendSlot::OwnershipChanged => return Err(StatusCode::PRECONDITION_FAILED.into()),
        TestSendSlot::IdMismatch => return Err(StatusCode::BAD_REQUEST.into()),
        TestSendSlot::Existing(id) => return Ok((id != request.test_id).then_some(id)),
    };
    store_job(compute, slot, &request).await?;
    tracing::info!(
        event = "sending.test_queued",
        test_id = %request.test_id,
        instance_id = %request.expected_instance_id,
        "queued Test Send"
    );
    Ok(None)
}

async fn store_job(
    compute: &Compute,
    slot: AvailableSlot<'_>,
    request: &PrepareTestSendRequest,
) -> Result<(), Refusal> {
    let owner = request.expected_instance_id;
    let credential = compute
        .databases
        .mail_account_credential(owner, &request.from)
        .await
        .map_err(|error| internal_error_caused_by("cannot read the sending Mail Account", error))?
        .ok_or(StatusCode::NOT_FOUND)?;
    let reservation = slot
        .reserve()
        .await
        .map_err(|error| registry_error(&error))?
        .ok_or(StatusCode::PRECONDITION_FAILED)?;
    let source = message(request, reservation.timestamp());
    let prepared =
        prepare_submission(&request.from, source.as_bytes(), b"").map_err(Refusal::Preparation)?;
    let bytes = compute
        .prepare_outbound_message(
            owner,
            request.from.domain(),
            source.len(),
            prepared,
            reservation.connection(),
        )
        .await
        .map_err(Refusal::Preparation)?
        .bytes;
    let size = i64::try_from(bytes.len())
        .map_err(|error| internal_error_caused_by("cannot encode Test Send size", error))?;
    let key = compute
        .test_message_storage
        .put(owner, &bytes)
        .await
        .map_err(|error| internal_error_caused_by("cannot store the Test Send Message", error))?;
    reservation
        .enqueue(credential.id, key.as_str(), size)
        .await
        .map_err(|error| registry_error(&error))?;
    Ok(())
}

fn message(request: &PrepareTestSendRequest, timestamp: i64) -> String {
    let date = mail_parser::DateTime::from_timestamp(timestamp).to_rfc822();
    let PrepareTestSendRequest {
        test_id, from, to, ..
    } = request;
    let domain = from.domain();
    format!(
        "From: <{from}>{CRLF}To: <{to}>{CRLF}Date: {date}{CRLF}\
         Message-ID: <{test_id}@{domain}>{CRLF}Subject: Haku Test Send{CRLF}\
         MIME-Version: 1.0{CRLF}Content-Type: text/plain; charset=us-ascii{CRLF}\
         Content-Transfer-Encoding: 7bit{CRLF}{CRLF}{TEST_BODY}"
    )
}

pub(crate) async fn release(
    State(compute): State<Arc<Compute>>,
    Json(ReleaseTestSendRequest { test_id }): Json<ReleaseTestSendRequest>,
) -> Result<StatusCode, StatusCode> {
    let object = producer::completed_object(&compute.registry, test_id)
        .await
        .map_err(|error| registry_error(&error))?;
    if let Some((instance, key)) = object {
        let key = key
            .parse()
            .map_err(|error| internal_error_caused_by("invalid Test Send object key", error))?;
        compute
            .test_message_storage
            .remove(instance, &key)
            .await
            .map_err(|error| internal_error_caused_by("cannot release Test Send object", error))?;
        producer::clear_object(&compute.registry, test_id, instance)
            .await
            .map_err(|error| registry_error(&error))?;
    }
    Ok(StatusCode::NO_CONTENT)
}

fn registry_error(error: &JobRegistryError) -> StatusCode {
    // PostgreSQL diagnostics can contain the inserted row, including envelope addresses.
    tracing::error!(
        event = "sending.test_registry_failed",
        sqlstate = error.sqlstate().as_deref(),
        "Test Send registry operation failed"
    );
    StatusCode::INTERNAL_SERVER_ERROR
}

#[cfg(test)]
mod tests {
    use axum::{
        Json,
        body::{Body, to_bytes},
        extract::{FromRequest, Request, State},
        http::{StatusCode, header::CONTENT_TYPE},
        response::{IntoResponse, Response},
    };
    use haku_contract::PrepareTestSendRequest;
    use haku_id::{InstanceId, TestSendId, WorkerId};
    use haku_storage::{DkimMode, NewSelector, SendingLimits};
    use sqlx::{postgres::PgPoolOptions, types::Text};

    use super::{prepare, queue};
    use crate::submission::tests::Fixture;

    async fn answer(response: Response) -> anyhow::Result<(StatusCode, Vec<u8>)> {
        let status = response.status();
        let body = to_bytes(response.into_body(), 4096).await?;
        Ok((status, body.to_vec()))
    }

    #[tokio::test]
    async fn haku_managed_dkim_without_a_kek_is_temporarily_refused() -> anyhow::Result<()> {
        let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
            return Ok(());
        };
        let (_directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let mut compute = std::sync::Arc::into_inner(compute).expect("the only handle");
        // The temporary catalog is visible only to this endpoint's registry connection.
        compute.registry = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await?;
        sqlx::raw_sql(
            r#"CREATE TEMP TABLE sending_catalog (LIKE public.sending_catalog INCLUDING ALL);
               INSERT INTO sending_catalog (connections, assignments, refreshed_at, worker_id)
               VALUES ('{"provider":{"kind":"external_smtp"}}', '{}', now(), 'wkr_00000000000000000000000001');"#,
        )
        .execute(&compute.registry)
        .await?;
        let instance = InstanceId::generate();
        let domain = format!(
            "dkim-{}.example.test",
            instance.to_string().replace('_', "-")
        );
        let from: haku_core::email_address::EmailAddress = format!("sender@{domain}").parse()?;
        compute
            .databases
            .provision_mail_account(
                instance,
                None,
                &from,
                "hash",
                haku_storage::ExistingPassword::Keep,
            )
            .await?;
        let selector = NewSelector {
            name: "mail".to_owned(),
            public_key_spki_der: vec![1; 32],
            private_key_nonce: vec![2; 12],
            private_key_ciphertext: vec![3; 64],
            kek_id: "kek".to_owned(),
        };
        compute
            .databases
            .dkim_stage(instance, &domain, &selector, 1)
            .await?;
        compute
            .databases
            .dkim_activate(instance, &domain, "mail", "kek", 2, 0)
            .await?;
        compute
            .databases
            .dkim_set_mode(instance, &domain, DkimMode::HakuManaged, "kek", 3, 0)
            .await?;
        sqlx::query(
            "INSERT INTO organizations (id, name, slug) VALUES ('org_00000000000000000000000000', 'Test', 'org_00000000000000000000000000') ON CONFLICT DO NOTHING",
        )
        .execute(&compute.registry)
        .await?;
        sqlx::query(
            "WITH claim AS (INSERT INTO domain_claims (id, domain, instance_id, token) VALUES ($2, $3, $1, $2))
         INSERT INTO instances (id, organization_id, primary_domain_id) VALUES ($1, 'org_00000000000000000000000000', $2)",
    )
    .bind(Text(instance))
    .bind(Text(haku_id::DomainId::generate()))
    .bind(&domain)
            .execute(&compute.registry)
            .await?;
        sqlx::query("INSERT INTO domains (name, instance_id) VALUES ($1, $2)")
            .bind(&domain)
            .bind(Text(instance))
            .execute(&compute.registry)
            .await?;
        let registry = compute.registry.clone();

        let request = PrepareTestSendRequest {
            test_id: TestSendId::generate(),
            expected_instance_id: instance,
            domain: domain.clone(),
            from,
            to: "recipient@example.net".parse()?,
            connection: "provider".to_owned(),
        };
        let response = prepare(State(std::sync::Arc::new(compute)), Ok(Json(request)))
            .await
            .into_response();
        let (status, body) = answer(response).await?;

        sqlx::query("DELETE FROM domains WHERE name = $1")
            .bind(&domain)
            .execute(&registry)
            .await?;
        sqlx::query("DELETE FROM instances WHERE id = $1")
            .bind(Text(instance))
            .execute(&registry)
            .await?;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body)?,
            serde_json::json!({"error": "dkim_kek_missing"})
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_rejected_request_body_carries_no_refusal_code() -> anyhow::Result<()> {
        let (_directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let request = Request::builder()
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))?;
        let rejection = Json::<PrepareTestSendRequest>::from_request(request, &()).await;
        let rejection = rejection.expect_err("an empty object is not a request");

        let response = prepare(State(compute), Err(rejection))
            .await
            .into_response();

        assert_eq!(
            answer(response).await?,
            (StatusCode::UNPROCESSABLE_ENTITY, Vec::new())
        );
        Ok(())
    }

    #[tokio::test]
    async fn test_send_is_accepted_when_both_storage_quotas_are_full() -> anyhow::Result<()> {
        let Some(fixture) = Fixture::new(SendingLimits::default()).await? else {
            return Ok(());
        };
        let instance = fixture.instance;
        let domain = format!(
            "test-{}.example.test",
            instance.to_string().replace('_', "-")
        );
        let sender = format!("sender@{domain}").parse()?;
        fixture.mail_account(&sender).await?;
        let registry = &fixture.compute.registry;
        let mut ownership = registry.begin().await?;
        sqlx::query(
            "INSERT INTO public.organizations (id, name, slug) VALUES ('org_00000000000000000000000000', 'Test', 'org_00000000000000000000000000') ON CONFLICT DO NOTHING",
        )
        .execute(&mut *ownership)
        .await?;
        sqlx::query(
            "WITH claim AS (INSERT INTO public.domain_claims (id, domain, instance_id, token) VALUES ($2, $3, $1, $2))
         INSERT INTO public.instances (id, organization_id, primary_domain_id, storage_limit) VALUES ($1, 'org_00000000000000000000000000', $2, 0)",
        )
            .bind(Text(instance))
            .bind(Text(haku_id::DomainId::generate()))
            .bind(&domain)
            .execute(&mut *ownership)
            .await?;
        sqlx::query("INSERT INTO public.domains (name, instance_id) VALUES ($1, $2)")
            .bind(&domain)
            .bind(Text(instance))
            .execute(&mut *ownership)
            .await?;
        ownership.commit().await?;
        sqlx::query("UPDATE instances SET storage_limit = 0")
            .execute(registry)
            .await?;
        let account_id = haku_id::MailAccountId::generate();
        sqlx::query(
            "INSERT INTO mail_accounts (id, instance_id, address, domain) VALUES ($1, $2, $3, $4)",
        )
        .bind(Text(account_id))
        .bind(Text(instance))
        .bind(sender.as_str())
        .bind(&domain)
        .execute(registry)
        .await?;
        sqlx::query(
            "INSERT INTO mail_account_storage_limits (mail_account_id, bytes) VALUES ($1, 0)",
        )
        .bind(Text(account_id))
        .execute(registry)
        .await?;
        sqlx::query(
            "INSERT INTO sending_catalog (connections, assignments, refreshed_at, worker_id)
             VALUES ('{\"test\":{\"kind\":\"external_smtp\"}}', '{}', now(), $1)",
        )
        .bind(Text(WorkerId::generate()))
        .execute(registry)
        .await?;
        let request = PrepareTestSendRequest {
            test_id: TestSendId::generate(),
            expected_instance_id: instance,
            domain: domain.clone(),
            from: sender.clone(),
            to: "recipient@example.net".parse()?,
            connection: "test".to_owned(),
        };

        let result = queue(&fixture.compute, request).await;
        sqlx::query("DELETE FROM public.domains WHERE name = $1")
            .bind(&domain)
            .execute(registry)
            .await?;
        sqlx::query("DELETE FROM public.instances WHERE id = $1")
            .bind(Text(instance))
            .execute(registry)
            .await?;
        assert!(matches!(result, Ok(None)));
        let databases = &fixture.compute.databases;
        assert_eq!(
            databases
                .instance_storage_usage(fixture.instance, 1_800_000_000)
                .await?,
            0
        );
        assert_eq!(
            databases
                .mail_account_storage_usage(fixture.instance, &sender)
                .await?,
            Some(0)
        );
        fixture.cleanup().await
    }
}
