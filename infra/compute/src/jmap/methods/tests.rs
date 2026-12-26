//! JMAP calls against a real instance database and message storage.

use anyhow::{Context, Result};
use haku_core::{email_address::EmailAddress, storage_quota::StorageLimits};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId};

use haku_protocol::jmap::{Limits, request::parse_request};
use haku_storage::{
    DeliveryFingerprint, InstanceDatabases, MessageDelivery, MessageStorage, NewMessage, NewUpload,
};
use serde_json::{Value, json};

use super::{Reader, execute};

mod storage_quota;

struct Fixture {
    _directory: tempfile::TempDir,
    databases: InstanceDatabases,
    message_storage: MessageStorage,
    mail_account_id: MailAccountId,
    storage_quotas: crate::storage_quotas::StorageQuotaLookup,
}

const INSTANCE: u128 = 7;

fn instance() -> InstanceId {
    InstanceId::from_u128(INSTANCE)
}

fn address() -> Result<EmailAddress> {
    Ok("reader@example.test".parse()?)
}

impl Fixture {
    async fn new() -> Result<Self> {
        let directory = tempfile::tempdir()?;
        let databases = InstanceDatabases::new(directory.path().join("instances"));
        tokio::fs::create_dir_all(directory.path().join("instances")).await?;
        let message_storage = MessageStorage::new(directory.path().join("messages"));
        databases
            .provision_mail_account(
                instance(),
                None,
                &address()?,
                "hash",
                haku_storage::ExistingPassword::Keep,
            )
            .await?;
        let mail_account_id = databases
            .mail_account_credential(instance(), &address()?)
            .await?
            .context("mail account exists")?
            .id;
        Ok(Self {
            _directory: directory,
            databases,
            message_storage,
            mail_account_id,
            storage_quotas: crate::storage_quotas::StorageQuotaLookup::in_memory(),
        })
    }

    async fn deliver(&self, id: u128, subject: &str, received_at: i64) -> Result<()> {
        let bytes = format!(
            "From: Sender <sender@outside.test>\r\nSubject: {subject}\r\n\
             Message-ID: <{id}@outside.test>\r\n\r\nBody of {subject}\r\n"
        );
        let key = self
            .message_storage
            .put(instance(), bytes.as_bytes())
            .await?;
        self.databases
            .deliver_message(
                instance(),
                &address()?,
                &MessageDelivery {
                    message: NewMessage {
                        id: MessageId::from_u128(id),
                        message_object: key,
                        imap_metadata: haku_core::message::ImapMetadata::default(),
                        size: u64::try_from(bytes.len())?,
                        received_at,
                        subject: Some(subject.to_owned()),
                        header_message_id: Some(format!("{id}@outside.test")),
                        references: Vec::new(),
                        headers: Vec::new(),
                        sent_date: None,
                    },
                    fingerprint: DeliveryFingerprint::of(bytes.as_bytes()),
                },
                StorageLimits::default(),
            )
            .await?
            .context("mail account exists")?;
        Ok(())
    }

    /// Sends one request and returns the method responses.
    async fn request(&self, calls: Value) -> Result<Vec<Value>> {
        self.request_using(
            json!(["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"]),
            calls,
        )
        .await
    }

    async fn request_using(&self, using: Value, calls: Value) -> Result<Vec<Value>> {
        let body = serde_json::to_vec(&json!({"using": using, "methodCalls": calls}))?;
        let request = parse_request(&body, &Limits::DEFAULT)?;
        let mail = Reader {
            compute: None,
            databases: &self.databases,
            message_storage: &self.message_storage,
            storage_quotas: &self.storage_quotas,
            registry: None,
            instance_id: instance(),
            mail_account_id: &self.mail_account_id,
            limits: &Limits::DEFAULT,
        };
        let response = serde_json::to_value(execute(&mail, request, "s".into()).await)?;
        Ok(response["methodResponses"]
            .as_array()
            .context("method responses")?
            .clone())
    }

    fn account(&self) -> String {
        self.mail_account_id.to_string()
    }
}

#[tokio::test]
async fn client_reads_new_mail_through_result_references() -> Result<()> {
    let fixture = Fixture::new().await?;
    fixture.deliver(1, "First", 100).await?;
    fixture.deliver(2, "Second", 200).await?;
    let account = fixture.account();
    let responses = fixture
        .request(json!([
            ["Email/query", {"accountId": account,
                             "sort": [{"property": "receivedAt", "isAscending": false}],
                             "calculateTotal": true}, "q"],
            ["Email/get", {"accountId": account, "properties": ["subject", "threadId", "preview"],
                           "#ids": {"resultOf": "q", "name": "Email/query", "path": "/ids"}}, "g"],
            ["Thread/get", {"accountId": account,
                            "#ids": {"resultOf": "g", "name": "Email/get", "path": "/list/*/threadId"}}, "t"]
        ]))
        .await?;
    assert_eq!(responses[0][1]["total"], 2);
    assert_eq!(responses[0][1]["queryState"], "2");
    let subjects: Vec<_> = responses[1][1]["list"]
        .as_array()
        .context("list")?
        .iter()
        .map(|email| email["subject"].clone())
        .collect();
    assert_eq!(subjects, [json!("Second"), json!("First")]);
    assert_eq!(responses[1][1]["list"][0]["preview"], "Body of Second");
    assert_eq!(responses[2][1]["list"].as_array().map(Vec::len), Some(2));
    Ok(())
}

