//! A Domain's Required Records, and the Record Checks that compare them with DNS.
//!
//! [`required_records`] produces the records a Domain must publish as data, and
//! [`check`] looks each one up. The control-plane route is a thin entry point over both.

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
    CHECK_RECORDS_PATH, CheckRecordsRequest, RecordCheck, RecordCheckPurpose, RecordCheckResult,
    RequiredRecordType,
};
use haku_core::email_address::is_domain_name;
use haku_id::InstanceId;

use crate::{Compute, dkim, internal_error_caused_by};

/// Bounds the encoded Instance, Domain and ownership token together.
const CHECK_RECORDS_BODY_LIMIT: usize = 4 * 1024;
/// RFC 1035's 255-octet wire name, expressed without the root label and trailing dot.
const MAX_DNS_NAME_LENGTH: usize = 253;
/// DNS label reserved for the ownership TXT record in the Required Records spec (#259).
const OWNERSHIP_LABEL_PREFIX: &str = "_haku.";
/// TXT value prefix for the ownership token in the Required Records spec (#259).
const OWNERSHIP_VALUE_PREFIX: &str = "haku-verification=";

/// What a Required Record is for, and what a published record must carry to match it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Purpose {
    /// The TXT record that proves the Domain's owner allowed the claim.
    Ownership,
    /// The MX record that sends the Domain's mail to Edge.
    Mx,
    /// The TXT record of one DKIM selector, verified against its public key.
    Dkim { public_key_spki_der: Vec<u8> },
}

/// A DNS record the Domain must publish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RequiredRecord {
    pub(crate) purpose: Purpose,
    pub(crate) record_type: RequiredRecordType,
    pub(crate) name: String,
    pub(crate) expected_value: String,
}

/// Why a Domain's Required Records cannot be produced.
#[derive(Debug)]
pub(crate) enum RequiredRecordsError {
    /// The Domain is not a domain name, or its ownership record's name would be too long for DNS.
    InvalidDomain,
    /// Compute could not read the Domain's route or DKIM selectors. The cause is already logged.
    Unavailable,
}

/// Produces the Required Records of `domain` for `instance` and the claim's ownership `token`.
///
/// The ownership and MX records come first. Each pending, active or still-in-grace retiring
/// DKIM selector adds a TXT record once the Domain routes to `instance`.
pub(crate) async fn required_records(
    compute: &Compute,
    instance: InstanceId,
    domain: &str,
    token: &str,
    edge_hostname: &str,
    now: i64,
) -> Result<Vec<RequiredRecord>, RequiredRecordsError> {
    if !is_domain_name(domain) {
        return Err(RequiredRecordsError::InvalidDomain);
    }
    let domain = domain.to_ascii_lowercase();
    let ownership_name = format!("{OWNERSHIP_LABEL_PREFIX}{domain}");
    if ownership_name.len() > MAX_DNS_NAME_LENGTH {
        return Err(RequiredRecordsError::InvalidDomain);
    }
    let mut records = vec![
        RequiredRecord {
            purpose: Purpose::Ownership,
            record_type: RequiredRecordType::Txt,
            name: ownership_name,
            expected_value: format!("{OWNERSHIP_VALUE_PREFIX}{token}"),
        },
        RequiredRecord {
            purpose: Purpose::Mx,
            record_type: RequiredRecordType::Mx,
            name: domain.clone(),
            expected_value: edge_hostname.to_owned(),
        },
    ];
    records.extend(
        dkim_records(compute, instance, &domain, now)
            .await
            .map_err(|_logged| RequiredRecordsError::Unavailable)?,
    );
    Ok(records)
}

async fn dkim_records(
    compute: &Compute,
    instance: InstanceId,
    domain: &str,
    now: i64,
) -> Result<Vec<RequiredRecord>, StatusCode> {
    if compute.route(domain).await? != Some(instance) {
        return Ok(Vec::new());
    }
    let stored = compute
        .databases
        .dkim_domain(instance, domain)
        .await
        .map_err(|cause| internal_error_caused_by("cannot read DKIM selectors", cause))?;
    Ok(stored
        .selectors
        .into_iter()
        .filter(|selector| dkim::requires_record(selector, now))
        .map(|selector| RequiredRecord {
            record_type: RequiredRecordType::Txt,
            name: record_name(&selector.name, domain),
            expected_value: record_value(&selector.public_key_spki_der),
            purpose: Purpose::Dkim {
                public_key_spki_der: selector.public_key_spki_der,
            },
        })
        .collect())
}

/// Looks up each Required Record and returns its Record Check, in the same order.
///
/// A failed lookup makes only that record's check unknown.
pub(crate) async fn check<R: DnsResolver>(
    dns: &R,
    records: Vec<RequiredRecord>,
) -> Vec<RecordCheck> {
    join_all(records.into_iter().map(|record| check_one(dns, record))).await
}

