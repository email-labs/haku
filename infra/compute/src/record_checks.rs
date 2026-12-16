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
use haku_core::email_address::is_domain_name;
use haku_storage::{InstanceId, SelectorRecord};

use crate::{Compute, dkim, internal_error_caused_by};

/// Bounds the encoded Instance, Domain and ownership token together.
const CHECK_RECORDS_BODY_LIMIT: usize = 4 * 1024;
/// RFC 1035's 255-octet wire name, expressed without the root label and trailing dot.
const MAX_DNS_NAME_LENGTH: usize = 253;
/// DNS label reserved for the ownership TXT record in the Required Records spec (#259).
const OWNERSHIP_LABEL_PREFIX: &str = "_haku.";
/// TXT value prefix for the ownership token in the Required Records spec (#259).
const OWNERSHIP_VALUE_PREFIX: &str = "haku-verification=";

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
    if !is_domain_name(&request.domain) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let domain = request.domain.to_ascii_lowercase();
    let name = format!("{OWNERSHIP_LABEL_PREFIX}{domain}");
    if name.len() > MAX_DNS_NAME_LENGTH {
        return Err(StatusCode::BAD_REQUEST);
    }
    let expected_value = format!("{OWNERSHIP_VALUE_PREFIX}{}", request.token);
    let now = dkim::unix_seconds()?;
    let (ownership_lookup, mx_lookup, dkim_checks) = tokio::join!(
        state.dns.txt_records(&name),
        state.dns.mx_hosts(&domain),
        check_dkim_records(
            &state.compute,
            &state.dns,
            InstanceId::from(request.instance_id),
            &domain,
            now,
        ),
    );
    let mut records = vec![
        check_txt(ownership_lookup, name, expected_value),
        check_mx(mx_lookup, domain, state.edge_hostname.clone()),
    ];
    records.extend(dkim_checks?);
    Ok(Json(records))
}

async fn check_dkim_records<R: DnsResolver>(
    compute: &Compute,
    dns: &R,
    instance: InstanceId,
    domain: &str,
    now: i64,
) -> Result<Vec<RecordCheck>, StatusCode> {
    if compute.route(domain).await? != Some(instance) {
        return Ok(Vec::new());
    }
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
    check_record(
        dns.txt_records(&name).await,
        RequiredRecordType::Txt,
        name,
        record_value(&selector.public_key_spki_der),
        |records, _expected| {
            if verify_record(records, &selector.public_key_spki_der).is_ok() {
                records.first()
            } else {
                None
            }
        },
        |chunks| found_txt(chunks),
    )
}

fn check_txt(
    lookup: Result<Vec<Vec<Vec<u8>>>, DnsLookupError>,
    name: String,
    expected_value: String,
) -> RecordCheck {
    check_record(
        lookup,
        RequiredRecordType::Txt,
        name,
        expected_value,
        |records, expected| {
            records
                .iter()
                .find(|chunks| chunks.iter().flatten().copied().eq(expected.bytes()))
        },
        |chunks| found_txt(chunks),
    )
}

fn found_txt(chunks: &[Vec<u8>]) -> String {
    // DNS TXT strings can contain binary bytes. PostgreSQL text cannot hold NUL.
    String::from_utf8_lossy(&chunks.concat()).replace('\0', "\\0")
}

fn check_mx(
    lookup: Result<Vec<String>, DnsLookupError>,
    name: String,
    expected_value: String,
) -> RecordCheck {
    check_record(
        lookup,
        RequiredRecordType::Mx,
        name,
        expected_value,
        |hosts, expected| {
            let expected = expected.strip_suffix('.').unwrap_or(expected);
            hosts.iter().find(|host| {
                host.strip_suffix('.')
                    .unwrap_or(host)
                    .eq_ignore_ascii_case(expected)
            })
        },
        Clone::clone,
    )
}

fn check_record<T>(
    lookup: Result<Vec<T>, DnsLookupError>,
    record_type: RequiredRecordType,
    name: String,
    expected_value: String,
    find_match: impl for<'a> FnOnce(&'a [T], &str) -> Option<&'a T>,
    found: impl FnOnce(&T) -> String,
) -> RecordCheck {
    let (result, found_value) = match lookup {
        Err(cause) => {
            tracing::warn!(
                event = "record_check.lookup_failed",
                %name,
                ?record_type,
                ?cause,
                "DNS lookup failed and the Record Check result is unknown"
            );
            (RecordCheckResult::Unknown, None)
        }
        Ok(records) if records.is_empty() => (RecordCheckResult::Missing, None),
        Ok(records) => match find_match(&records, &expected_value) {
            Some(matching) => (RecordCheckResult::Passes, Some(found(matching))),
            None => (RecordCheckResult::Mismatched, records.first().map(found)),
        },
    };
    RecordCheck {
        record_type,
        name,
        expected_value,
        found_value,
        result,
    }
}
