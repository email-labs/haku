//! The internal Compute API, as Edge calls it.

mod call;
mod submission;
#[cfg(test)]
pub(crate) mod testing;

pub(crate) use submission::SubmissionUpload;

use std::{io, net::IpAddr, time::Duration};

use anyhow::Context as _;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use futures_util::stream;
use haku_contract::{
    APPEND_MESSAGE_PATH, APPEND_REQUEST_HEADER, AUTHENTICATE_MAIL_ACCOUNT_PATH,
    AppendMessageRequest, AuthenticateMailAccountRequest, AuthenticateMailAccountResponse,
    CHECK_RECIPIENT_PATH, CLIENT_IP_HEADER, COPY_MESSAGES_PATH, CREATE_MAILBOX_PATH,
    CheckRecipientRequest, CheckRecipientResponse, CreateMailboxRequest, DELETE_MAILBOX_PATH,
    DELIVER_MESSAGE_PATH, DeleteMailboxRequest, DeliveryRecipient, EXPUNGE_MAILBOX_PATH,
    ExpungeMailboxRequest, HELO_HEADER, INSTANCE_STORAGE_QUOTA_SCOPE, JMAP_ORIGIN_HEADER,
    LIST_MAILBOXES_PATH, LIST_SUBSCRIBED_MAILBOXES_PATH, ListMailboxesRequest,
    ListMailboxesResponse, ListSubscribedMailboxesResponse, MAIL_ACCOUNT_STORAGE_QUOTA_PATH,
    MAIL_AUTHORIZATION_HEADER, MAIL_CHANGE_WAIT, MAIL_FROM_HEADER, MOVE_MESSAGES_PATH,
    MailAccountAccess, MailAccountStorageQuotaRequest, MailAccountStorageQuotaResponse,
    MailboxMutationResponse, READ_MAILBOX_PATH, READ_MESSAGE_PATH, RECEIVED_BY_HEADER,
    RECEIVED_WITH_HEADER, RECIPIENTS_HEADER, RENAME_MAILBOX_PATH, REQUEST_ID_HEADER,
    ROUTING_CHANGE_WAIT, ROUTING_CHANGES_PATH, ReadMailboxRequest, ReadMailboxResponse,
    ReadMessageRequest, RecipientCheck, RenameMailboxRequest, SEARCH_MAILBOX_PATH,
    STORAGE_QUOTA_SCOPE_HEADER, STORE_FLAGS_PATH, SUBSCRIBE_MAILBOX_PATH, SearchMailboxRequest,
    SearchMailboxResponse, StoreFlagsRequest, SubscribeMailboxRequest, TransferMessagesRequest,
    format_recipients,
};
use haku_core::{
    email_address::EmailAddress,
    imap::{
        AppendOutcome, ExpungeOutcome, MailboxMutationOutcome, StoreFlagsOutcome,
        SubscribedMailbox, TransferOutcome,
    },
    message::Uid,
    storage_quota::StorageQuotaScope,
};
use haku_id::{MailboxId, RequestId};
use haku_protocol::{
    imap::{
        AppendRequest, Credentials, ExpungeRequest, MailAccountStorageQuota, MailboxRead,
        SearchRequest, SearchResult, StoreRequest, TransferRequest,
    },
    smtp::TransmissionProtocol,
};
use reqwest::{
    Body, Client, Method, StatusCode, Url,
    header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, HeaderMap, HeaderValue},
    redirect, retry,
};
use secrecy::{ExposeSecret, SecretString};
use serde::{Serialize, de::DeserializeOwned};
use tokio::sync::mpsc;

use self::call::{CallFailure, CallKind, FailureEvents, SHORT_CALL_TIMEOUT};
use crate::routing::Route;

/// How long Edge waits for a recipient check before falling back to its routing cache.
const CHECK_RECIPIENT_TIMEOUT: Duration = Duration::from_secs(5);