#[tokio::test]
async fn email_query_matches_content_and_nested_conditions() -> Result<()> {
    let fixture = Fixture::new().await?;
    fixture.deliver(1, "First", 100).await?;
    fixture.deliver(2, "Second", 200).await?;
    let account = fixture.account();
    let responses = fixture.request(json!([
        ["Email/query", {"accountId": account, "filter": {"operator": "AND", "conditions": [
            {"from": "sender@outside.test"}, {"body": "second"},
            {"header": ["Subject", "second"]}, {"notKeyword": "$seen"}
        ]}}, "a"],
        ["Email/query", {"accountId": account, "filter": {"operator": "NOT", "conditions": [{"text": "First"}]}}, "b"],
        ["Email/get", {"accountId": account, "properties": ["subject"]}, "c"],
        ["Thread/get", {"accountId": account}, "d"]
    ])).await?;
    let second = MessageId::from_u128(2).to_string();
    assert_eq!(responses[0][1]["ids"], json!([second]));
    assert_eq!(responses[1][1]["ids"], json!([second]));
    assert_eq!(responses[2][1]["list"].as_array().map(Vec::len), Some(2));
    assert_eq!(responses[3][1]["list"].as_array().map(Vec::len), Some(2));
    Ok(())
}

#[tokio::test]
async fn email_query_matches_keyword_filters() -> Result<()> {
    let fixture = Fixture::new().await?;
    fixture.deliver(1, "First", 100).await?;
    fixture.deliver(2, "Second", 200).await?;
    let first = MessageId::from_u128(1).to_string();
    let second = MessageId::from_u128(2).to_string();
    let account = fixture.account();
    let responses = fixture.request(json!([
        ["Email/set", {"accountId": account, "update": {first.clone(): {"keywords/$seen": true}}}, "set"],
        ["Email/query", {"accountId": account, "filter": {"hasKeyword": "$SEEN"}}, "has"],
        ["Email/query", {"accountId": account, "filter": {"notKeyword": "$seen"}}, "not"],
        ["Email/query", {"accountId": account, "filter": {"someInThreadHaveKeyword": "$SEEN"}}, "thread"]
    ])).await?;
    assert_eq!(responses[1][1]["ids"], json!([first]));
    assert_eq!(responses[2][1]["ids"], json!([second]));
    assert_eq!(responses[3][1]["ids"], json!([first]));
    assert_eq!(responses[3][1]["canCalculateChanges"], false);
    Ok(())
}

#[tokio::test]
async fn mailbox_changes_report_count_updates_after_delivery() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let before = fixture
        .request(json!([["Mailbox/get", {"accountId": account}, "m"]]))
        .await?;
    let state = before[0][1]["state"].as_str().context("state")?.to_owned();
    let inbox = &before[0][1]["list"][0];
    assert_eq!(inbox["role"], "inbox");
    assert_eq!(inbox["totalEmails"], 0);
    fixture.deliver(1, "Hello", 100).await?;
    let after = fixture
        .request(json!([
            ["Mailbox/changes", {"accountId": account, "sinceState": state}, "c"],
            ["Mailbox/get", {"accountId": account, "properties": ["totalEmails"],
                             "#ids": {"resultOf": "c", "name": "Mailbox/changes", "path": "/updated"}}, "g"],
            ["Email/changes", {"accountId": account, "sinceState": state}, "e"]
        ]))
        .await?;
    assert_eq!(after[0][1]["updated"], json!([inbox["id"]]));
    assert_eq!(
        after[0][1]["updatedProperties"],
        json!([
            "totalEmails",
            "unreadEmails",
            "totalThreads",
            "unreadThreads"
        ])
    );
    assert_eq!(after[1][1]["list"][0]["totalEmails"], 1);
    assert_eq!(after[2][1]["created"].as_array().map(Vec::len), Some(1));
    assert_eq!(after[2][1]["newState"], "1");
    Ok(())
}

#[tokio::test]
async fn calls_outside_the_account_or_capabilities_fail_alone() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let responses = fixture
        .request_using(
            json!(["urn:ietf:params:jmap:core"]),
            json!([
                ["Core/echo", {"hello": true}, "e"],
                ["Mailbox/get", {"accountId": account}, "m"],
                ["Email/set", {"accountId": account}, "s"]
            ]),
        )
        .await?;
    assert_eq!(responses[0], json!(["Core/echo", {"hello": true}, "e"]));
    assert_eq!(responses[1][1]["type"], "unknownMethod");
    assert_eq!(responses[2][1]["type"], "unknownMethod");
    let other_account = fixture
        .request(json!([
            ["Mailbox/get", {"accountId": "0".repeat(32)}, "m"],
            ["Email/query", {"accountId": account, "filter": {"unknownCondition": "$seen"}}, "q"],
            ["Email/changes", {"accountId": account, "sinceState": "99"}, "c"]
        ]))
        .await?;
    assert_eq!(other_account[0][1]["type"], "accountNotFound");
    assert_eq!(other_account[1][1]["type"], "unsupportedFilter");
    assert_eq!(other_account[2][1]["type"], "cannotCalculateChanges");
    Ok(())
}

