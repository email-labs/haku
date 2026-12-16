//! Control-plane endpoint for checking a Domain's Required Records.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::post,
};
use futures_util::future::join_all;
use haku_auth::{
    dkim::{record_name, record_value, verify_record},
    dns::{DnsLookupError, DnsResolver},
};
use haku_contract::{
    CHECK_RECORDS_PATH, CheckRecordsRequest, RecordCheck, RecordCheckResult, RequiredRecordType,
};
use haku_core::email_address::EmailAddress;
use haku_storage::{InstanceId, SelectorRecord};

use crate::{Compute, dkim, internal_error_caused_by};

/// Bounds the encoded Instance, Domain and ownership token together.
const CHECK_RECORDS_BODY_LIMIT: usize = 4 * 1024;
/// RFC 1035's 255-octet wire name, expressed without the root label and trailing dot.
const MAX_DNS_NAME_LENGTH: usize = 253;
const OWNERSHIP_LABEL_PREFIX: &str = "_haku.";

struct RecordChecks<R> {
    compute: Arc<Compute>,
    dns: R,
    edge_hostname: String,
}

/// Builds the Record Check route with the configured DNS resolver and Edge hostname.
pub(crate) fn routes<S: Clone + Send + Sync + 'static, R: DnsResolver + 'static>(
    compute: Arc<Compute>,
    dns: R,
    edge_hostname: String,
) -> Router<S> {
    Router::new()
        .route(
            CHECK_RECORDS_PATH,
            post(check_records::<R>).layer(DefaultBodyLimit::max(CHECK_RECORDS_BODY_LIMIT)),
        )
        .with_state(Arc::new(RecordChecks {
            compute,
            dns,
            edge_hostname,
        }))
}

async fn check_records<R: DnsResolver>(
    State(state): State<Arc<RecordChecks<R>>>,
    Json(request): Json<CheckRecordsRequest>,
) -> Result<Json<Vec<RecordCheck>>, StatusCode> {
    // Apply the same domain syntax as Mail Account routing.
    let address = format!("x@{}", request.domain)
        .parse::<EmailAddress>()
        .map_err(|_invalid_domain| StatusCode::BAD_REQUEST)?;
    let domain = address.domain();
    let name = format!("{OWNERSHIP_LABEL_PREFIX}{domain}");
    if name.len() > MAX_DNS_NAME_LENGTH {
        return Err(StatusCode::BAD_REQUEST);
    }
    let expected_value = format!("haku-verification={}", request.token);
    let (ownership_lookup, mx_lookup, dkim_checks) = tokio::join!(
        state.dns.txt_records(&name),
        state.dns.mx_hosts(domain),
        check_dkim_records(
            &state.compute,
            &state.dns,
            InstanceId::from(request.instance_id),
            domain,
        ),
    );
    let (txt_result, txt_found) = check_txt(ownership_lookup, &expected_value);
    let (mx_result, mx_found) = check_mx(mx_lookup, &state.edge_hostname);
    let mut records = vec![
        RecordCheck {
            record_type: RequiredRecordType::Txt,
            name,
            found_value: txt_found,
            expected_value,
            result: txt_result,
        },
        RecordCheck {
            record_type: RequiredRecordType::Mx,
            name: domain.to_owned(),
            found_value: mx_found,
            expected_value: state.edge_hostname.clone(),
            result: mx_result,
        },
    ];
    records.extend(dkim_checks?);
    Ok(Json(records))
}

async fn check_dkim_records<R: DnsResolver>(
    compute: &Compute,
    dns: &R,
    instance: InstanceId,
    domain: &str,
) -> Result<Vec<RecordCheck>, StatusCode> {
    if compute.route(domain).await? != Some(instance) {
        return Ok(Vec::new());
    }
    let now = dkim::unix_seconds()?;
    let stored = compute
        .databases
        .dkim_domain(instance, domain)
        .await
        .map_err(|cause| internal_error_caused_by("cannot read DKIM selectors", cause))?;
    Ok(join_all(
        stored
            .selectors
            .iter()
            .filter(|selector| dkim::requires_record(selector, now))
            .map(|selector| check_dkim_record(dns, domain, selector)),
    )
    .await)
}

async fn check_dkim_record<R: DnsResolver>(
    dns: &R,
    domain: &str,
    selector: &SelectorRecord,
) -> RecordCheck {
    let name = record_name(&selector.name, domain);
    let (result, found_value) = match dns.txt_records(&name).await {
        Err(_lookup_failure) => (RecordCheckResult::Unknown, None),
        Ok(records) if records.is_empty() => (RecordCheckResult::Missing, None),
        Ok(records) => {
            let result = if verify_record(&records, &selector.public_key_spki_der).is_ok() {
                RecordCheckResult::Passes
            } else {
                RecordCheckResult::Mismatched
            };
            (result, records.first().map(|chunks| found_txt(chunks)))
        }
    };
    RecordCheck {
        record_type: RequiredRecordType::Txt,
        name,
        expected_value: record_value(&selector.public_key_spki_der),
        found_value,
        result,
    }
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
            records.first().map(|chunks| found_txt(chunks)),
        ),
    }
}

fn found_txt(chunks: &[Vec<u8>]) -> String {
    // DNS TXT strings can contain binary bytes. PostgreSQL text cannot hold NUL.
    String::from_utf8_lossy(&chunks.concat()).replace('\0', "\\0")
}

fn check_mx(
    lookup: Result<Vec<String>, DnsLookupError>,
    expected: &str,
) -> (RecordCheckResult, Option<String>) {
    match lookup {
        Err(_lookup_failure) => (RecordCheckResult::Unknown, None),
        Ok(hosts) if hosts.is_empty() => (RecordCheckResult::Missing, None),
        Ok(hosts) => {
            let expected = expected.strip_suffix('.').unwrap_or(expected);
            let matching = hosts.iter().find(|host| {
                host.strip_suffix('.')
                    .unwrap_or(host)
                    .eq_ignore_ascii_case(expected)
            });
            if let Some(host) = matching {
                (RecordCheckResult::Passes, Some(host.clone()))
            } else {
                (RecordCheckResult::Mismatched, hosts.into_iter().next())
            }
        }
    }
}