/// Time for the HTTP exchange of a routing revision, on top of the time Compute holds it. A missed
/// revision only delays a refresh, so it is far shorter than [`SHORT_CALL_TIMEOUT`].
const ROUTING_REVISION_TIMEOUT: Duration = Duration::from_secs(5);

/// A Mailbox operation or sign-in, which Compute answers from its databases.
const SHORT_CALL: CallKind = CallKind::Short {
    limit: SHORT_CALL_TIMEOUT,
};

/// A Mailbox read behind IMAP IDLE, which Compute holds until the Mail Account changes.
const MAILBOX_WATCH: CallKind = CallKind::LongWait {
    held: MAIL_CHANGE_WAIT,
    limit: SHORT_CALL_TIMEOUT,
};

/// Event names of a failed sign-in or Mailbox operation.
const CALL_EVENTS: FailureEvents = FailureEvents {
    failed: "compute.call_failed",
    invalid_answer: "compute.invalid_answer",
};

/// Message parts queued between the SMTP connection and the upload to Compute.
const UPLOAD_QUEUE_LENGTH: usize = 8;

/// Calls Compute with Edge's secret.
#[derive(Clone, Debug)]
pub(crate) struct Compute {
    client: Client,
    url: Url,
    secret: SecretString,
}

/// The SMTP details sent with a message, for trace headers and SPF, DKIM and DMARC checks.
#[derive(Debug)]
pub(crate) struct Envelope<'a> {
    pub(crate) client_ip: IpAddr,
    pub(crate) received_by: &'a str,
    pub(crate) protocol: TransmissionProtocol,
    pub(crate) helo: &'a str,
    pub(crate) mail_from: &'a str,
    pub(crate) recipients: &'a [DeliveryRecipient],
}

/// A message being streamed to Compute.
pub(crate) struct Upload {
    parts: mpsc::Sender<io::Result<Vec<u8>>>,
    response: tokio::task::JoinHandle<DeliveryOutcome>,
}

impl Compute {
    /// Builds the client every call to Compute shares.
    ///
    /// # Errors
    ///
    /// Returns an error if the HTTP client cannot be initialized.
    pub(crate) fn new(url: Url, secret: SecretString) -> anyhow::Result<Self> {
        // A redirect would carry Edge's secret and people's credentials elsewhere, and a request
        // Compute may have received must not run twice.
        let client = Client::builder()
            .redirect(redirect::Policy::none())
            .retry(retry::never())
            .build()
            .context("cannot initialize the Compute client")?;
        Ok(Self {
            client,
            url,
            secret,
        })
    }

    /// Waits for the latest routing revision; `Err` means Compute could not answer.
    pub(crate) async fn routing_revision(
        &self,
        since: Option<uuid::Uuid>,
    ) -> Result<uuid::Uuid, ()> {
        let mut endpoint = self.endpoint(ROUTING_CHANGES_PATH);
        if let Some(since) = since {
            endpoint
                .query_pairs_mut()
                .append_pair("since", &since.to_string());
        }
        self.exchange(
            CallKind::LongWait {
                held: ROUTING_CHANGE_WAIT,
                limit: ROUTING_REVISION_TIMEOUT,
            },
            ROUTING_CHANGES_PATH,
            FailureEvents {
                failed: "routing.subscription_failed",
                invalid_answer: "routing.subscription_failed",
            },
            self.client.get(endpoint),
        )
        .await
    }

    /// Asks Compute where mail for the address goes; `None` when Compute cannot answer.
    pub(crate) async fn check_recipient(
        &self,
        address: &EmailAddress,
        declared_size: Option<u64>,
    ) -> Option<Route> {
        let request = CheckRecipientRequest {
            address: address.clone(),
            declared_size,
        };
        let response = self
            .exchange::<CheckRecipientResponse>(
                CallKind::Short {
                    limit: CHECK_RECIPIENT_TIMEOUT,
                },
                CHECK_RECIPIENT_PATH,
                FailureEvents {
                    failed: "recipient_check.failed",
                    invalid_answer: "recipient_check.failed",
                },
                self.client
                    .post(self.endpoint(CHECK_RECIPIENT_PATH))
                    .json(&request),
            )
            .await
            .ok()?;
        route(&response)
    }