#[tokio::test]
async fn submission_changes_requires_the_submission_capability() -> Result<()> {
    let fixture = Fixture::new().await?;
    let responses = fixture
        .request(json!([["EmailSubmission/changes", {
            "accountId": fixture.account(), "sinceState": "0"
        }, "c"]]))
        .await?;
    assert_eq!(
        responses,
        [json!(["error", {"type": "unknownMethod"}, "c"])]
    );
    Ok(())
}

#[tokio::test]
async fn email_get_reports_unknown_ids_as_not_found() -> Result<()> {
    let fixture = Fixture::new().await?;
    fixture.deliver(1, "Only", 100).await?;
    let known = MessageId::from_u128(1).to_string();
    let missing = MessageId::from_u128(2).to_string();
    let responses = fixture
        .request(json!([["Email/get", {"accountId": fixture.account(),
            "ids": [known, missing, "not-an-id"], "properties": ["size"]}, "g"]]))
        .await?;
    assert_eq!(responses[0][1]["list"].as_array().map(Vec::len), Some(1));
    assert_eq!(responses[0][1]["notFound"], json!(["not-an-id", missing]));
    Ok(())
}

#[tokio::test]
async fn mailbox_set_create_update_query_and_destroy_work_end_to_end() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let created = fixture
        .request(json!([
            ["Mailbox/set", {
                "accountId": account,
                "ifInState": "0",
                "create": {
                    "child": {"name": "Projects", "parentId": "#parent", "sortOrder": 2},
                    "parent": {"name": "Work", "role": "archive", "sortOrder": 1, "isSubscribed": true}
                }
            }, "s1"],
            ["Mailbox/query", {
                "accountId": account,
                "sort": [{"property": "sortOrder", "isAscending": true}],
                "sortAsTree": true
            }, "q1"],
            ["Mailbox/get", {
                "accountId": account,
                "#ids": {"resultOf": "q1", "name": "Mailbox/query", "path": "/ids"}
            }, "g1"]
        ]))
        .await?;

    assert_eq!(created[0][1]["oldState"], "0");
    assert_eq!(created[0][1]["newState"], "1");
    let parent_id = created[0][1]["created"]["parent"]["id"]
        .as_str()
        .context("parent id")?
        .to_owned();
    let child_id = created[0][1]["created"]["child"]["id"]
        .as_str()
        .context("child id")?
        .to_owned();
    assert_eq!(created[0][1]["created"]["child"]["isSubscribed"], false);
    assert_eq!(created[2][1]["list"][1]["id"], parent_id);
    assert_eq!(created[2][1]["list"][2]["parentId"], parent_id);

    // Duplicate sibling name returns alreadyExists.
    let duplicate = fixture
        .request(json!([[
            "Mailbox/set",
            {"accountId": account, "create": {"dup": {"name": "Work"}}},
            "dup"
        ]]))
        .await?;
    assert_eq!(
        duplicate[0][1]["notCreated"]["dup"]["type"],
        "alreadyExists"
    );

    // State mismatch rejects before mutating.
    let mismatch = fixture
        .request(json!([[
            "Mailbox/set",
            {"accountId": account, "ifInState": "0", "destroy": [child_id]},
            "m"
        ]]))
        .await?;
    assert_eq!(mismatch[0][1]["type"], "stateMismatch");

    // Update name and destroy child then parent.
    let updated = fixture
        .request(json!([
            ["Mailbox/set", {
                "accountId": account,
                "update": { &child_id: {"name": "Active"} },
                "destroy": [&parent_id, &child_id]
            }, "u1"]
        ]))
        .await?;
    assert_eq!(
        updated[0][1]["notUpdated"][&child_id]["type"],
        "willDestroy"
    );
    assert_eq!(updated[0][1]["destroyed"], json!([child_id, parent_id]));
    Ok(())
}

#[tokio::test]
async fn mailbox_rights_protect_only_inbox_and_match_between_set_and_get() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let responses = fixture
        .request(json!([
            ["Mailbox/set", {"accountId": account, "create": {"work": {"name": "Work"}}}, "s"],
            ["Mailbox/get", {"accountId": account, "properties": ["role", "myRights"]}, "g"]
        ]))
        .await?;

    let rights = |may_rename_and_delete: bool| {
        json!({
            "mayReadItems": true,
            "mayAddItems": true,
            "mayRemoveItems": true,
            "maySetSeen": true,
            "maySetKeywords": true,
            "mayCreateChild": true,
            "mayRename": may_rename_and_delete,
            "mayDelete": may_rename_and_delete,
            "maySubmit": true,
        })
    };
    let created = &responses[0][1]["created"]["work"];
    assert_eq!(created["myRights"], rights(true));
    let mailboxes = responses[1][1]["list"].as_array().context("list")?;
    assert_eq!(mailboxes.len(), 2);
    let with_role = |role: Value| {
        mailboxes
            .iter()
            .find(|mailbox| mailbox["role"] == role)
            .context("a Mailbox with this role")
    };
    assert_eq!(with_role(json!("inbox"))?["myRights"], rights(false));
    assert_eq!(with_role(Value::Null)?["myRights"], rights(true));
    Ok(())
}

