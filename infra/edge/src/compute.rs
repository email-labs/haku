//! The internal Compute API, as Edge calls it.

mod call;
mod delivery;
mod jmap;
mod message;
mod request;
mod stream;
mod submission;
#[cfg(test)]
pub(crate) mod testing;

pub(crate) use delivery::{DeliveryOutcome, DeliveryUpload, Envelope};
pub(crate) use jmap::{JmapAnswer, JmapFailure, JmapRequest};
pub(crate) use submission::SubmissionUpload;

use std::{collections::HashMap, time::Duration};

use haku_contract::{
    AUTHENTICATE_MAIL_ACCOUNT_PATH, AuthenticateMailAccountRequest,
    AuthenticateMailAccountResponse, CHECK_RECIPIENT_PATH, COPY_MESSAGES_PATH, CREATE_MAILBOX_PATH,
    CheckRecipientRequest, CheckRecipientResponse, CreateMailboxRequest, DELETE_MAILBOX_PATH,
    DeleteMailboxRequest, EXPUNGE_MAILBOX_PATH, ExpungeMailboxRequest, LIST_MAILBOXES_PATH,
    LIST_SUBSCRIBED_MAILBOXES_PATH, ListMailboxesRequest, ListMailboxesResponse,
    ListSubscribedMailboxesResponse, MAIL_ACCOUNT_STORAGE_QUOTA_PATH, MAIL_CHANGE_WAIT,
    MOVE_MESSAGES_PATH, MailAccountAccess, MailAccountStorageQuotaRequest,
    MailAccountStorageQuotaResponse, MailboxMutationResponse, READ_MAILBOX_PATH,
    READ_MESSAGE_METADATA_PATH, RENAME_MAILBOX_PATH, ROUTING_CHANGE_WAIT, ROUTING_CHANGES_PATH,
    ReadMailboxRequest, ReadMailboxResponse, ReadMessageMetadataRequest,
    ReadMessageMetadataResponse, RecipientCheck, RenameMailboxRequest, SEARCH_MAILBOX_PATH,
    STORE_FLAGS_PATH, SUBSCRIBE_MAILBOX_PATH, SearchMailboxRequest, SearchMailboxResponse,
    StoreFlagsRequest, SubscribeMailboxRequest, TransferMessagesRequest,
};
use haku_core::{
    email_address::EmailAddress,
    imap::{
        CachedImapMetadata, ExpungeOutcome, MailboxMutationOutcome, StoreFlagsOutcome,
        SubscribedMailbox, TransferOutcome,
    },
    message::Uid,
    storage_quota::StorageQuotaScope,
};
use haku_id::MailboxId;
use haku_protocol::imap::{
    Credentials, ExpungeRequest, MailAccountStorageQuota, MailboxRead, SearchRequest, SearchResult,
    StoreRequest, TransferRequest,
};
use reqwest::{Method, Url};
use secrecy::SecretString;
use serde::{Serialize, de::DeserializeOwned};

use self::{
    call::{CallKind, FailureEvents, SHORT_CALL_TIMEOUT},
    request::ComputeClient,
};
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

/// Outcome of reading cached IMAP metadata from Compute.
#[derive(Debug)]
pub(crate) enum MessageMetadataRead {
    /// Compute returned cached metadata for the requested UIDs.
    Found(HashMap<Uid, CachedImapMetadata>),
    /// Compute returned `404 Not Found` (an older Compute without this endpoint).
    Unsupported,
    /// Compute could not be reached or failed to answer.
    Unavailable,
}

/// Calls Compute with Edge's secret.
#[derive(Clone, Debug)]
pub(crate) struct Compute {
    client: ComputeClient,
}

impl Compute {
    /// Builds the client every call to Compute shares.
    ///
    /// # Errors
    ///
    /// Returns an error if the HTTP client cannot be initialized.
    pub(crate) fn new(url: Url, secret: SecretString) -> anyhow::Result<Self> {
        Ok(Self {
            client: ComputeClient::new(url, secret)?,
        })
    }

    /// Waits for the latest routing revision; `Err` means Compute could not answer.
    pub(crate) async fn routing_revision(
        &self,
        since: Option<uuid::Uuid>,
    ) -> Result<uuid::Uuid, ()> {
        let query = since.map(|since| format!("since={since}"));
        call::exchange(
            CallKind::LongWait {
                held: ROUTING_CHANGE_WAIT,
                limit: ROUTING_REVISION_TIMEOUT,
            },
            ROUTING_CHANGES_PATH,
            FailureEvents {
                failed: "routing.subscription_failed",
                invalid_answer: "routing.subscription_failed",
            },
            self.client
                .request(Method::GET, ROUTING_CHANGES_PATH, query.as_deref()),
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
        let response = call::exchange::<CheckRecipientResponse>(
            CallKind::Short {
                limit: CHECK_RECIPIENT_TIMEOUT,
            },
            CHECK_RECIPIENT_PATH,
            FailureEvents {
                failed: "recipient_check.failed",
                invalid_answer: "recipient_check.failed",
            },
            self.client.post(CHECK_RECIPIENT_PATH).json(&request),
        )
        .await
        .ok()?;
        route(&response)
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
        path: &'static str,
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

    /// Reads cached IMAP envelope and body structure metadata for a batch of UIDs in a mailbox.
    ///
    /// Returns [`MessageMetadataRead::Unsupported`] when an older Compute answers `404 Not Found`
    /// so `FETCH` can fall back to reading raw messages during a rolling upgrade.
    pub(crate) async fn read_message_metadata(
        &self,
        access: &MailAccountAccess,
        mailbox_id: MailboxId,
        uids: &[Uid],
    ) -> MessageMetadataRead {
        let request = ReadMessageMetadataRequest {
            mail_account: *access,
            mailbox_id,
            uids: uids.to_vec(),
        };
        let request = self.client.post(READ_MESSAGE_METADATA_PATH).json(&request);
        match call::exchange_optional::<ReadMessageMetadataResponse>(
            SHORT_CALL,
            READ_MESSAGE_METADATA_PATH,
            CALL_EVENTS,
            request,
        )
        .await
        {
            Ok(Some(response)) => MessageMetadataRead::Found(
                response
                    .messages
                    .into_iter()
                    .map(|entry| (entry.uid, entry.metadata))
                    .collect(),
            ),
            Ok(None) => MessageMetadataRead::Unsupported,
            Err(()) => MessageMetadataRead::Unavailable,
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
        path: &'static str,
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
        path: &'static str,
        request: &Q,
    ) -> Result<R, ()> {
        let request = self.client.post(path).json(request);
        call::exchange(kind, path, CALL_EVENTS, request).await
    }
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