    /// Starts streaming a message with its SMTP details to Compute.
    pub(crate) fn upload(&self, envelope: &Envelope<'_>) -> Upload {
        let (parts, receiver) = mpsc::channel(UPLOAD_QUEUE_LENGTH);
        let body = Body::wrap_stream(stream::unfold(receiver, |mut receiver| async move {
            receiver.recv().await.map(|part| (part, receiver))
        }));
        let request = self
            .client
            .post(self.endpoint(DELIVER_MESSAGE_PATH))
            .header(AUTHORIZATION, self.authorization())
            .header(REQUEST_ID_HEADER, new_request_id().to_string())
            .header(RECIPIENTS_HEADER, format_recipients(envelope.recipients))
            .header(CLIENT_IP_HEADER, envelope.client_ip.to_string())
            .header(RECEIVED_BY_HEADER, envelope.received_by)
            .header(RECEIVED_WITH_HEADER, envelope.protocol.as_str())
            .header(HELO_HEADER, envelope.helo)
            .header(MAIL_FROM_HEADER, envelope.mail_from)
            .body(body);
        let response = tokio::spawn(async move {
            match request.send().await {
                Ok(response) if response.status() == StatusCode::INSUFFICIENT_STORAGE => {
                    if response
                        .headers()
                        .get(STORAGE_QUOTA_SCOPE_HEADER)
                        .is_some_and(|scope| scope == INSTANCE_STORAGE_QUOTA_SCOPE)
                    {
                        DeliveryOutcome::InstanceOverStorageQuota
                    } else {
                        DeliveryOutcome::MailAccountOverStorageQuota
                    }
                }
                Ok(response) if response.status().is_success() => DeliveryOutcome::Stored,
                Ok(response) => {
                    tracing::warn!(event = "message.delivery_failed", status = %response.status(), "message delivery failed");
                    DeliveryOutcome::Unavailable
                }
                Err(error) => {
                    tracing::warn!(event = "message.delivery_failed", error = %error.without_url(), "message delivery failed");
                    DeliveryOutcome::Unavailable
                }
            }
        });
        Upload { parts, response }
    }

    /// Checks Mail Account credentials; `Err` means Compute could not answer.
    pub(crate) async fn authenticate(
        &self,
        credentials: Credentials,
    ) -> Result<Option<MailAccountAccess>, ()> {
        let request = AuthenticateMailAccountRequest {
            username: credentials.username,
            password: credentials.password,
        };
        self.call::<_, AuthenticateMailAccountResponse>(
            SHORT_CALL,
            AUTHENTICATE_MAIL_ACCOUNT_PATH,
            &request,
        )
        .await
        .map(|response| response.mail_account)
    }

    /// Reads the authenticated Mail Account's storage quota.
    pub(crate) async fn mail_account_storage_quota(
        &self,
        access: &MailAccountAccess,
    ) -> Option<MailAccountStorageQuota> {
        let request = MailAccountStorageQuotaRequest {
            mail_account: *access,
        };
        let response = self
            .call::<_, MailAccountStorageQuotaResponse>(
                SHORT_CALL,
                MAIL_ACCOUNT_STORAGE_QUOTA_PATH,
                &request,
            )
            .await
            .ok()?;
        Some(MailAccountStorageQuota {
            usage_bytes: response.usage_bytes,
            limit_bytes: response.limit_bytes,
        })
    }

    /// Lists the mail account's mailbox names; `None` when Compute could not answer.
    pub(crate) async fn list_mailboxes(&self, access: &MailAccountAccess) -> Option<Vec<String>> {
        let request = ListMailboxesRequest {
            mail_account: *access,
        };
        self.call::<_, ListMailboxesResponse>(SHORT_CALL, LIST_MAILBOXES_PATH, &request)
            .await
            .ok()
            .map(|response| response.names)
    }