#[tokio::test]
async fn recreating_a_mailbox_restores_its_subscription_unless_the_client_refuses_it() -> Result<()>
{
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    for path in ["Restored", "Refused"] {
        fixture
            .databases
            .create_mailbox(instance(), &fixture.mail_account_id, path)
            .await?;
        fixture
            .databases
            .set_subscription(instance(), &fixture.mail_account_id, path, true)
            .await?;
        fixture
            .databases
            .delete_mailbox(instance(), &fixture.mail_account_id, path)
            .await?;
    }

    let responses = fixture
        .request(json!([
            ["Mailbox/set", {
                "accountId": account,
                "create": {
                    "restored": {"name": "Restored"},
                    "refused": {"name": "Refused", "isSubscribed": false},
                    "new": {"name": "New"}
                }
            }, "s"],
            ["Mailbox/get", {
                "accountId": account,
                "ids": ["#restored", "#refused", "#new"],
                "properties": ["name", "isSubscribed"]
            }, "g"]
        ]))
        .await?;

    let created = &responses[0][1]["created"];
    assert_eq!(created["restored"]["isSubscribed"], true);
    assert_eq!(created["new"]["isSubscribed"], false);
    assert!(
        created["refused"].get("isSubscribed").is_none(),
        "the client already knows the value it set"
    );
    let stored: Vec<_> = responses[1][1]["list"]
        .as_array()
        .context("list")?
        .iter()
        .map(|mailbox| (mailbox["name"].as_str(), mailbox["isSubscribed"].as_bool()))
        .collect();
    assert_eq!(
        stored,
        [
            (Some("Restored"), Some(true)),
            (Some("Refused"), Some(false)),
            (Some("New"), Some(false)),
        ]
    );
    Ok(())
}

fn assert_invalid_name(error: &Value) {
    assert_eq!(error["type"], "invalidProperties");
    assert_eq!(error["properties"], json!(["name"]));
}

#[tokio::test]
async fn mailbox_set_refuses_slash_and_top_level_inbox_on_create() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let inbox_id = fixture
        .databases
        .mailboxes(instance(), &fixture.mail_account_id)
        .await?
        .mailboxes[0]
        .id
        .to_string();

    let responses = fixture
        .request(json!([[
            "Mailbox/set",
            {
                "accountId": account,
                "create": {
                    "slash": {"name": "Work/Projects"},
                    "lower": {"name": "inbox"},
                    "mixed": {"name": "Inbox", "parentId": null},
                    "upper": {"name": "INBOX"},
                    "parent": {"name": "Work"},
                    "nestedLower": {"name": "inbox", "parentId": "#parent"},
                    "nestedUpper": {"name": "INBOX", "parentId": "#parent"},
                    "underInbox": {"name": "Inbox", "parentId": inbox_id}
                }
            },
            "c1"
        ]]))
        .await?;

    let body = &responses[0][1];
    for id in ["slash", "lower", "mixed", "upper"] {
        assert_invalid_name(&body["notCreated"][id]);
    }
    for id in ["parent", "nestedLower", "nestedUpper", "underInbox"] {
        assert!(body["created"][id]["id"].is_string(), "{id} created");
    }
    Ok(())
}

#[tokio::test]
async fn mailbox_set_refuses_slash_and_top_level_inbox_on_update_and_move() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let inbox_id = fixture
        .databases
        .mailboxes(instance(), &fixture.mail_account_id)
        .await?
        .mailboxes[0]
        .id
        .to_string();

    let seed = fixture
        .request(json!([[
            "Mailbox/set",
            {
                "accountId": account,
                "create": {
                    "work": {"name": "Work"},
                    "personal": {"name": "Personal"},
                    "other": {"name": "Other"},
                    "nested": {"name": "inbox", "parentId": "#work"}
                }
            },
            "seed"
        ]]))
        .await?;
    let work_id = seed[0][1]["created"]["work"]["id"]
        .as_str()
        .context("work id")?;
    let personal_id = seed[0][1]["created"]["personal"]["id"]
        .as_str()
        .context("personal id")?;
    let other_id = seed[0][1]["created"]["other"]["id"]
        .as_str()
        .context("other id")?;
    let nested_id = seed[0][1]["created"]["nested"]["id"]
        .as_str()
        .context("nested id")?;

    let update = fixture
        .request(json!([[
            "Mailbox/set",
            {
                "accountId": account,
                "update": {
                    work_id: {"name": "Work/Sub"},
                    personal_id: {"name": "Inbox"},
                    nested_id: {"parentId": null},
                    &inbox_id: {"name": "INBOX", "isSubscribed": true},
                    other_id: {"name": "Renamed"}
                }
            },
            "u1"
        ]]))
        .await?;
    let body = &update[0][1];
    assert_invalid_name(&body["notUpdated"][work_id]);
    assert_invalid_name(&body["notUpdated"][personal_id]);
    assert_invalid_name(&body["notUpdated"][nested_id]);
    assert!(body["updated"].get(&inbox_id).is_some());
    assert!(body["updated"].get(other_id).is_some());

    let rename_cases = fixture
        .request(json!([[
            "Mailbox/set",
            {
                "accountId": account,
                "update": {
                    work_id: {"name": "INBOX"},
                    personal_id: {"name": "inbox"},
                    nested_id: {"parentId": null, "name": "Notes"}
                }
            },
            "u2"
        ]]))
        .await?;
    let body2 = &rename_cases[0][1];
    assert_invalid_name(&body2["notUpdated"][work_id]);
    assert_invalid_name(&body2["notUpdated"][personal_id]);
    assert!(body2["updated"].get(nested_id).is_some());
    Ok(())
}

