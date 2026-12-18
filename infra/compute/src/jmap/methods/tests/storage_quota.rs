//! Storage Quota responses against real account storage and registry limits.

use anyhow::{Context, Result};
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;

use super::{Fixture, address, instance, seed_upload};

fn using_storage_quota() -> Value {
    json!([
        "urn:ietf:params:jmap:core",
        "urn:ietf:params:jmap:mail",
        "urn:ietf:params:jmap:quota"
    ])
}

#[tokio::test]
async fn client_reads_only_its_mail_account_storage_quota() -> Result<()> {
    let fixture = Fixture::new().await?;
    let _upload = seed_upload(&fixture, b"Subject: Unimported\r\n\r\nDraft\r\n").await?;
    fixture.deliver(1, "Quota", 1).await?;
    let replies = fixture
        .request_using(
            json!([
                "urn:ietf:params:jmap:core",
                "urn:ietf:params:jmap:mail",
                "urn:ietf:params:jmap:quota"
            ]),
            json!([
                ["Quota/get", {"accountId":fixture.account()}, "own"],
                ["Quota/get", {"accountId":"other"}, "other"]
            ]),
        )
        .await?;
    assert_eq!(replies[0][0], "Quota/get");
    let list = replies[0][1]["list"].as_array().context("quota list")?;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["resourceType"], "octets");
    assert_eq!(list[0]["scope"], "account");
    assert_eq!(list[0]["types"], json!(["Email"]));
    assert_eq!(list[0]["used"], 99);
    assert_eq!(list[0]["hardLimit"], 9_007_199_254_740_991_u64);
    assert_eq!(replies[1][1]["type"], "accountNotFound");
    Ok(())
}

#[tokio::test]
async fn quota_changes_reports_usage_after_delivery_and_supports_result_references() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let using = using_storage_quota();
    let before = fixture
        .request_using(
            using.clone(),
            json!([["Quota/get", {"accountId":account}, "0"]]),
        )
        .await?;
    let state = &before[0][1]["state"];
    let id = &before[0][1]["list"][0]["id"];

    fixture.deliver(1, "Quota", 1).await?;
    let replies = fixture
        .request_using(
            using.clone(),
            json!([
                ["Quota/changes", {"accountId":account, "sinceState":state, "maxChanges":1}, "changes"],
                ["Quota/get", {
                    "accountId":account,
                    "#ids":{"resultOf":"changes", "name":"Quota/changes", "path":"/updated"},
                    "#properties":{"resultOf":"changes", "name":"Quota/changes", "path":"/updatedProperties"}
                }, "get"]
            ]),
        )
        .await?;
    let new_state = &replies[1][1]["state"];
    assert_eq!(
        replies[0],
        json!(["Quota/changes", {
            "accountId":account, "oldState":state, "newState":new_state, "hasMoreChanges":false,
            "created":[], "updated":[id], "destroyed":[], "updatedProperties":["used"]
        }, "changes"])
    );
    assert_ne!(state, new_state);
    assert_eq!(replies[1][1]["list"], json!([{"id":id, "used":99}]));

    let replies = fixture
        .request_using(
            using,
            json!([
                ["Quota/changes", {"accountId":account, "sinceState":new_state}, "same"],
                ["Quota/changes", {"accountId":account, "sinceState":"unknown"}, "unknown"],
                ["Quota/changes", {"accountId":account, "sinceState":new_state, "maxChanges":0}, "zero"]
            ]),
        )
        .await?;
    assert_eq!(replies[0][1]["updated"], json!([]));
    assert_eq!(replies[0][1]["newState"], *new_state);
    assert_eq!(replies[1][1]["type"], "cannotCalculateChanges");
    assert_eq!(replies[2][1]["type"], "invalidArguments");
    Ok(())
}

#[tokio::test]
async fn quota_changes_reports_registry_limit_updates_without_mail_writes() -> Result<()> {
    let Ok(url) = std::env::var("HAKU_TEST_REGISTRY_URL") else {
        return Ok(());
    };
    let mut fixture = Fixture::new().await?;
    let registry = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await?;
    sqlx::query("CREATE TEMP TABLE instances (LIKE public.instances INCLUDING ALL)")
        .execute(&registry)
        .await?;
    sqlx::query("INSERT INTO instances (id, mail_account_storage_default_bytes) VALUES ($1, 500)")
        .bind(uuid::Uuid::from(instance()))
        .execute(&registry)
        .await?;
    sqlx::query("CREATE TEMP TABLE mail_account_storage_limits (LIKE public.mail_account_storage_limits INCLUDING ALL)")
        .execute(&registry)
        .await?;
    sqlx::query("INSERT INTO mail_account_storage_limits (instance_id, address, bytes) VALUES ($1, $2, 1000), ($3, $2, 30), ($1, 'other@example.test', 40)")
        .bind(uuid::Uuid::from(instance()))
        .bind(address()?.as_str())
        .bind(uuid::Uuid::from_u128(8))
        .execute(&registry)
        .await?;
    fixture.storage_quotas = crate::storage_quotas::StorageQuotaLookup::Registry(registry.clone());
    let account = fixture.account();
    let using = using_storage_quota();
    let replies = fixture
        .request_using(
            using.clone(),
            json!([["Quota/get", {"accountId":account}, "0"]]),
        )
        .await?;
    let old = &replies[0][1];
    let quota = old["list"]
        .as_array()
        .and_then(|list| list.first())
        .context("quota")?;
    assert_eq!(quota["hardLimit"], 1000);

    sqlx::query("DELETE FROM mail_account_storage_limits WHERE instance_id = $1 AND address = $2")
        .bind(uuid::Uuid::from(instance()))
        .bind(address()?.as_str())
        .execute(&registry)
        .await?;
    let replies = fixture
        .request_using(
            using,
            json!([
                ["Quota/changes", {"accountId":account, "sinceState":old["state"]}, "changes"],
                ["Quota/get", {"accountId":account}, "get"]
            ]),
        )
        .await?;
    assert_eq!(replies[0][1]["updated"], json!([quota["id"]]));
    assert_eq!(replies[0][1].get("updatedProperties"), Some(&Value::Null));
    assert_ne!(replies[0][1]["newState"], old["state"]);
    assert_eq!(replies[0][1]["newState"], replies[1][1]["state"]);
    assert_eq!(replies[1][1]["list"][0]["hardLimit"], 500);
    Ok(())
}