    /// Lists the mail account's subscribed mailboxes; `None` when Compute could not answer.
    pub(crate) async fn list_subscribed_mailboxes(
        &self,
        access: &MailAccountAccess,
    ) -> Option<Vec<SubscribedMailbox>> {
        let request = ListMailboxesRequest {
            mail_account: *access,
        };
        self.call::<_, ListSubscribedMailboxesResponse>(
            SHORT_CALL,
            LIST_SUBSCRIBED_MAILBOXES_PATH,
            &request,
        )
        .await
        .ok()
        .map(|response| response.mailboxes)
    }

    /// Creates a mailbox for the mail account; `None` when Compute could not answer.
    pub(crate) async fn create_mailbox(
        &self,
        access: &MailAccountAccess,
        name: String,
    ) -> Option<MailboxMutationOutcome> {
        let request = CreateMailboxRequest {
            mail_account: *access,
            name,
        };
        self.mutate_mailbox(CREATE_MAILBOX_PATH, &request).await
    }

    /// Deletes a mailbox of the mail account; `None` when Compute could not answer.
    pub(crate) async fn delete_mailbox(
        &self,
        access: &MailAccountAccess,
        name: String,
    ) -> Option<MailboxMutationOutcome> {
        let request = DeleteMailboxRequest {
            mail_account: *access,
            name,
        };
        self.mutate_mailbox(DELETE_MAILBOX_PATH, &request).await
    }

    /// Renames a mailbox of the mail account; `None` when Compute could not answer.
    pub(crate) async fn rename_mailbox(
        &self,
        access: &MailAccountAccess,
        from: String,
        to: String,
    ) -> Option<MailboxMutationOutcome> {
        let request = RenameMailboxRequest {
            mail_account: *access,
            from,
            to,
        };
        self.mutate_mailbox(RENAME_MAILBOX_PATH, &request).await
    }

    /// Subscribes or unsubscribes a mailbox name; `None` when Compute could not answer.
    pub(crate) async fn subscribe_mailbox(
        &self,
        access: &MailAccountAccess,
        name: String,
        subscribed: bool,
    ) -> Option<MailboxMutationOutcome> {
        let request = SubscribeMailboxRequest {
            mail_account: *access,
            name,
            subscribed,
        };
        self.mutate_mailbox(SUBSCRIBE_MAILBOX_PATH, &request).await
    }

    async fn mutate_mailbox<Q: Serialize>(
        &self,
        path: &str,
        request: &Q,
    ) -> Option<MailboxMutationOutcome> {
        self.call::<_, MailboxMutationResponse>(SHORT_CALL, path, request)
            .await
            .ok()
            .map(|response| response.outcome)
    }

    /// Reads a mailbox of the mail account by name.
    ///
    /// With `after_change`, Compute holds the read until the Mail Account changes past it.
    pub(crate) async fn read_mailbox(
        &self,
        access: &MailAccountAccess,
        name: String,
        after_change: Option<u64>,
    ) -> MailboxRead {
        let request = ReadMailboxRequest {
            mail_account: *access,
            name,
            after_change,
        };
        let kind = if after_change.is_some() {
            MAILBOX_WATCH
        } else {
            SHORT_CALL
        };
        let Ok(response) = self
            .call::<_, ReadMailboxResponse>(kind, READ_MAILBOX_PATH, &request)
            .await
        else {
            return MailboxRead::Unavailable;
        };
        let Some(mailbox) = response.mailbox else {
            return MailboxRead::NotFound;
        };
        MailboxRead::Found(mailbox)
    }