async fn seed_upload(fixture: &Fixture, raw: &[u8]) -> Result<String> {
    let blob_key = fixture.message_storage.put(instance(), raw).await?;
    let now = crate::delivery::received_at().context("system clock")?;
    fixture
        .databases
        .record_upload(
            instance(),
            &fixture.mail_account_id,
            NewUpload {
                blob_id: &blob_key,
                size: u64::try_from(raw.len())?,
                media_type: "message/rfc822",
                uploaded_at: now,
            },
            StorageLimits::default(),
        )
        .await?;
    Ok(blob_key.as_str().to_owned())
}

async fn assert_imported_searchable(fixture: &Fixture, mailbox_id: MailboxId) -> Result<()> {
    for criteria in [
        haku_core::imap::MailboxSearch::Header {
            name: "From".into(),
            value: "ada@outside.test".into(),
        },
        haku_core::imap::MailboxSearch::Header {
            name: "Subject".into(),
            value: "Imported thread".into(),
        },
        haku_core::imap::MailboxSearch::SentOn("2026-12-05".into()),
    ] {
        let found = fixture
            .databases
            .search_mailbox(instance(), &fixture.mail_account_id, mailbox_id, &criteria)
            .await?;
        assert_eq!(found.uids.len(), 1);
    }
    Ok(())
}

#[tokio::test]
async fn email_import_indexes_headers_and_sent_date_for_imap_search() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let raw = b"From: Ada <ada@outside.test>\r\n\
          Subject: Imported thread\r\n\
          Date: Sat, 5 Dec 2026 10:00:00 +0000\r\n\
          Message-ID: <imp-search@outside.test>\r\n\r\nHello import\r\n";
    let blob_key = seed_upload(&fixture, raw).await?;
    let responses = fixture
        .request(json!([
            ["Mailbox/set", {
                "accountId": account,
                "create": { "arch": {"name": "Archive", "role": "archive"} }
            }, "m1"],
            ["Email/import", {
                "accountId": account,
                "emails": {
                    "e1": { "blobId": blob_key, "mailboxIds": { "#arch": true } }
                }
            }, "i1"]
        ]))
        .await?;
    let archive_id = responses[0][1]["created"]["arch"]["id"]
        .as_str()
        .context("archive id")?;
    assert_imported_searchable(&fixture, archive_id.parse()?).await?;
    let mailbox = fixture
        .databases
        .mailbox_contents(instance(), &fixture.mail_account_id, "Archive")
        .await?
        .context("archive exists")?;
    let expected = haku_protocol::imap::message_metadata(raw);
    let metadata = fixture
        .databases
        .mailbox_message_metadata(
            instance(),
            &fixture.mail_account_id,
            mailbox.id,
            &[mailbox.messages[0].uid],
        )
        .await?;
    assert_eq!(metadata.len(), 1);
    assert_eq!(
        metadata[0].metadata.envelope.as_ref(),
        Some(&expected.envelope)
    );
    assert_eq!(
        metadata[0].metadata.body_structure.as_ref(),
        Some(&expected.body_structure)
    );
    Ok(())
}

