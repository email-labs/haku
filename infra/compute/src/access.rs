//! Edge's mailbox access operations: signing in and reading mailboxes and messages.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::post,
};
use haku_contract::{
    AUTHENTICATE_MAIL_ACCOUNT_PATH, AuthenticateMailAccountRequest,
    AuthenticateMailAccountResponse, LIST_MAILBOXES_PATH, ListMailboxesRequest,
    ListMailboxesResponse, MAIL_CHANGE_WAIT, MailAccountAccess, READ_MAILBOX_PATH,
    READ_MESSAGE_METADATA_PATH, READ_MESSAGE_PATH, ReadMailboxRequest, ReadMailboxResponse,
    ReadMessageMetadataRequest, ReadMessageMetadataResponse, ReadMessageRequest,
};

use crate::{
    Compute, internal_error_caused_by,
    sign_in::{RecentChecks, SignIn, SignInCaller},
};

/// Allows a mail account reference, a mailbox name or a credential encoded as JSON.
pub(crate) const ACCESS_BODY_LIMIT: usize = 16 * 1024;

/// Allows large UID lists encoded as JSON when fetching cached IMAP message metadata.
const METADATA_BODY_LIMIT: usize = 1024 * 1024;

pub(crate) fn routes() -> Router<Arc<Compute>> {
    Router::new()
        .route(
            AUTHENTICATE_MAIL_ACCOUNT_PATH,
            post(authenticate).layer(DefaultBodyLimit::max(ACCESS_BODY_LIMIT)),
        )
        .route(
            LIST_MAILBOXES_PATH,
            post(list_mailboxes).layer(DefaultBodyLimit::max(ACCESS_BODY_LIMIT)),
        )
        .route(
            READ_MAILBOX_PATH,
            post(read_mailbox).layer(DefaultBodyLimit::max(ACCESS_BODY_LIMIT)),
        )
        .route(
            READ_MESSAGE_PATH,
            post(read_message).layer(DefaultBodyLimit::max(ACCESS_BODY_LIMIT)),
        )
        .route(
            READ_MESSAGE_METADATA_PATH,
            post(read_message_metadata).layer(DefaultBodyLimit::max(METADATA_BODY_LIMIT)),
        )
}

type JsonRequest<T> = Result<Json<T>, axum::extract::rejection::JsonRejection>;

/// Signs an IMAP or SMTP client in and names its mail account, or none when it is refused.
///
/// These clients sign in once per connection, so a recent check is never reused.
pub(crate) async fn authenticate(
    State(compute): State<Arc<Compute>>,
    request: JsonRequest<AuthenticateMailAccountRequest>,
) -> Result<Json<AuthenticateMailAccountResponse>, StatusCode> {
    // JSON rejection details can contain rejected input, including a credential.
    let Json(AuthenticateMailAccountRequest { username, password }) =
        request.map_err(|rejection| rejection.status())?;
    let mail_account = match compute
        .sign_in(
            &username,
            password,
            SignInCaller::Edge,
            RecentChecks::Ignore,
        )
        .await
    {
        SignIn::SignedIn(signed_in) => Some(MailAccountAccess {
            instance_id: signed_in.instance_id,
            mail_account_id: signed_in.mail_account_id,
        }),
        SignIn::Refused => None,
        SignIn::NotChecked => return Err(StatusCode::INTERNAL_SERVER_ERROR),
    };
    Ok(Json(AuthenticateMailAccountResponse { mail_account }))
}

pub(crate) async fn list_mailboxes(
    State(compute): State<Arc<Compute>>,
    request: JsonRequest<ListMailboxesRequest>,
) -> Result<Json<ListMailboxesResponse>, StatusCode> {
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    let MailAccountAccess {
        instance_id,
        mail_account_id,
    } = request.mail_account;
    let names = compute
        .databases
        .mailbox_names(instance_id, &mail_account_id)
        .await
        .map_err(|cause| internal_error_caused_by("cannot list mailboxes", cause))?;
    Ok(Json(ListMailboxesResponse { names }))
}

pub(crate) async fn read_mailbox(
    State(compute): State<Arc<Compute>>,
    request: JsonRequest<ReadMailboxRequest>,
) -> Result<Json<ReadMailboxResponse>, StatusCode> {
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    let MailAccountAccess {
        instance_id,
        mail_account_id,
    } = request.mail_account;
    if let Some(after) = request.after_change {
        let mut hints = compute.mail_changes.subscribe();
        let log = compute
            .databases
            .change_summary(instance_id, &mail_account_id, Some(after))
            .await
            .map_err(|cause| internal_error_caused_by("cannot read mailbox changes", cause))?;
        if log.0 <= after {
            let _elapsed = tokio::time::timeout(MAIL_CHANGE_WAIT, async {
                loop {
                    match hints.recv().await {
                        Ok(instance) if instance != instance_id => {}
                        Ok(_) | Err(_) => break,
                    }
                }
            })
            .await;
        }
    }
    let contents = compute
        .databases
        .mailbox_contents(instance_id, &mail_account_id, &request.name)
        .await
        .map_err(|cause| internal_error_caused_by("cannot read a mailbox", cause))?;
    Ok(Json(ReadMailboxResponse { mailbox: contents }))
}