    /// Reads a stored message; `None` when it is gone or Compute could not answer.
    pub(crate) async fn read_message(
        &self,
        access: &MailAccountAccess,
        mailbox_id: MailboxId,
        uid: Uid,
    ) -> Option<Vec<u8>> {
        let request = ReadMessageRequest {
            mail_account: *access,
            mailbox_id,
            uid,
        };
        let request = self
            .client
            .post(self.endpoint(READ_MESSAGE_PATH))
            .header(AUTHORIZATION, self.authorization())
            .header(REQUEST_ID_HEADER, new_request_id().to_string())
            .json(&request);
        let response = call::send(request)
            .await
            .map_err(|error| log_failed_call(READ_MESSAGE_PATH, &error))
            .ok()?;
        match response.bytes().await {
            Ok(bytes) => Some(bytes.into()),
            Err(error) => {
                tracing::warn!(event = "message.read_failed", error = %error.without_url(), "message read failed");
                None
            }
        }
    }

    /// Updates flags on a set of UIDs in a mailbox.
    pub(crate) async fn store_flags(
        &self,
        access: &MailAccountAccess,
        request: &StoreRequest,
    ) -> Option<StoreFlagsOutcome> {
        let body = StoreFlagsRequest {
            mail_account: *access,
            mailbox_id: request.mailbox_id,
            uids: request.uids.clone(),
            mode: request.mode,
            deleted: request.deleted,
            keywords: request.keywords.clone(),
        };
        self.call(SHORT_CALL, STORE_FLAGS_PATH, &body).await.ok()
    }

    /// Copies messages from a selected mailbox to another mailbox.
    pub(crate) async fn copy_messages(
        &self,
        access: &MailAccountAccess,
        request: &TransferRequest,
    ) -> Option<TransferOutcome> {
        self.transfer_messages(COPY_MESSAGES_PATH, access, request)
            .await
    }

    /// Moves messages from a selected mailbox to another mailbox.
    pub(crate) async fn move_messages(
        &self,
        access: &MailAccountAccess,
        request: &TransferRequest,
    ) -> Option<TransferOutcome> {
        self.transfer_messages(MOVE_MESSAGES_PATH, access, request)
            .await
    }

    async fn transfer_messages(
        &self,
        path: &str,
        access: &MailAccountAccess,
        request: &TransferRequest,
    ) -> Option<TransferOutcome> {
        let body = TransferMessagesRequest {
            mail_account: *access,
            source_mailbox_id: request.source_mailbox_id,
            destination_name: request.destination_name.clone(),
            uids: request.uids.clone(),
        };
        self.call(SHORT_CALL, path, &body).await.ok()
    }

    /// Expunges `\Deleted` messages from a mailbox.
    pub(crate) async fn expunge_mailbox(
        &self,
        access: &MailAccountAccess,
        request: &ExpungeRequest,
    ) -> Option<ExpungeOutcome> {
        let body = ExpungeMailboxRequest {
            mail_account: *access,
            mailbox_id: request.mailbox_id,
            uids: request.uids.clone(),
        };
        self.call(SHORT_CALL, EXPUNGE_MAILBOX_PATH, &body)
            .await
            .ok()
    }

    /// Appends a message to a mailbox.
    pub(crate) async fn append_message(
        &self,
        access: &MailAccountAccess,
        request: AppendRequest,
    ) -> Option<AppendOutcome> {
        let metadata = AppendMessageRequest {
            mail_account: *access,
            mailbox_name: request.mailbox_name,
            received_at: request.received_at,
            deleted: request.deleted,
            keywords: request.keywords,
        };
        let Ok(header_json) = serde_json::to_vec(&metadata) else {
            tracing::warn!(
                event = "append.encode_failed",
                "cannot encode append metadata"
            );
            return None;
        };
        self.post_append(&header_json, request.message).await
    }

    async fn post_append(&self, header_json: &[u8], message: Vec<u8>) -> Option<AppendOutcome> {
        let request = self
            .client
            .post(self.endpoint(APPEND_MESSAGE_PATH))
            .header(AUTHORIZATION, self.authorization())
            .header(REQUEST_ID_HEADER, new_request_id().to_string())
            .header(APPEND_REQUEST_HEADER, STANDARD.encode(header_json))
            .body(message);
        let response = call::send(request)
            .await
            .map_err(|error| log_failed_call(APPEND_MESSAGE_PATH, &error))
            .ok()?;
        response
            .json::<AppendOutcome>()
            .await
            .map_err(|error| {
                tracing::warn!(
                    event = "compute.invalid_answer",
                    error = %error.without_url(),
                    path = APPEND_MESSAGE_PATH,
                    "Compute answer is invalid"
                );
            })
            .ok()
    }