#[tokio::test]
async fn blob_upload_email_import_and_email_set_update_and_destroy() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let blob_key = seed_upload(
        &fixture,
        b"From: Ada <ada@outside.test>\r\n\
          Subject: Imported thread\r\n\
          Message-ID: <imp-1@outside.test>\r\n\r\nHello import\r\n",
    )
    .await?;

    let responses = fixture
        .request(json!([
            ["Mailbox/set", {
                "accountId": account,
                "create": { "arch": {"name": "Archive", "role": "archive"} }
            }, "m1"],
            ["Email/import", {
                "accountId": account,
                "emails": {
                    "e1": {
                        "blobId": blob_key,
                        "mailboxIds": { "#arch": true },
                        "keywords": { "$seen": true }
                    },
                    "bad": {
                        "blobId": "0".repeat(64),
                        "mailboxIds": { "#arch": true }
                    }
                }
            }, "i1"],
            ["Email/get", {
                "accountId": account,
                "ids": ["#e1"],
                "properties": ["subject", "keywords", "mailboxIds"]
            }, "g1"]
        ]))
        .await?;

    let archive_id = responses[0][1]["created"]["arch"]["id"]
        .as_str()
        .context("archive id")?
        .to_owned();
    let imported_id = responses[1][1]["created"]["e1"]["id"]
        .as_str()
        .context("imported id")?
        .to_owned();
    assert_eq!(
        responses[1][1]["notCreated"]["bad"]["type"],
        "invalidProperties"
    );
    assert_eq!(
        responses[1][1]["notCreated"]["bad"]["properties"],
        json!(["blobId"])
    );
    assert_eq!(responses[2][1]["list"][0]["subject"], "Imported thread");
    assert_eq!(
        responses[2][1]["list"][0]["keywords"],
        json!({"$seen": true})
    );
    assert_eq!(
        responses[2][1]["list"][0]["mailboxIds"],
        json!({ &archive_id: true })
    );

    let state_before_set = responses[1][1]["newState"]
        .as_str()
        .context("state")?
        .to_owned();
    let patched = fixture
        .request(json!([
            ["Email/set", {
                "accountId": account,
                "ifInState": state_before_set,
                "update": {
                    &imported_id: {
                        "keywords/$seen": null,
                        "keywords/$flagged": true
                    }
                }
            }, "p1"],
            ["Email/get", {
                "accountId": account,
                "ids": [&imported_id],
                "properties": ["keywords"]
            }, "g2"],
            ["Email/set", {
                "accountId": account,
                "destroy": [&imported_id]
            }, "d1"],
            ["Email/changes", {
                "accountId": account,
                "sinceState": state_before_set
            }, "c1"]
        ]))
        .await?;

    assert_eq!(
        patched[1][1]["list"][0]["keywords"],
        json!({"$flagged": true})
    );
    assert_eq!(patched[2][1]["destroyed"], json!([imported_id]));
    assert_eq!(patched[3][1]["destroyed"], json!([imported_id]));
    Ok(())
}

mod draft;
mod query_changes;
mod submission;
mod submission_status;

#[tokio::test]
async fn client_creates_a_seven_bit_draft_and_reads_its_identity() -> Result<()> {
    let fixture = Fixture::new().await?;
    let account = fixture.account();
    let mailbox = fixture
        .databases
        .mailboxes(instance(), &fixture.mail_account_id)
        .await?
        .mailboxes
        .remove(0)
        .id;
    let responses = fixture
        .request_using(
            json!([
                "urn:ietf:params:jmap:core",
                "urn:ietf:params:jmap:mail",
                "urn:ietf:params:jmap:submission"
            ]),
            json!([
                ["Identity/get", {"accountId": account}, "i"],
                ["Mailbox/get", {"accountId": account}, "m"],
                ["Email/set", {
                    "accountId": account,
                    "create": {"draft": {
                        "mailboxIds": {mailbox.to_string(): true},
                        "keywords": {"$draft": true},
                        "from": [{"email": "reader@example.test", "name": "Éditeur"}],
                        "bcc": [{"email": "blind@example.net"}],
                        "subject": "Résumé",
                        "textBody": [{"partId": "text", "type": "text/plain"}],
                        "bodyValues": {"text": {"value": "Ça marche."}}
                    }}
                }, "s"],
                ["Identity/get", {"accountId": account}, "again"]
            ]),
        )
        .await?;
    assert_eq!(responses[0][1]["list"][0]["email"], "reader@example.test");
    assert_eq!(responses[0][1]["list"][0]["mayDelete"], false);
    assert_eq!(responses[0][1]["list"], responses[3][1]["list"]);

    let created = &responses[2][1]["created"]["draft"];
    let blob = created["blobId"]
        .as_str()
        .context("missing draft blob")?
        .parse()?;
    let raw = fixture.message_storage.get(instance(), &blob).await?;
    assert!(raw.is_ascii());
    let email = mail_parser::MessageParser::new()
        .parse(&raw)
        .context("invalid draft MIME")?;
    assert_eq!(email.subject(), Some("Résumé"));
    assert_eq!(
        email.body_text(0).as_deref().map(str::trim_end),
        Some("Ça marche.")
    );
    assert!(email.bcc().is_some());
    assert_shared_message_metadata(&fixture, &mailbox.to_string(), &blob, raw).await?;
    Ok(())
}

async fn assert_shared_message_metadata(
    fixture: &Fixture,
    mailbox: &str,
    blob: &haku_storage::MessageObjectKey,
    raw: Vec<u8>,
) -> Result<()> {
    fixture.storage_quotas.set_limits(
        instance(),
        &address()?,
        StorageLimits {
            mail_account: None,
            instance: Some(u64::try_from(raw.len())?),
        },
    )?;
    let imported = fixture
        .request(json!([
            ["Email/import", {"accountId": fixture.account(), "emails": {
                "same": {"blobId": blob.as_str(), "mailboxIds": {mailbox: true}}
            }}, "import"]
        ]))
        .await?;
    assert_eq!(imported[0][1]["created"]["same"]["blobId"], blob.as_str());
    let (jmap, jmap_meta) =
        read_inbox_with_metadata(&fixture.databases, instance(), &fixture.mail_account_id).await?;
    let (inbox, inbox_meta) = append_and_deliver(raw).await?;
    assert_eq!(jmap.messages.len(), 2);
    assert_eq!(inbox.messages.len(), 2);
    assert_matching_metadata(&jmap_meta, &inbox_meta);
    assert_eq!(inbox.messages[0].received_at, 1);
    // SMTP adds trace headers and takes the server's receipt time.
    assert!(inbox.messages[1].size > jmap.messages[0].size);
    assert!(inbox.messages[1].received_at > inbox.messages[0].received_at);
    Ok(())
}

