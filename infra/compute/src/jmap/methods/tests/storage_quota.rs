//! Storage Quota responses against real account storage and registry limits.

use anyhow::{Context, Result};
use haku_id::{InstanceId, MessageId};
use serde_json::{Value, json};
use sqlx::{postgres::PgPoolOptions, types::Text};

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
    sqlx::query(
        "INSERT INTO instances (id, organization_id, primary_domain_id, mail_account_storage_default_bytes) VALUES ($1, 'org_00000000000000000000000000', 'dom_00000000000000000000000000', 500)",
    )
        .bind(Text(instance()))
        .execute(&registry)
        .await?;
    sqlx::query("CREATE TEMP TABLE mail_accounts (LIKE public.mail_accounts INCLUDING ALL)")
        .execute(&registry)
        .await?;
    sqlx::query("CREATE TEMP TABLE mail_account_storage_limits (LIKE public.mail_account_storage_limits INCLUDING ALL)")
        .execute(&registry)
        .await?;
    let account_id = haku_id::MailAccountId::from_u128(1);
    let other_instance_account_id = haku_id::MailAccountId::from_u128(2);
    let other_account_id = haku_id::MailAccountId::from_u128(3);
    sqlx::query(
        "INSERT INTO mail_accounts (id, instance_id, address, domain)
         VALUES ($1, $4, $6, 'example.test'),
                ($2, $5, $6, 'example.test'),
                ($3, $4, 'other@example.test', 'example.test')",
    )
    .bind(Text(account_id))
    .bind(Text(other_instance_account_id))
    .bind(Text(other_account_id))
    .bind(Text(instance()))
    .bind(Text(InstanceId::from_u128(8)))
    .bind(address()?.as_str())
    .execute(&registry)
    .await?;
    sqlx::query("INSERT INTO mail_account_storage_limits (mail_account_id, bytes) VALUES ($1, 1000), ($2, 30), ($3, 40)")
        .bind(Text(account_id))
        .bind(Text(other_instance_account_id))
        .bind(Text(other_account_id))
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

    sqlx::query("DELETE FROM mail_account_storage_limits WHERE mail_account_id = $1")
        .bind(Text(account_id))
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

#[tokio::test]
async fn refused_drafts_and_extracted_imports_leave_no_message_objects() -> Result<()> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use haku_core::storage_quota::StorageLimits;
    use haku_protocol::jmap::email::part_blob_id;
    use haku_storage::MessageObjectKey;

    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let mailbox = fixture
        .databases
        .mailboxes(instance(), &fixture.mail_account_id)
        .await?
        .mailboxes
        .remove(0)
        .id;
    let embedded = b"Subject: Attached Message\r\n\r\nHello\r\n";
    let parent = format!(
        "Subject: Parent\r\nContent-Type: application/octet-stream\r\n\
         Content-Transfer-Encoding: base64\r\n\r\n{}\r\n",
        STANDARD.encode(embedded),
    );
    let parent_key = fixture
        .message_storage
        .put(instance(), parent.as_bytes())
        .await?;
    fixture
        .databases
        .deliver_message(
            instance(),
            &address()?,
            &haku_storage::MessageDelivery {
                message: crate::message_index::index_message(
                    MessageId::from_u128(1),
                    parent.as_bytes(),
                    1,
                ),
                fingerprint: haku_storage::DeliveryFingerprint::of(parent.as_bytes()),
            },
            StorageLimits::default(),
        )
        .await?
        .context("parent delivered")?;
    let parent_path = fixture.message_storage.object_path(instance(), &parent_key);
    let object_dir = parent_path.parent().context("message object directory")?;
    let blob_id = part_blob_id(parent_key.as_str(), 0);

    let calls = json!([
        ["Email/import", {"accountId": account, "emails": {
            "part": {"blobId": blob_id, "mailboxIds": {mailbox.to_string(): true}}
        }}, "import"],
        ["Email/set", {"accountId": account, "create": {
            "draft": {"mailboxIds": {mailbox.to_string(): true}, "subject": "Draft"}
        }}, "draft"]
    ]);

    let size = u64::try_from(parent.len())?;
    for (limits, detail) in [
        (
            StorageLimits {
                mail_account: Some(size),
                instance: None,
            },
            "The mail account's storage is full",
        ),
        (
            StorageLimits {
                mail_account: None,
                instance: Some(size),
            },
            "The organization's storage is full",
        ),
    ] {
        fixture
            .storage_quotas
            .set_limits(instance(), &address()?, limits)?;
        let responses = fixture.request(calls.clone()).await?;
        for (response, id) in responses.iter().zip(["part", "draft"]) {
            assert_eq!(
                response[1]["notCreated"][id]["type"], "overQuota",
                "{response}"
            );
            assert_eq!(response[1]["notCreated"][id]["description"], detail);
        }
        let objects = std::fs::read_dir(object_dir)?.collect::<std::io::Result<Vec<_>>>()?;
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].path(), parent_path);
    }

    fixture
        .storage_quotas
        .set_limits(instance(), &address()?, StorageLimits::default())?;
    let accepted = fixture.request(calls).await?;
    assert_eq!(
        accepted[0][1]["created"]["part"]["blobId"],
        MessageObjectKey::of(embedded).as_str()
    );
    assert!(accepted[1][1]["created"]["draft"]["blobId"].is_string());
    Ok(())
}