    /// Searches a mailbox using metadata and headers.
    pub(crate) async fn search_mailbox(
        &self,
        access: &MailAccountAccess,
        request: &SearchRequest,
    ) -> SearchResult {
        let body = SearchMailboxRequest {
            mail_account: *access,
            mailbox_id: request.mailbox_id,
            criteria: request.criteria.clone(),
        };
        let Ok(response) = self
            .call::<_, SearchMailboxResponse>(SHORT_CALL, SEARCH_MAILBOX_PATH, &body)
            .await
        else {
            return SearchResult::Unavailable;
        };
        if !response.found {
            return SearchResult::NotFound;
        }
        SearchResult::Found(response.uids)
    }

    /// Sends a sign-in or Mailbox operation as JSON; `Err` means Compute could not answer.
    async fn call<Q: Serialize, R: DeserializeOwned>(
        &self,
        kind: CallKind,
        path: &str,
        request: &Q,
    ) -> Result<R, ()> {
        let request = self.client.post(self.endpoint(path)).json(request);
        self.exchange(kind, path, CALL_EVENTS, request).await
    }

    /// Passes a client's JMAP request to Compute at `path`, which may carry a query.
    ///
    /// The client's `Authorization` travels in [`MAIL_AUTHORIZATION_HEADER`],
    /// and `origin`, when given, in [`JMAP_ORIGIN_HEADER`].
    pub(crate) async fn jmap(
        &self,
        method: Method,
        path: &str,
        client_headers: &HeaderMap,
        origin: Option<&HeaderValue>,
        body: impl Into<Body>,
    ) -> Result<reqwest::Response, reqwest::Error> {
        let (path, query) = path
            .split_once('?')
            .map_or((path, None), |(path, query)| (path, Some(query)));
        let mut url = self.endpoint(path);
        url.set_query(query);
        let mut request = self
            .client
            .request(method, url)
            .header(AUTHORIZATION, self.authorization())
            .header(REQUEST_ID_HEADER, new_request_id().to_string())
            .body(body);
        if let Some(authorization) = client_headers.get(AUTHORIZATION) {
            request = request.header(MAIL_AUTHORIZATION_HEADER, authorization);
        }
        if let Some(content_type) = client_headers.get(CONTENT_TYPE) {
            request = request.header(CONTENT_TYPE, content_type);
        }
        if let Some(content_length) = client_headers.get(CONTENT_LENGTH) {
            request = request.header(CONTENT_LENGTH, content_length);
        }
        if let Some(id) = client_headers.get("last-event-id") {
            request = request.header("last-event-id", id);
        }
        if let Some(origin) = origin {
            request = request.header(JMAP_ORIGIN_HEADER, origin);
        }
        request.send().await
    }

    fn endpoint(&self, path: &str) -> Url {
        let mut url = self.url.clone();
        url.set_path(path);
        url
    }

    fn authorization(&self) -> String {
        format!("Bearer {}", self.secret.expose_secret())
    }
}

impl Upload {
    /// Sends the next part of the message.
    pub(crate) async fn send(&self, part: Vec<u8>) {
        // A closed queue means the request already failed; `finish` reports it.
        if self.parts.send(Ok(part)).await.is_err() {
            tracing::debug!(
                event = "upload.already_ended",
                "message upload already ended"
            );
        }
    }

    /// Ends the message and returns Compute’s delivery outcome.
    pub(crate) async fn finish(self) -> DeliveryOutcome {
        drop(self.parts);
        self.response.await.unwrap_or_else(|error| {
            tracing::error!(event = "upload.task_failed", %error, "message upload task failed");
            DeliveryOutcome::Unavailable
        })
    }

