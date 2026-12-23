//! Edge's mailbox access operations: signing in and reading mailboxes and messages.

use std::sync::Arc;

use axum::{Json, extract::State, http::StatusCode};
use haku_contract::{
    AuthenticateMailAccountRequest, AuthenticateMailAccountResponse, ListMailboxesRequest,
    ListMailboxesResponse, MAIL_CHANGE_WAIT, MailAccountAccess, ReadMailboxRequest,
    ReadMailboxResponse, ReadMessageRequest,
};

use crate::{
    Compute, internal_error_caused_by,
    sign_in::{RecentChecks, SignIn, SignInCaller},
};

/// Allows a mail account reference, a mailbox name or a credential encoded as JSON.
pub(crate) const ACCESS_BODY_LIMIT: usize = 16 * 1024;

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
}