fn assert_matching_metadata(
    jmap_meta: &[haku_core::imap::MessageImapMetadata],
    inbox_meta: &[haku_core::imap::MessageImapMetadata],
) {
    assert_eq!(jmap_meta.len(), 2);
    assert_eq!(inbox_meta.len(), 2);
    let draft_meta = &jmap_meta[0];
    for entry in [&jmap_meta[1], &inbox_meta[0], &inbox_meta[1]] {
        assert_eq!(entry.metadata, draft_meta.metadata);
    }
    assert!(draft_meta.metadata.envelope.is_some());
    assert!(draft_meta.metadata.body_structure.is_some());
}

async fn read_inbox_with_metadata(
    databases: &haku_storage::InstanceDatabases,
    instance_id: haku_id::InstanceId,
    mail_account_id: &haku_id::MailAccountId,
) -> Result<(
    haku_core::imap::MailboxContents,
    Vec<haku_core::imap::MessageImapMetadata>,
)> {
    let mailbox = databases
        .mailbox_contents(instance_id, mail_account_id, "INBOX")
        .await?
        .context("INBOX")?;
    let uids: Vec<_> = mailbox.messages.iter().map(|entry| entry.uid).collect();
    let metadata = databases
        .mailbox_message_metadata(instance_id, mail_account_id, mailbox.id, &uids)
        .await?;
    Ok((mailbox, metadata))
}