/// Returns cached IMAP envelope and body structure metadata for a batch of UIDs in one mailbox.
pub(crate) async fn read_message_metadata(
    State(compute): State<Arc<Compute>>,
    request: JsonRequest<ReadMessageMetadataRequest>,
) -> Result<Json<ReadMessageMetadataResponse>, StatusCode> {
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    let MailAccountAccess {
        instance_id,
        mail_account_id,
    } = request.mail_account;
    let messages = compute
        .databases
        .mailbox_message_metadata(
            instance_id,
            &mail_account_id,
            request.mailbox_id,
            &request.uids,
        )
        .await
        .map_err(|cause| internal_error_caused_by("cannot read message metadata", cause))?;
    Ok(Json(ReadMessageMetadataResponse { messages }))
}

/// Returns the stored message as the response body.
pub(crate) async fn read_message(
    State(compute): State<Arc<Compute>>,
    request: JsonRequest<ReadMessageRequest>,
) -> Result<Vec<u8>, StatusCode> {
    let Json(request) = request.map_err(|rejection| rejection.status())?;
    let MailAccountAccess {
        instance_id,
        mail_account_id,
    } = request.mail_account;
    let key = compute
        .databases
        .mailbox_message(
            instance_id,
            &mail_account_id,
            request.mailbox_id,
            request.uid,
        )
        .await
        .map_err(|cause| internal_error_caused_by("cannot look up a message", cause))?
        .ok_or(StatusCode::NOT_FOUND)?;
    compute
        .message_storage
        .get(instance_id, &key)
        .await
        .map_err(|cause| internal_error_caused_by("cannot read a message object", cause))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use haku_contract::{
        AUTHENTICATE_MAIL_ACCOUNT_PATH, AuthenticateMailAccountRequest, REQUEST_ID_HEADER,
    };

    use crate::{
        Compute,
        sign_in::tests::{Logs, PASSWORD, sign_in_compute},
        tests::{post_with_headers, serve},
    };

    const REQUEST_ID: &str = "req_01jcap8t00efzr8r4w2zj6m7qk";

    /// Asks as Edge does, and returns the whole HTTP response.
    async fn authenticate(compute: Compute, password: &str) -> anyhow::Result<String> {
        let server = serve(Arc::new(compute)).await?;
        let body = serde_json::to_string(&AuthenticateMailAccountRequest {
            username: "ada@example.test".to_owned(),
            password: password.into(),
        })?;
        post_with_headers(
            server,
            AUTHENTICATE_MAIL_ACCOUNT_PATH,
            Some(&"e".repeat(64)),
            &format!("{REQUEST_ID_HEADER}: {REQUEST_ID}\r\n"),
            Some(&body),
        )
        .await
    }

    #[tokio::test]
    async fn a_refusal_names_no_mail_account_and_logs_edges_request_id() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let logs = Logs::capture()?;
        let response = authenticate(compute, "wrong password").await?;
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
        assert!(response.ends_with(r#"{"mail_account":null}"#), "{response}");
        let lines = logs.lines()?;
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(lines[0]["event"], "mail_account.sign_in_failed");
        assert_eq!(lines[0]["caller"], "edge");
        assert_eq!(lines[0]["span"]["request_id"], REQUEST_ID);
        Ok(())
    }

    #[tokio::test]
    async fn a_failed_check_is_a_server_error() -> anyhow::Result<()> {
        let (_directory, mut compute) = crate::sign_in::tests::unrouted_compute().await?;
        compute.registry = crate::sign_in::tests::unreachable_registry()?;
        let response = authenticate(compute, PASSWORD).await?;
        assert!(
            response.starts_with("HTTP/1.1 500 Internal Server Error\r\n"),
            "{response}"
        );
        Ok(())
    }

    struct SeededAccess {
        _directory: tempfile::TempDir,
        compute: Arc<Compute>,
        instance_a: haku_id::InstanceId,
        instance_b: haku_id::InstanceId,
        owner_id: haku_id::MailAccountId,
        peer_id: haku_id::MailAccountId,
        expected_meta: haku_core::message::ImapMetadata,
    }

    async fn seed_access() -> anyhow::Result<SeededAccess> {
        use haku_core::{email_address::EmailAddress, storage_quota::StorageLimits};
        use haku_id::{InstanceId, MessageId};
        use haku_storage::{DeliveryFingerprint, ExistingPassword, MessageDelivery, NewMessage};

        let (directory, compute) = crate::delivery::tests::test_compute(4096).await?;
        let instance_a = InstanceId::from_u128(10);
        let instance_b = InstanceId::from_u128(20);
        let owner_addr: EmailAddress = "owner@example.test".parse()?;
        let peer_addr: EmailAddress = "peer@example.test".parse()?;
        let owner_id = compute
            .databases
            .provision_mail_account(
                instance_a,
                None,
                &owner_addr,
                "hash",
                ExistingPassword::Keep,
            )
            .await?
            .id;
        let peer_id = compute
            .databases
            .provision_mail_account(instance_a, None, &peer_addr, "hash", ExistingPassword::Keep)
            .await?
            .id;
        compute
            .databases
            .provision_mail_account(
                instance_b,
                None,
                &owner_addr,
                "hash",
                ExistingPassword::Keep,
            )
            .await?;

        let raw = b"From: Ana <ana@outside.test>\r\nSubject: Lazy\r\n\r\nHello\r\n";
        let expected_meta = haku_protocol::imap::message_metadata(raw);
        let object_key = compute.message_storage.put(instance_a, raw).await?;
        compute
            .databases
            .deliver_message(
                instance_a,
                &owner_addr,
                &MessageDelivery {
                    message: NewMessage {
                        id: MessageId::from_u128(1),
                        message_object: object_key,
                        imap_metadata: expected_meta.clone(),
                        size: u64::try_from(raw.len())?,
                        received_at: 1_700_000_001,
                        subject: Some("Lazy".to_owned()),
                        header_message_id: None,
                        references: Vec::new(),
                        headers: Vec::new(),
                        sent_date: None,
                    },
                    fingerprint: DeliveryFingerprint::of(raw),
                },
                StorageLimits::default(),
            )
            .await?;
        Ok(SeededAccess {
            _directory: directory,
            compute,
            instance_a,
            instance_b,
            owner_id,
            peer_id,
            expected_meta,
        })
    }

    #[tokio::test]
    async fn read_mailbox_omits_imap_metadata_and_metadata_endpoint_enforces_isolation()
    -> anyhow::Result<()> {
        use axum::{Json, extract::State};
        use haku_contract::{MailAccountAccess, ReadMailboxRequest, ReadMessageMetadataRequest};
        use haku_core::{
            imap::{CachedImapMetadata, MessageImapMetadata},
            message::Uid,
        };

        use super::{read_mailbox, read_message_metadata};

        let seeded = seed_access().await?;
        let owner_access = MailAccountAccess {
            instance_id: seeded.instance_a,
            mail_account_id: seeded.owner_id,
        };

        // SELECT / NOOP / IDLE read_mailbox JSON carries no envelope or body_structure blobs.
        let Json(mailbox_response) = read_mailbox(
            State(Arc::clone(&seeded.compute)),
            Ok(Json(ReadMailboxRequest {
                mail_account: owner_access,
                name: "INBOX".to_owned(),
                after_change: None,
            })),
        )
        .await
        .map_err(|status| anyhow::anyhow!("read_mailbox failed: {status}"))?;
        let serialized = serde_json::to_value(&mailbox_response)?;
        let message_json = &serialized["mailbox"]["messages"][0];
        assert!(message_json.get("envelope").is_none(), "{serialized}");
        assert!(message_json.get("body_structure").is_none(), "{serialized}");
        let mailbox = mailbox_response
            .mailbox
            .ok_or_else(|| anyhow::anyhow!("INBOX exists"))?;
        let uid = mailbox.messages[0].uid;

        let Json(meta_response) = read_message_metadata(
            State(Arc::clone(&seeded.compute)),
            Ok(Json(ReadMessageMetadataRequest {
                mail_account: owner_access,
                mailbox_id: mailbox.id,
                uids: vec![uid, Uid::new(99).expect("nonzero")],
            })),
        )
        .await
        .map_err(|status| anyhow::anyhow!("read_message_metadata failed: {status}"))?;
        assert_eq!(
            meta_response.messages,
            vec![MessageImapMetadata {
                uid,
                metadata: CachedImapMetadata {
                    envelope: Some(seeded.expected_meta.envelope),
                    body_structure: Some(seeded.expected_meta.body_structure),
                },
            }]
        );

        for denied in [
            MailAccountAccess {
                instance_id: seeded.instance_a,
                mail_account_id: seeded.peer_id,
            },
            MailAccountAccess {
                instance_id: seeded.instance_b,
                mail_account_id: seeded.owner_id,
            },
        ] {
            let Json(response) = read_message_metadata(
                State(Arc::clone(&seeded.compute)),
                Ok(Json(ReadMessageMetadataRequest {
                    mail_account: denied,
                    mailbox_id: mailbox.id,
                    uids: vec![uid],
                })),
            )
            .await
            .map_err(|status| anyhow::anyhow!("isolation metadata read failed: {status}"))?;
            assert_eq!(response.messages, Vec::new());
        }
        Ok(())
    }
}