    /// Fails the upload so Compute discards what it received.
    pub(crate) async fn abort(self) {
        if self
            .parts
            .send(Err(io::Error::other("message aborted")))
            .await
            .is_err()
        {
            tracing::debug!(
                event = "upload.already_ended",
                "message upload already ended"
            );
        }
        // Cancelling the request ends the body Compute is reading with an error.
        self.response.abort();
    }
}

fn log_failed_call(path: &str, error: &CallFailure) {
    tracing::warn!(event = "compute.call_failed", %error, path, "Compute call failed");
}

/// A fresh ID for one request to Compute, so Compute's logs for it can be found.
fn new_request_id() -> RequestId {
    RequestId::generate()
}

/// Result of an inbound SMTP delivery to Compute.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum DeliveryOutcome {
    Stored,
    MailAccountOverStorageQuota,
    InstanceOverStorageQuota,
    Unavailable,
}

/// Reads Compute's answer; an accepted address must name its instance.
fn route(response: &CheckRecipientResponse) -> Option<Route> {
    match (response.recipient, response.instance_id) {
        (RecipientCheck::Accepted, Some(instance_id)) => Some(Route::Accepted {
            instance_id,
            storage_limits: response.storage_limits,
        }),
        (RecipientCheck::Accepted, None) => {
            tracing::warn!(
                event = "recipient_check.missing_instance",
                "recipient check accepted an address without an instance"
            );
            None
        }
        (RecipientCheck::UnknownMailAccount, _) => Some(Route::UnknownMailAccount),
        (RecipientCheck::OverStorageQuota(StorageQuotaScope::MailAccount), _) => {
            Some(Route::MailAccountOverStorageQuota)
        }
        (RecipientCheck::OverStorageQuota(StorageQuotaScope::Instance), _) => {
            Some(Route::InstanceOverStorageQuota)
        }
        (RecipientCheck::NotRouted, _) => Some(Route::NotRouted),
    }
}

#[cfg(test)]
mod tests {
    use haku_contract::REQUEST_ID_HEADER;
    use secrecy::SecretString;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    use super::Compute;

    /// Two calls to a stand-in Compute, which answers each with an error and returns what it received.
    async fn requests_received_by_compute() -> anyhow::Result<Vec<String>> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        let compute = Compute::new(url, SecretString::from("0".repeat(64)))?;
        let server = tokio::spawn(async move {
            let mut requests = Vec::new();
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().await?;
                let mut buffer = vec![0; 8192];
                let read = stream.read(&mut buffer).await?;
                requests.push(String::from_utf8_lossy(&buffer[..read]).to_ascii_lowercase());
                stream
                    .write_all(
                        b"HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
                    )
                    .await?;
            }
            Ok::<_, std::io::Error>(requests)
        });
        // The stand-in answers 500, so both calls fail after the request has been sent.
        assert!(compute.routing_revision(None).await.is_err());
        assert!(compute.routing_revision(None).await.is_err());
        Ok(server.await??)
    }

    /// The value of a header in a raw request, which the test has lowercased.
    fn header_value<'request>(request: &'request str, name: &str) -> Option<&'request str> {
        request
            .lines()
            .find_map(|line| line.strip_prefix(&format!("{name}: ")))
            .map(str::trim)
    }

    #[tokio::test]
    async fn every_call_to_compute_carries_its_own_request_id() -> anyhow::Result<()> {
        let requests = requests_received_by_compute().await?;
        let ids: Vec<&str> = requests
            .iter()
            .filter_map(|request| header_value(request, REQUEST_ID_HEADER))
            .collect();
        assert_eq!(ids.len(), 2, "{requests:?}");
        assert!(
            ids.iter()
                .all(|id| id.parse::<haku_id::RequestId>().is_ok()),
            "{ids:?}"
        );
        assert_ne!(ids[0], ids[1]);
        assert!(
            requests
                .iter()
                .all(|request| header_value(request, "authorization").is_some())
        );
        Ok(())
    }
}