async fn append_and_deliver(
    raw: Vec<u8>,
) -> Result<(
    haku_core::imap::MailboxContents,
    Vec<haku_core::imap::MessageImapMetadata>,
)> {
    use axum::{
        body::Body,
        extract::State,
        http::{HeaderMap, HeaderValue, StatusCode},
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use haku_contract::{APPEND_REQUEST_HEADER, AppendMessageRequest};
    use haku_core::imap::AppendOutcome;
    use std::sync::Arc;

    let (_directory, compute) = crate::delivery::tests::test_compute(1024 * 1024).await?;
    let address = address()?;
    let access = crate::delivery::tests::create_mail_account(&compute, address.as_str()).await?;
    let request = AppendMessageRequest {
        mail_account: access,
        mailbox_name: "INBOX".to_owned(),
        received_at: Some(1),
        deleted: false,
        keywords: Vec::new(),
    };
    let mut headers = HeaderMap::new();
    headers.insert(
        APPEND_REQUEST_HEADER,
        HeaderValue::from_str(&STANDARD.encode(serde_json::to_vec(&request)?))?,
    );
    let appended = crate::imap::append_message(
        State(Arc::clone(&compute)),
        headers,
        Body::from(raw.clone()),
    )
    .await
    .map_err(|status| anyhow::anyhow!("APPEND failed: {status}"))?;
    assert!(matches!(appended.0, AppendOutcome::Appended { .. }));

    let headers = crate::delivery::tests::delivery_headers(
        &[address.as_str()],
        "192.0.2.1",
        "client.example",
        "SMTP",
    )?;
    let delivered =
        crate::delivery::deliver_message(State(Arc::clone(&compute)), headers, Body::from(raw))
            .await
            .map_err(|error| anyhow::anyhow!("SMTP failed: {error:?}"))?;
    assert_eq!(delivered, StatusCode::NO_CONTENT);
    read_inbox_with_metadata(
        &compute.databases,
        access.instance_id,
        &access.mail_account_id,
    )
    .await
}

#[tokio::test]
async fn submission_batch_charges_each_create_and_follows_up_only_accepted_sends() -> Result<()> {
    let Some(fixture) = crate::submission::tests::Fixture::new(haku_storage::SendingLimits {
        mail_account: 3,
        instance: 3,
    })
    .await?
    else {
        return Ok(());
    };
    fixture.activate().await?;
    let account = fixture.mail_account(&address()?).await?;
    let mail = Reader {
        compute: Some(&fixture.compute),
        databases: &fixture.compute.databases,
        message_storage: &fixture.compute.message_storage,
        storage_quotas: &fixture.compute.storage_quotas,
        registry: Some(&fixture.compute.registry),
        instance_id: fixture.instance,
        mail_account_id: &account,
        limits: &Limits::DEFAULT,
    };
    let account = account.to_string();
    let request = batch_request(&account);
    let request = parse_request(&serde_json::to_vec(&request)?, &Limits::DEFAULT)?;
    let response = serde_json::to_value(execute(&mail, request, "s".into()).await)?;
    let calls = &response["methodResponses"];
    assert_eq!(calls[2][0], "EmailSubmission/set", "{calls}");
    assert!(calls[2][1]["created"]["a"]["id"].is_string());
    // RFC 8620 section 5.3 returns the properties the server set.
    assert_eq!(calls[2][1]["created"]["a"]["undoStatus"], "final");
    assert_eq!(
        calls[2][1]["created"]["a"]["sendAt"],
        calls[4][1]["list"][0]["sendAt"]
    );
    assert_eq!(
        calls[2][1]["created"]["a"]["threadId"],
        calls[1][1]["created"]["draft"]["threadId"]
    );
    assert!(calls[2][1]["created"]["b"]["id"].is_string());
    assert_eq!(calls[2][1]["notCreated"]["c"]["type"], "rateLimit");
    assert_eq!(calls[2][1]["notCreated"]["empty"]["type"], "noRecipients");
    assert_eq!(
        calls[2][1]["notCreated"]["bad-sender"]["type"],
        "forbiddenMailFrom"
    );
    assert_eq!(
        calls[2][1]["notCreated"]["bad-recipient"],
        json!({
            "type": "invalidRecipients", "invalidRecipients": ["bad@[192.0.2.1]"]
        })
    );
    assert_eq!(
        calls[3][1]["destroyed"],
        json!([calls[1][1]["created"]["discard"]["id"]])
    );
    assert_eq!(
        calls[4][1]["list"][1]["emailId"],
        calls[1][1]["created"]["discard"]["id"]
    );
    assert_eq!(calls[3][0], "Email/set");
    assert_eq!(calls[3][2], "s");
    let email_id = calls[1][1]["created"]["draft"]["id"]
        .as_str()
        .context("missing Email id")?;
    assert_eq!(
        calls[3][1]["notUpdated"][email_id]["type"],
        "invalidProperties"
    );
    assert_eq!(calls[4][1]["list"][0]["undoStatus"], "final");
    assert_eq!(
        calls[4][1]["list"][0]["deliveryStatus"]["blind@example.net"]["delivered"],
        "queued"
    );
    assert_eq!(
        calls[4][1]["list"][0]["envelope"]["mailFrom"]["email"],
        "reader@example.test"
    );
    assert_eq!(
        calls[5][1]["list"][0]["bcc"][0]["email"],
        "blind@example.net"
    );
    assert_eq!(calls[5][1]["list"][0]["keywords"]["$draft"], true);
    let draft_state: u64 = calls[1][1]["newState"]
        .as_str()
        .context("missing draft state")?
        .parse()?;
    let (_, types) = fixture
        .compute
        .databases
        .change_summary(fixture.instance, mail.mail_account_id, Some(draft_state))
        .await?;
    assert!(types.iter().any(|kind| kind == "EmailSubmission"));
    fixture.cleanup().await
}

fn batch_request(account: &str) -> Value {
    json!({
        "using": [
            "urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail",
            "urn:ietf:params:jmap:submission"
        ],
        "methodCalls": [
            ["Mailbox/set", {"accountId": account, "create": {"drafts": {"name": "Drafts"}}}, "m"],
            ["Email/set", {
                "accountId": account,
                "create": {
                    "draft": {
                        "mailboxIds": {"#drafts": true},
                        "keywords": {"$draft": true},
                        "from": [{"email": "reader@example.test"}],
                        "sender": [{"email": "other@example.net"}],
                        "to": [{"email": "one@EXAMPLE.net"}, {"email": "one@example.net"}],
                        "bcc": [{"email": "blind@example.net"}]
                    },
                    "discard": {
                        "mailboxIds": {"#drafts": true},
                        "from": [{"email": "reader@example.test"}]
                    }
                }
            }, "e"],
            ["EmailSubmission/set", {
                "accountId": account,
                "create": {
                    "c": {"emailId": "#draft", "identityId": account},
                    "b": {"emailId": "#discard", "identityId": account, "envelope": {
                        "mailFrom": {"email": "reader@example.test"},
                        "rcptTo": [{"email": "another@example.net"}]
                    }},
                    "a": {"emailId": "#draft", "identityId": account},
                    "bad-recipient": {"emailId": "#draft", "identityId": account, "envelope": {
                        "mailFrom": {"email": "reader@example.test"},
                        "rcptTo": [{"email": "bad@[192.0.2.1]"}]
                    }},
                    "bad-sender": {"emailId": "#draft", "identityId": account, "envelope": {
                        "mailFrom": {"email": "other@example.test"},
                        "rcptTo": [{"email": "another@example.net"}]
                    }},
                    "empty": {"emailId": "#discard", "identityId": account}
                },
                "onSuccessUpdateEmail": {"#a": {"mailboxIds": {"deleted-mailbox": true}}},
                "onSuccessDestroyEmail": ["#b", "#c"]
            }, "s"],
            ["EmailSubmission/get", {"accountId": account, "ids": ["#a", "#b"]}, "g"],
            ["Email/get", {"accountId": account, "ids": ["#draft"], "properties": ["bcc", "keywords"]}, "d"]
        ]
    })
}
