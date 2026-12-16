//! Control-plane endpoint for checking a Domain's Required Records.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::post,
};
use haku_auth::dns::{DnsLookupError, DnsResolver};
use haku_contract::{
    CHECK_RECORDS_PATH, CheckRecordsRequest, RecordCheck, RecordCheckResult, RequiredRecordType,
};
use haku_core::email_address::EmailAddress;

/// Bounds the encoded Instance, Domain and ownership token together.
const CHECK_RECORDS_BODY_LIMIT: usize = 4 * 1024;
/// RFC 1035's 255-octet wire name, expressed without the root label and trailing dot.
const MAX_DNS_NAME_LENGTH: usize = 253;
const OWNERSHIP_LABEL_PREFIX: &str = "_haku.";

/// Builds the Record Check route with the configured DNS resolver.
pub(crate) fn routes<S: Clone + Send + Sync + 'static, R: DnsResolver + 'static>(
    dns: R,
) -> Router<S> {
    Router::new()
        .route(
            CHECK_RECORDS_PATH,
            post(check_records::<R>).layer(DefaultBodyLimit::max(CHECK_RECORDS_BODY_LIMIT)),
        )
        .with_state(Arc::new(dns))
}

async fn check_records<R: DnsResolver>(
    State(dns): State<Arc<R>>,
    Json(request): Json<CheckRecordsRequest>,
) -> Result<Json<[RecordCheck; 1]>, StatusCode> {
    // Apply the same domain syntax as Mail Account routing.
    let address = format!("x@{}", request.domain)
        .parse::<EmailAddress>()
        .map_err(|_invalid_domain| StatusCode::BAD_REQUEST)?;
    let name = format!("{OWNERSHIP_LABEL_PREFIX}{}", address.domain());
    if name.len() > MAX_DNS_NAME_LENGTH {
        return Err(StatusCode::BAD_REQUEST);
    }
    let expected_value = format!("haku-verification={}", request.token);
    let (result, found_value) = check_txt(dns.txt_records(&name).await, &expected_value);
    Ok(Json([RecordCheck {
        record_type: RequiredRecordType::Txt,
        name,
        found_value,
        expected_value,
        result,
    }]))
}

fn check_txt(
    lookup: Result<Vec<Vec<Vec<u8>>>, DnsLookupError>,
    expected: &str,
) -> (RecordCheckResult, Option<String>) {
    match lookup {
        Err(_lookup_failure) => (RecordCheckResult::Unknown, None),
        Ok(records) if records.is_empty() => (RecordCheckResult::Missing, None),
        Ok(records)
            if records
                .iter()
                .any(|chunks| chunks.iter().flatten().copied().eq(expected.bytes())) =>
        {
            (RecordCheckResult::Passes, Some(expected.to_owned()))
        }
        Ok(records) => (
            RecordCheckResult::Mismatched,
            records.first().map(|chunks| {
                // DNS TXT strings can contain binary bytes. PostgreSQL text cannot hold NUL.
                String::from_utf8_lossy(&chunks.concat()).replace('\0', "\\0")
            }),
        ),
    }
}