async fn check_one<R: DnsResolver>(dns: &R, record: RequiredRecord) -> RecordCheck {
    match &record.purpose {
        Purpose::Ownership => {
            let lookup = dns.txt_records(&record.name).await;
            check_record(
                lookup,
                &record,
                RecordCheckPurpose::Ownership,
                |records, expected| {
                    records
                        .iter()
                        .find(|chunks| chunks.iter().flatten().copied().eq(expected.bytes()))
                },
                |chunks| found_txt(chunks),
            )
        }
        Purpose::Mx => {
            let lookup = dns.mx_hosts(&record.name).await;
            check_record(
                lookup,
                &record,
                RecordCheckPurpose::Mx,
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
        Purpose::Dkim {
            public_key_spki_der,
        } => {
            let lookup = dns.txt_records(&record.name).await;
            check_record(
                lookup,
                &record,
                RecordCheckPurpose::Dkim,
                |records, _expected| {
                    if verify_record(records, public_key_spki_der).is_ok() {
                        records.first()
                    } else {
                        None
                    }
                },
                |chunks| found_txt(chunks),
            )
        }
    }
}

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
    let now = dkim::unix_seconds()?;
    let records = required_records(
        &state.compute,
        request.instance_id,
        &request.domain,
        &request.token,
        &state.edge_hostname,
        now,
    )
    .await
    .map_err(|error| match error {
        RequiredRecordsError::InvalidDomain => StatusCode::BAD_REQUEST,
        RequiredRecordsError::Unavailable => StatusCode::INTERNAL_SERVER_ERROR,
    })?;
    Ok(Json(check(&state.dns, records).await))
}

fn found_txt(chunks: &[Vec<u8>]) -> String {
    // DNS TXT strings can contain binary bytes. PostgreSQL text cannot hold NUL.
    String::from_utf8_lossy(&chunks.concat()).replace('\0', "\\0")
}

fn check_record<T>(
    lookup: Result<Vec<T>, DnsLookupError>,
    record: &RequiredRecord,
    purpose: RecordCheckPurpose,
    find_match: impl for<'a> FnOnce(&'a [T], &str) -> Option<&'a T>,
    found: impl FnOnce(&T) -> String,
) -> RecordCheck {
    let RequiredRecord {
        record_type,
        name,
        expected_value,
        ..
    } = record;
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
        Ok(records) => match find_match(&records, expected_value) {
            Some(matching) => (RecordCheckResult::Passes, Some(found(matching))),
            None => (RecordCheckResult::Mismatched, records.first().map(found)),
        },
    };
    RecordCheck {
        purpose,
        record_type: *record_type,
        name: name.clone(),
        expected_value: expected_value.clone(),
        found_value,
        result,
    }
}

#[cfg(test)]
mod tests {
    use std::{net::SocketAddr, sync::Arc};

    use haku_auth::dns::testing::FakeDns;
    use haku_contract::{CHECK_RECORDS_PATH, DKIM_PATH};
    use haku_id::InstanceId;
    use haku_storage::NewSelector;
    use secrecy::SecretString;
    use serde_json::{Value, json};
    use sqlx::{postgres::PgPoolOptions, types::Text};

    use crate::{
        Compute, router,
        tests::{EDGE_HOSTNAME, post},
    };

    const OWNERSHIP_NAME: &str = "_haku.example.test";
    const OWNERSHIP_VALUE: &str = "haku-verification=claim-token";
    const DOMAIN: &str = "example.test";
    const CLAIM_INSTANCE: InstanceId = InstanceId::from_u128(1);
    const DKIM_KEK_ID: &str = "test-kek";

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

    async fn checked_records(
        address: SocketAddr,
        instance_id: InstanceId,
    ) -> anyhow::Result<Value> {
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
            .dkim_stage(CLAIM_INSTANCE, DOMAIN, &selector, 1)
            .await?;
        Ok(())
    }

    async fn seed_selector_history(compute: &Compute) -> anyhow::Result<()> {
        let instance = CLAIM_INSTANCE;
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
            .bind(Text(CLAIM_INSTANCE))
            .execute(&compute.registry)
            .await?;
        assert_eq!(
            checked_records(address, InstanceId::from_u128(2)).await?,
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
            assert_eq!(check["purpose"], "dkim");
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
                "purpose": "ownership",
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
    async fn a_failed_lookup_is_unknown_for_its_record_only() -> anyhow::Result<()> {
        let dns = FakeDns::default();
        dns.fail_txt(OWNERSHIP_NAME);
        dns.set_mx("example.test", Some(vec!["mx.example.test.".into()]));
        let Some(records) = check_records(dns).await? else {
            return Ok(());
        };
        assert_eq!(records[0]["result"], "unknown");
        assert_eq!(records[1]["result"], "passes");
        assert_eq!(records[1]["found_value"], "mx.example.test.");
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
                "purpose": "mx",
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

    #[tokio::test]
    async fn record_check_refuses_a_domain_whose_ownership_name_exceeds_the_dns_limit()
    -> anyhow::Result<()> {
        let (_directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let address = serve_record_checks(compute, FakeDns::default()).await?;
        // 248 octets: a valid domain name, but `_haku.` takes it to 254.
        let label = "a".repeat(63);
        let domain = format!("{label}.{label}.{label}.{}.test", "a".repeat(51));
        let body =
            json!({ "instance_id": CLAIM_INSTANCE, "domain": domain, "token": "claim-token" });
        let response = post(
            address,
            CHECK_RECORDS_PATH,
            Some(&"c".repeat(64)),
            Some(&body.to_string()),
        )
        .await?;
        assert!(
            response.starts_with("HTTP/1.1 400 Bad Request\r\n"),
            "{response}"
        );
        Ok(())
    }
}
