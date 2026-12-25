//! IMAP connections, driven by the portable session.

use std::{collections::HashMap, net::IpAddr, time::Duration};

use haku_contract::MailAccountAccess;
use haku_core::{
    imap::{CachedImapMetadata, FlagUpdateMode},
    message::Uid,
};
use haku_protocol::imap::{
    Authentication, Credentials, Event, FetchRequest, MailboxRead, SearchResult, Session,
    StoreRequest,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    time::{Instant, sleep, timeout_at},
};

use tokio_rustls::TlsAcceptor;

use crate::{
    compute::{Compute, MessageMetadataRead},
    sign_in::SignInLimits,
};

/// How long Edge waits for the client; RFC 3501 section 5.4 asks for at least 30 minutes.
const READ_TIMEOUT: Duration = Duration::from_mins(30);

/// Size of each read from the connection.
const READ_BUFFER_SIZE: usize = 16 * 1024;

/// Pause before reopening a failed IDLE mailbox watch so Edge does not hammer Compute.
const WATCH_RETRY_DELAY: Duration = Duration::from_secs(2);

/// Serves one IMAP connection until the client logs out, disconnects or times out.
///
/// # Errors
///
/// Returns an error if writing to or reading from the connection fails.
pub(crate) async fn serve<S>(
    mut stream: S,
    compute: &Compute,
    client: IpAddr,
    limits: &SignInLimits,
    max_message_size: u64,
    tls: &TlsAcceptor,
    implicit: bool,
) -> std::io::Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    if implicit {
        let mut stream = tls.accept(stream).await?;
        let mut session = Session::with_max_message_size(max_message_size);
        stream.write_all(&session.greeting()).await?;
        converse(&mut stream, &mut session, compute, client, limits).await?;
        stream.shutdown().await?;
    } else {
        let mut session = Session::plaintext(max_message_size);
        stream.write_all(&session.greeting()).await?;
        if converse(&mut stream, &mut session, compute, client, limits).await? {
            let mut stream = tls.accept(stream).await?;
            session.tls_started();
            converse(&mut stream, &mut session, compute, client, limits).await?;
            stream.shutdown().await?;
        }
    }
    Ok(())
}

/// Returns true if the client requested a TLS upgrade.
async fn converse<S>(
    stream: &mut S,
    session: &mut Session,
    compute: &Compute,
    client: IpAddr,
    limits: &SignInLimits,
) -> std::io::Result<bool>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let mut access: Option<MailAccountAccess> = None;
    let mut buffer = vec![0; READ_BUFFER_SIZE];
    let sign_in_scope = (client, limits);
    let mut deadline = Instant::now() + READ_TIMEOUT;
    loop {
        while let Some(event) = session.next_event() {
            if matches!(event, Event::StartTls) {
                stream.flush().await?;
                return Ok(true);
            }
            if handle(event, stream, session, &mut access, compute, sign_in_scope).await? {
                stream.flush().await?;
                return Ok(false);
            }
        }
        stream.flush().await?;
        let read = if let (Some((name, after)), Some(access)) = (session.idle_mailbox(), &access) {
            tokio::select! {
                read = timeout_at(deadline, stream.read(&mut buffer)) => read,
                refreshed = watch(compute, access, name.to_owned(), after) => {
                    session.mailbox_refreshed(refreshed);
                    continue;
                }
            }
        } else {
            timeout_at(deadline, stream.read(&mut buffer)).await
        };
        let read = match read {
            Ok(read) => read?,
            Err(_elapsed) => {
                stream.write_all(b"* BYE Idle too long\r\n").await?;
                stream.flush().await?;
                return Ok(false);
            }
        };
        if read == 0 {
            return Ok(false);
        }
        deadline = Instant::now() + READ_TIMEOUT;
        session.receive(&buffer[..read]);
    }
}

/// Reopens a failed watch after a pause instead of hammering Compute.
async fn watch(
    compute: &Compute,
    access: &MailAccountAccess,
    name: String,
    after: u64,
) -> MailboxRead {
    let read = compute.read_mailbox(access, name, Some(after)).await;
    if !matches!(read, MailboxRead::Found(_)) {
        sleep(WATCH_RETRY_DELAY).await;
    }
    read
}

/// Acts on one session event; returns true when the connection should close.
async fn handle<S>(
    event: Event,
    stream: &mut S,
    session: &mut Session,
    access: &mut Option<MailAccountAccess>,
    compute: &Compute,
    (client, limits): (IpAddr, &SignInLimits),
) -> std::io::Result<bool>
where
    S: AsyncWrite + Unpin,
{
    match event {
        Event::Reply(reply) => stream.write_all(&reply).await?,
        Event::Authenticate(credentials) => {
            stream.flush().await?;
            session.authenticated(sign_in(compute, credentials, access, client, limits).await);
        }
        Event::Close => return Ok(true),
        Event::StartTls => unreachable!("handled before dispatch"),
        Event::ListMailboxes
        | Event::ListSubscribedMailboxes
        | Event::ReadMailAccountStorageQuota
        | Event::ReadMailbox(_)
        | Event::RefreshMailbox(_)
        | Event::CreateMailbox(_)
        | Event::DeleteMailbox(_)
        | Event::RenameMailbox { .. }
        | Event::SubscribeMailbox { .. } => {
            handle_mailbox_event(event, stream, session, access.as_ref(), compute).await?;
        }
        Event::Fetch(_)
        | Event::StoreFlags(_)
        | Event::CopyMessages(_)
        | Event::MoveMessages(_)
        | Event::ExpungeMailbox(_)
        | Event::AppendMessage(_)
        | Event::SearchMailbox(_) => {
            handle_message_event(event, stream, session, access.as_ref(), compute).await?;
        }
    }
    Ok(false)
}

async fn handle_mailbox_event<S>(
    event: Event,
    stream: &mut S,
    session: &mut Session,
    access: Option<&MailAccountAccess>,
    compute: &Compute,
) -> std::io::Result<()>
where
    S: AsyncWrite + Unpin,
{
    let Some(access) = access else {
        reject_without_access(&event, session);
        return Ok(());
    };
    stream.flush().await?;
    match event {
        Event::ListMailboxes => {
            let names = compute.list_mailboxes(access).await;
            session.mailboxes_listed(names.as_deref());
        }
        Event::ListSubscribedMailboxes => {
            let mailboxes = compute.list_subscribed_mailboxes(access).await;
            session.subscribed_mailboxes_listed(mailboxes.as_deref());
        }
        Event::ReadMailAccountStorageQuota => {
            session.mail_account_storage_quota(compute.mail_account_storage_quota(access).await);
        }
        Event::ReadMailbox(name) => {
            let read = compute.read_mailbox(access, name, None).await;
            session.mailbox_read(read);
        }
        Event::RefreshMailbox(name) => {
            let read = compute.read_mailbox(access, name, None).await;
            session.mailbox_refreshed(read);
        }
        Event::CreateMailbox(name) => {
            session.mailbox_mutated(compute.create_mailbox(access, name).await);
        }
        Event::DeleteMailbox(name) => {
            session.mailbox_mutated(compute.delete_mailbox(access, name).await);
        }
        Event::RenameMailbox { from, to } => {
            session.mailbox_mutated(compute.rename_mailbox(access, from, to).await);
        }
        Event::SubscribeMailbox { name, subscribed } => {
            session.mailbox_mutated(compute.subscribe_mailbox(access, name, subscribed).await);
        }
        Event::Reply(_)
        | Event::Authenticate(_)
        | Event::Fetch(_)
        | Event::StoreFlags(_)
        | Event::CopyMessages(_)
        | Event::MoveMessages(_)
        | Event::ExpungeMailbox(_)
        | Event::AppendMessage(_)
        | Event::SearchMailbox(_)
        | Event::StartTls
        | Event::Close => {}
    }
    Ok(())
}

async fn handle_message_event<S>(
    event: Event,
    stream: &mut S,
    session: &mut Session,
    access: Option<&MailAccountAccess>,
    compute: &Compute,
) -> std::io::Result<()>
where
    S: AsyncWrite + Unpin,
{
    let Some(access) = access else {
        reject_without_access(&event, session);
        return Ok(());
    };
    stream.flush().await?;
    match event {
        Event::Fetch(request) => match fetch(&request, stream, session, access, compute).await? {
            Some(change_counter) => session.fetch_finished(true, change_counter),
            None => session.fetch_finished(false, None),
        },
        Event::StoreFlags(request) => {
            session.flags_stored(compute.store_flags(access, &request).await);
        }
        Event::CopyMessages(request) => {
            session.messages_copied(compute.copy_messages(access, &request).await);
        }
        Event::MoveMessages(request) => {
            session.messages_moved(compute.move_messages(access, &request).await);
        }
        Event::ExpungeMailbox(request) => {
            session.mailbox_expunged(compute.expunge_mailbox(access, &request).await);
        }
        Event::AppendMessage(request) => {
            session.message_appended(compute.append_message(access, request).await);
        }
        Event::SearchMailbox(request) => {
            session.mailbox_searched(compute.search_mailbox(access, &request).await);
        }
        Event::Reply(_)
        | Event::Authenticate(_)
        | Event::ListMailboxes
        | Event::ListSubscribedMailboxes
        | Event::ReadMailAccountStorageQuota
        | Event::ReadMailbox(_)
        | Event::RefreshMailbox(_)
        | Event::CreateMailbox(_)
        | Event::DeleteMailbox(_)
        | Event::RenameMailbox { .. }
        | Event::SubscribeMailbox { .. }
        | Event::StartTls
        | Event::Close => {}
    }
    Ok(())
}

fn reject_without_access(event: &Event, session: &mut Session) {
    match event {
        Event::ListMailboxes => session.mailboxes_listed(None),
        Event::ListSubscribedMailboxes => session.subscribed_mailboxes_listed(None),
        Event::ReadMailAccountStorageQuota => session.mail_account_storage_quota(None),
        Event::ReadMailbox(_) => session.mailbox_read(MailboxRead::Unavailable),
        Event::RefreshMailbox(_) => session.mailbox_refreshed(MailboxRead::Unavailable),
        Event::Fetch(_) => session.fetch_finished(false, None),
        Event::CreateMailbox(_)
        | Event::DeleteMailbox(_)
        | Event::RenameMailbox { .. }
        | Event::SubscribeMailbox { .. } => {
            session.mailbox_mutated(None);
        }
        Event::StoreFlags(_) => session.flags_stored(None),
        Event::CopyMessages(_) => session.messages_copied(None),
        Event::MoveMessages(_) => session.messages_moved(None),
        Event::ExpungeMailbox(_) => session.mailbox_expunged(None),
        Event::AppendMessage(_) => session.message_appended(None),
        Event::SearchMailbox(_) => session.mailbox_searched(SearchResult::Unavailable),
        Event::Reply(_) | Event::Authenticate(_) | Event::StartTls | Event::Close => {}
    }
}

/// Checks credentials with Compute and keeps the mail account they name.
async fn sign_in(
    compute: &Compute,
    credentials: Credentials,
    access: &mut Option<MailAccountAccess>,
    client: IpAddr,
    limits: &SignInLimits,
) -> Authentication {
    let Some(attempt) = limits.begin(client, Some(&credentials.username)) else {
        return Authentication::Rejected;
    };
    match compute.authenticate(credentials).await {
        Ok(Some(mail_account)) => {
            tracing::info!(
                event = "imap.sign_in",
                instance_id = %mail_account.instance_id,
                mail_account_id = %mail_account.mail_account_id,
                "IMAP sign-in"
            );
            *access = Some(mail_account);
            Authentication::Accepted
        }
        Ok(None) => {
            attempt.rejected();
            Authentication::Rejected
        }
        Err(()) => Authentication::Unavailable,
    }
}

/// Maximum UIDs requested per metadata batch from Compute.
///
/// Matches storage's per-query SQLite parameter batch size and keeps JSON request bodies
/// well within Compute's 1 MiB metadata request limit even on `FETCH 1:* ENVELOPE`.
const MAX_METADATA_BATCH_UIDS: usize = 500;

/// Loads cached IMAP metadata for a `FETCH` command in bounded batches when any target needs it.
async fn load_fetch_metadata<S>(
    request: &FetchRequest,
    stream: &mut S,
    access: &MailAccountAccess,
    compute: &Compute,
) -> std::io::Result<Option<HashMap<Uid, CachedImapMetadata>>>
where
    S: AsyncWrite + Unpin,
{
    if !request.requirements.needs_metadata() {
        return Ok(Some(HashMap::new()));
    }
    stream.flush().await?;
    let uids: Vec<Uid> = request
        .messages
        .iter()
        .map(|target| target.message.uid)
        .collect();
    let mut metadata_by_uid = HashMap::with_capacity(uids.len());
    for batch in uids.chunks(MAX_METADATA_BATCH_UIDS) {
        match compute
            .read_message_metadata(access, request.mailbox_id, batch)
            .await
        {
            MessageMetadataRead::Found(chunk) => metadata_by_uid.extend(chunk),
            MessageMetadataRead::Unsupported => return Ok(Some(HashMap::new())),
            MessageMetadataRead::Unavailable => return Ok(None),
        }
    }
    Ok(Some(metadata_by_uid))
}

/// Writes one response per message, holding at most one message in memory.
///
/// Returns `None` when a message could not be read or `\Seen` flags could not be stored,
/// and `Some(change_counter)` on success (with `Some(counter)` when `\Seen` was updated).
async fn fetch<S>(
    request: &FetchRequest,
    stream: &mut S,
    session: &Session,
    access: &MailAccountAccess,
    compute: &Compute,
) -> std::io::Result<Option<Option<u64>>>
where
    S: AsyncWrite + Unpin,
{
    let Some(metadata_by_uid) = load_fetch_metadata(request, stream, access, compute).await? else {
        return Ok(None);
    };
    for target in &request.messages {
        let metadata = metadata_by_uid.get(&target.message.uid);
        let content = if request.requirements.needs_content_with(metadata) {
            stream.flush().await?;
            let Some(content) = compute
                .read_message(access, request.mailbox_id, target.message.uid)
                .await
            else {
                return Ok(None);
            };
            Some(content)
        } else {
            None
        };
        let response = session.fetch_response(target, metadata, content.as_deref());
        for chunk in &response.chunks {
            stream.write_all(chunk.as_bytes()).await?;
        }
    }
    if request.mark_seen_uids.is_empty() {
        return Ok(Some(None));
    }
    let store = StoreRequest {
        mailbox_id: request.mailbox_id,
        uids: request.mark_seen_uids.clone(),
        mode: FlagUpdateMode::Add,
        deleted: false,
        keywords: vec![String::from("$seen")],
    };
    match compute.store_flags(access, &store).await {
        Some(outcome) if outcome.found => Ok(Some(Some(outcome.change_counter))),
        Some(_) | None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{
        Json, Router,
        body::to_bytes,
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
        routing::post,
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use haku_contract::{
        APPEND_MESSAGE_PATH, APPEND_REQUEST_HEADER, AUTHENTICATE_MAIL_ACCOUNT_PATH,
        AppendMessageRequest, AuthenticateMailAccountRequest, AuthenticateMailAccountResponse,
        COPY_MESSAGES_PATH, CREATE_MAILBOX_PATH, CreateMailboxRequest, DELETE_MAILBOX_PATH,
        DeleteMailboxRequest, EXPUNGE_MAILBOX_PATH, ExpungeMailboxRequest, LIST_MAILBOXES_PATH,
        LIST_SUBSCRIBED_MAILBOXES_PATH, ListMailboxesRequest, ListMailboxesResponse,
        ListSubscribedMailboxesResponse, MAIL_ACCOUNT_STORAGE_QUOTA_PATH, MOVE_MESSAGES_PATH,
        MailAccountAccess, MailAccountStorageQuotaRequest, MailAccountStorageQuotaResponse,
        MailboxMutationResponse, READ_MAILBOX_PATH, READ_MESSAGE_METADATA_PATH, READ_MESSAGE_PATH,
        RENAME_MAILBOX_PATH, ReadMailboxRequest, ReadMailboxResponse, ReadMessageMetadataRequest,
        ReadMessageMetadataResponse, ReadMessageRequest, RenameMailboxRequest, SEARCH_MAILBOX_PATH,
        STORE_FLAGS_PATH, SUBSCRIBE_MAILBOX_PATH, SearchMailboxRequest, SearchMailboxResponse,
        StoreFlagsRequest, SubscribeMailboxRequest, TransferMessagesRequest,
    };
    use haku_core::imap::{
        AppendOutcome, CachedImapMetadata, ExpungeOutcome, MailboxContents, MailboxMessage,
        MailboxMutationOutcome, MessageImapMetadata, StoreFlagsOutcome, StoredMessageFlags,
        SubscribedMailbox, TransferOutcome,
    };
    use haku_core::message::{Uid, UidValidity};
    use haku_id::{InstanceId, MailAccountId, MailboxId};
    use secrecy::{ExposeSecret, SecretString};
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};

    use super::Duration;
    use crate::compute::{
        Compute,
        testing::{StandIn, TEST_IO_TIMEOUT, pass},
    };

    const MESSAGE: &[u8] = b"Subject: Hello\r\n\r\nHello\r\n";

    const INBOX_ID: MailboxId = MailboxId::from_u128(3);

    fn access() -> MailAccountAccess {
        MailAccountAccess {
            instance_id: InstanceId::from_u128(1),
            mail_account_id: MailAccountId::from_u128(2),
        }
    }

    /// Starts a stand-in for Compute with one mail account holding one message.
    async fn fake_compute() -> anyhow::Result<Compute> {
        let application = Router::new()
            .route(
                AUTHENTICATE_MAIL_ACCOUNT_PATH,
                post(
                    |Json(request): Json<AuthenticateMailAccountRequest>| async move {
                        let valid = request.username == "mail@example.test"
                            && request.password.expose_secret() == "secret";
                        Json(AuthenticateMailAccountResponse {
                            mail_account: valid.then(access),
                        })
                    },
                ),
            )
            .route(
                MAIL_ACCOUNT_STORAGE_QUOTA_PATH,
                post(
                    |Json(request): Json<MailAccountStorageQuotaRequest>| async move {
                        assert_eq!(request.mail_account, access());
                        Json(MailAccountStorageQuotaResponse {
                            usage_bytes: 25,
                            limit_bytes: Some(4096),
                        })
                    },
                ),
            )
            .route(
                LIST_MAILBOXES_PATH,
                post(|Json(request): Json<ListMailboxesRequest>| async move {
                    assert_eq!(request.mail_account, access());
                    Json(ListMailboxesResponse {
                        names: vec!["INBOX".to_owned()],
                    })
                }),
            )
            .route(
                READ_MAILBOX_PATH,
                post(|Json(request): Json<ReadMailboxRequest>| async move {
                    Json(ReadMailboxResponse {
                        mailbox: (request.name == "INBOX").then(|| MailboxContents {
                            id: INBOX_ID,
                            uid_validity: UidValidity::new(7)
                                .expect("fixture UID field is non-zero"),
                            uid_next: Uid::new(2).expect("fixture UID field is non-zero"),
                            change_counter: 1,
                            messages: vec![MailboxMessage {
                                uid: haku_core::message::Uid::new(1).expect("nonzero UID"),
                                size: MESSAGE.len() as u64,
                                received_at: 0,
                                deleted: false,
                                keywords: Vec::new(),
                            }],
                        }),
                    })
                }),
            )
            .route(
                READ_MESSAGE_PATH,
                post(|Json(request): Json<ReadMessageRequest>| async move {
                    if request.mailbox_id == INBOX_ID && request.uid.get() == 1 {
                        Ok(MESSAGE.to_vec())
                    } else {
                        Err(StatusCode::NOT_FOUND)
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        tokio::spawn(async move { axum::serve(listener, application).await });
        Compute::new(url, SecretString::from("0".repeat(64)))
    }

    /// Starts serving one connection and returns the client's end of it.
    fn connect(
        compute: Compute,
    ) -> (
        tokio::io::DuplexStream,
        tokio::task::JoinHandle<std::io::Result<bool>>,
    ) {
        let (client, mut server) = tokio::io::duplex(64 * 1024);
        let edge = tokio::spawn(async move {
            let mut session = haku_protocol::imap::Session::with_max_message_size(
                haku_protocol::imap::DEFAULT_MAX_APPEND_SIZE,
            );
            server.write_all(&session.greeting()).await?;
            super::converse(
                &mut server,
                &mut session,
                &compute,
                std::net::Ipv4Addr::LOCALHOST.into(),
                &crate::sign_in::SignInLimits::default(),
            )
            .await
        });
        (client, edge)
    }

    /// Sends the whole script, then returns everything Edge wrote until it closed.
    async fn converse(compute: Compute, script: &str) -> anyhow::Result<String> {
        let (mut client, edge) = connect(compute);
        client.write_all(script.as_bytes()).await?;
        let mut output = Vec::new();
        client.read_to_end(&mut output).await?;
        edge.await??;
        Ok(String::from_utf8(output)?)
    }

    #[tokio::test]
    async fn tls_listeners_protect_authentication_and_reload() -> anyhow::Result<()> {
        use crate::tls::{
            Certificates,
            testing::{TestCertificate, connect},
        };
        use tokio::io::BufReader;
        let directory = tempfile::tempdir()?;
        let certificate = TestCertificate::generate()?;
        let certificates = Certificates::load(certificate.write(directory.path())?)?;
        let acceptor = certificates.acceptor()?;
        let compute = fake_compute().await?;
        let (client, server) = tokio::io::duplex(65536);
        let tls = acceptor.clone();
        let task = tokio::spawn(async move {
            super::serve(
                server,
                &compute,
                std::net::Ipv4Addr::LOCALHOST.into(),
                &crate::sign_in::SignInLimits::default(),
                1024,
                &tls,
                false,
            )
            .await
        });
        let mut client = BufReader::new(client);
        let mut line = String::new();
        client.read_line(&mut line).await?;
        assert!(line.contains("STARTTLS LOGINDISABLED"));
        client.get_mut().write_all(b"a LOGIN mail@example.test secret\r\nb AUTHENTICATE PLAIN\r\nc STARTTLS\r\nx LOGIN mail@example.test secret\r\n").await?;
        for expected in ["a NO", "b NO", "c OK"] {
            line.clear();
            client.read_line(&mut line).await?;
            assert!(line.starts_with(expected), "{line}");
        }
        assert_eq!(client.buffer(), &[] as &[u8]);
        let mut client = BufReader::new(connect(client.into_inner(), &certificate.der).await?);
        client
            .get_mut()
            .write_all(b"d CAPABILITY\r\ne LOGIN mail@example.test secret\r\nf LOGOUT\r\n")
            .await?;
        let mut output = String::new();
        client.read_to_string(&mut output).await?;
        assert!(output.contains("AUTH=PLAIN"));
        assert!(!output.contains("LOGINDISABLED"));
        assert!(!output.contains("x OK"));
        assert!(output.contains("e OK"), "{output}");
        task.await??;

        let replacement = TestCertificate::generate()?;
        replacement.write(directory.path())?;
        assert!(certificates.reload()?);
        let compute = fake_compute().await?;
        let (client, server) = tokio::io::duplex(65536);
        let task = tokio::spawn(async move {
            super::serve(
                server,
                &compute,
                std::net::Ipv4Addr::LOCALHOST.into(),
                &crate::sign_in::SignInLimits::default(),
                1024,
                &acceptor,
                true,
            )
            .await
        });
        let mut client = BufReader::new(connect(client, &replacement.der).await?);
        line.clear();
        client.read_line(&mut line).await?;
        assert!(line.contains("AUTH=PLAIN"));
        client
            .get_mut()
            .write_all(b"a LOGIN mail@example.test secret\r\nb LOGOUT\r\n")
            .await?;
        output.clear();
        client.read_to_string(&mut output).await?;
        assert!(output.contains("a OK"), "{output}");
        task.await??;
        Ok(())
    }

    #[tokio::test]
    async fn client_signs_in_and_reads_the_inbox() -> anyhow::Result<()> {
        let output = converse(
            fake_compute().await?,
            "a LOGIN mail@example.test wrong\r\n\
             b LOGIN mail@example.test secret\r\n\
             c LIST \"\" *\r\n\
             d SELECT INBOX\r\n\
             e UID FETCH 1:* (UID RFC822.SIZE BODY.PEEK[])\r\n\
             f LOGOUT\r\n",
        )
        .await?;
        assert!(output.contains("a NO [AUTHENTICATIONFAILED]"), "{output}");
        assert!(output.contains("b OK"), "{output}");
        assert!(output.contains("* LIST () \"/\" INBOX\r\n"), "{output}");
        assert!(output.contains("* OK [UIDVALIDITY 7]"), "{output}");
        assert!(
            output.contains(
                "* 1 FETCH (UID 1 RFC822.SIZE 25 BODY[] {25}\r\nSubject: Hello\r\n\r\nHello\r\n)\r\ne OK FETCH completed\r\n"
            ),
            "{output}"
        );
        assert!(output.ends_with("* BYE Logging out\r\nf OK LOGOUT completed\r\n"));
        Ok(())
    }

    #[tokio::test]
    async fn client_reads_the_authenticated_mail_account_storage_quota() -> anyhow::Result<()> {
        let output = converse(
            fake_compute().await?,
            "a LOGIN mail@example.test secret\r\n\
             b GETQUOTAROOT INBOX\r\n\
             c LOGOUT\r\n",
        )
        .await?;
        assert!(
            output.contains("* QUOTAROOT INBOX \"\"\r\n* QUOTA \"\" (STORAGE 1 4)\r\nb OK GETQUOTAROOT completed\r\n"),
            "{output}"
        );
        Ok(())
    }

    #[tokio::test]
    async fn unreachable_compute_is_a_temporary_failure() -> anyhow::Result<()> {
        let compute = Compute::new(
            "http://127.0.0.1:9".parse()?,
            SecretString::from("0".repeat(64)),
        )?;
        let output = converse(compute, "a LOGIN mail@example.test secret\r\nb LOGOUT\r\n").await?;
        assert!(output.contains("a NO [UNAVAILABLE]"), "{output}");
        Ok(())
    }

    #[tokio::test]
    async fn stalled_sign_in_is_unavailable_and_not_counted_as_failed() -> anyhow::Result<()> {
        let (stand_in, compute) = StandIn::start().await?;
        // Five failed sign-ins in a minute would lock the Mail Account out of a sixth.
        let script = "a LOGIN mail@example.test secret\r\n".repeat(6) + "b LOGOUT\r\n";
        let session = tokio::spawn(async move { converse(compute, &script).await });
        for _ in 0..6 {
            let _stalled = stand_in.receive().await?;
            pass(Duration::from_secs(61)).await;
        }
        let output = session.await??;
        assert_eq!(output.matches("a NO [UNAVAILABLE]").count(), 6, "{output}");
        Ok(())
    }

    /// An INBOX holding messages up to `last_uid`, as Compute answers it.
    fn inbox(last_uid: u32) -> anyhow::Result<String> {
        Ok(serde_json::to_string(&ReadMailboxResponse {
            mailbox: Some(MailboxContents {
                id: INBOX_ID,
                uid_validity: UidValidity::new(7).expect("fixture UID field is non-zero"),
                uid_next: test_uid(last_uid + 1),
                change_counter: last_uid.into(),
                messages: (1..=last_uid)
                    .map(|uid| MailboxMessage {
                        uid: test_uid(uid),
                        size: MESSAGE.len() as u64,
                        received_at: 0,
                        deleted: false,
                        keywords: Vec::new(),
                    })
                    .collect(),
            }),
        })?)
    }

    #[tokio::test]
    async fn idle_waits_again_after_compute_stalls() -> anyhow::Result<()> {
        let (stand_in, compute) = StandIn::start().await?;
        let (mut client, edge) = connect(compute);
        client
            .write_all(b"a LOGIN mail@example.test secret\r\nb SELECT INBOX\r\nc IDLE\r\n")
            .await?;
        let mut sign_in = stand_in.receive().await?;
        sign_in
            .answer(&serde_json::to_string(&AuthenticateMailAccountResponse {
                mail_account: Some(access()),
            })?)
            .await?;
        let mut select = sign_in.next().await?;
        select.answer(&inbox(1)?).await?;
        let mut stalled = select.next().await?;
        // The limit of the wait, then the pause before Edge starts another.
        pass(Duration::from_secs(15 + 60 + 3)).await;
        stalled.closed().await?;

        let mut watch = stand_in.receive().await?;
        watch.answer(&inbox(2)?).await?;
        let mut output = String::new();
        let mut client = tokio::io::BufReader::new(client);
        tokio::time::timeout(TEST_IO_TIMEOUT, async {
            while !output.contains("* 2 EXISTS") {
                assert_ne!(client.read_line(&mut output).await?, 0, "{output}");
            }
            anyhow::Ok(())
        })
        .await??;
        edge.abort();
        Ok(())
    }

    #[tokio::test]
    async fn zero_uid_fields_from_compute_are_temporary_failures() -> anyhow::Result<()> {
        let router = fake_organise_base()
            .route(
                COPY_MESSAGES_PATH,
                post(|| async {
                    r#"{"completed":{"destination_uid_validity":0,"source_uids":[1],"destination_uids":[2],"change_counter":42}}"#
                }),
            )
            .route(
                APPEND_MESSAGE_PATH,
                post(|| async {
                    r#"{"appended":{"uid_validity":0,"uid":2,"change_counter":42,"size":3,"received_at":0,"deleted":false,"keywords":[],"imap_metadata":{"envelope":[],"body_structure":[]}}}"#
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        tokio::spawn(async move { axum::serve(listener, router).await });
        let output = converse(
            Compute::new(url, SecretString::from("0".repeat(64)))?,
            "a LOGIN mail@example.test secret\r\n\
             b SELECT Broken\r\n\
             c SELECT INBOX\r\n\
             d COPY 1 Archive\r\n\
             e APPEND INBOX {3}\r\nabc\r\n\
             f LOGOUT\r\n",
        )
        .await?;
        assert!(
            output.contains("c OK [READ-WRITE] SELECT completed"),
            "{output}"
        );
        for tag in ["b", "d", "e"] {
            let reply =
                format!("{tag} NO [UNAVAILABLE] Mail data is unavailable, try again later\r\n");
            assert!(output.contains(&reply), "{output}");
        }
        Ok(())
    }

    #[tokio::test]
    async fn failed_mailbox_changes_are_temporary_failures() -> anyhow::Result<()> {
        // This stand-in serves no Mailbox changes, so each call to it fails.
        let output = converse(
            fake_compute().await?,
            "a LOGIN mail@example.test secret\r\n\
             b CREATE Archive\r\n\
             c RENAME Archive Old\r\n\
             d SUBSCRIBE Old\r\n\
             e UNSUBSCRIBE Old\r\n\
             f DELETE Old\r\n\
             g LOGOUT\r\n",
        )
        .await?;
        for tag in ["b", "c", "d", "e", "f"] {
            let reply =
                format!("{tag} NO [UNAVAILABLE] Mail data is unavailable, try again later\r\n");
            assert!(output.contains(&reply), "{output}");
        }
        Ok(())
    }

    #[tokio::test]
    async fn unknown_mailbox_mutation_outcome_is_a_temporary_failure() -> anyhow::Result<()> {
        let router = fake_organise_base().route(
            DELETE_MAILBOX_PATH,
            post(|Json(request): Json<DeleteMailboxRequest>| async move {
                match request.name.as_str() {
                    "Archive" => r#"{"outcome":"has_children"}"#.into_response(),
                    _ => r#"{"outcome":"future_outcome"}"#.into_response(),
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        tokio::spawn(async move { axum::serve(listener, router).await });
        let output = converse(
            Compute::new(url, SecretString::from("0".repeat(64)))?,
            "a LOGIN mail@example.test secret\r\n\
             b DELETE Archive\r\n\
             c DELETE Future\r\n\
             d LOGOUT\r\n",
        )
        .await?;
        assert!(
            output.contains("b NO [HASCHILDREN] Mailbox has children\r\n"),
            "{output}"
        );
        assert!(
            output.contains("c NO [UNAVAILABLE] Mail data is unavailable, try again later\r\n"),
            "{output}"
        );
        assert!(!output.contains("c OK"), "{output}");
        Ok(())
    }

    async fn fake_organise_compute() -> anyhow::Result<Compute> {
        let router = fake_message_organise_routes(fake_mailbox_routes(fake_organise_base()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        tokio::spawn(async move { axum::serve(listener, router).await });
        Compute::new(url, SecretString::from("0".repeat(64)))
    }

    fn fake_organise_base() -> Router {
        Router::new()
            .route(
                AUTHENTICATE_MAIL_ACCOUNT_PATH,
                post(
                    |Json(request): Json<AuthenticateMailAccountRequest>| async move {
                        let valid = request.username == "mail@example.test"
                            && request.password.expose_secret() == "secret";
                        Json(AuthenticateMailAccountResponse {
                            mail_account: valid.then(access),
                        })
                    },
                ),
            )
            .route(
                READ_MAILBOX_PATH,
                post(|Json(request): Json<ReadMailboxRequest>| async move {
                    if request.name == "Broken" {
                        return r#"{"mailbox":{"id":"broken","uid_validity":7,"uid_next":0,"change_counter":1,"messages":[]}}"#
                            .into_response();
                    }
                    Json(ReadMailboxResponse {
                        mailbox: Some(MailboxContents {
                            id: INBOX_ID,
                            uid_validity: UidValidity::new(7)
                                .expect("fixture UID field is non-zero"),
                            uid_next: Uid::new(2)
                                .expect("fixture UID field is non-zero"),
                            change_counter: 1,
                            messages: vec![MailboxMessage {
                                uid: haku_core::message::Uid::new(1).expect("nonzero UID"),
                                size: MESSAGE.len() as u64,
                                received_at: 0,
                                deleted: false,
                                keywords: Vec::new(),
                            }],
                        }),
                    }).into_response()
                }),
            )
            .route(
                READ_MESSAGE_PATH,
                post(|Json(_request): Json<ReadMessageRequest>| async move { MESSAGE.to_vec() }),
            )
    }

    fn fake_mailbox_routes(router: Router) -> Router {
        router
            .route(
                LIST_SUBSCRIBED_MAILBOXES_PATH,
                post(|Json(_request): Json<ListMailboxesRequest>| async move {
                    Json(ListSubscribedMailboxesResponse {
                        mailboxes: vec![SubscribedMailbox {
                            name: "Archive".to_owned(),
                            selectable: true,
                        }],
                    })
                }),
            )
            .route(
                CREATE_MAILBOX_PATH,
                post(|Json(_request): Json<CreateMailboxRequest>| async move {
                    Json(MailboxMutationResponse {
                        outcome: MailboxMutationOutcome::Ok,
                    })
                }),
            )
            .route(
                DELETE_MAILBOX_PATH,
                post(|Json(_request): Json<DeleteMailboxRequest>| async move {
                    Json(MailboxMutationResponse {
                        outcome: MailboxMutationOutcome::Ok,
                    })
                }),
            )
            .route(
                RENAME_MAILBOX_PATH,
                post(|Json(_request): Json<RenameMailboxRequest>| async move {
                    Json(MailboxMutationResponse {
                        outcome: MailboxMutationOutcome::Ok,
                    })
                }),
            )
            .route(
                SUBSCRIBE_MAILBOX_PATH,
                post(|Json(_request): Json<SubscribeMailboxRequest>| async move {
                    Json(MailboxMutationResponse {
                        outcome: MailboxMutationOutcome::Ok,
                    })
                }),
            )
    }

    fn test_uid(value: u32) -> haku_core::message::Uid {
        haku_core::message::Uid::new(value).expect("test UIDs are nonzero")
    }

    fn fake_message_organise_routes(router: Router) -> Router {
        router
            .route(
                STORE_FLAGS_PATH,
                post(|Json(request): Json<StoreFlagsRequest>| async move {
                    Json(StoreFlagsOutcome {
                        found: true,
                        change_counter: 2,
                        messages: request
                            .uids
                            .into_iter()
                            .map(|uid| StoredMessageFlags {
                                uid,
                                deleted: request.deleted,
                                keywords: request.keywords.clone(),
                            })
                            .collect(),
                    })
                }),
            )
            .route(
                COPY_MESSAGES_PATH,
                post(|Json(request): Json<TransferMessagesRequest>| async move {
                    Json(TransferOutcome::Completed {
                        destination_uid_validity: UidValidity::new(9)
                            .expect("fixture UID field is non-zero"),
                        source_uids: request.uids,
                        destination_uids: vec![test_uid(11)],
                        change_counter: 3,
                    })
                }),
            )
            .route(
                MOVE_MESSAGES_PATH,
                post(|Json(request): Json<TransferMessagesRequest>| async move {
                    Json(TransferOutcome::Completed {
                        destination_uid_validity: UidValidity::new(9)
                            .expect("fixture UID field is non-zero"),
                        source_uids: request.uids,
                        destination_uids: vec![test_uid(12)],
                        change_counter: 4,
                    })
                }),
            )
            .route(
                EXPUNGE_MAILBOX_PATH,
                post(|Json(_request): Json<ExpungeMailboxRequest>| async move {
                    Json(ExpungeOutcome {
                        found: true,
                        change_counter: 5,
                        expunged_uids: vec![test_uid(1)],
                    })
                }),
            )
            .route(
                APPEND_MESSAGE_PATH,
                post(|headers: HeaderMap, body: axum::body::Body| async move {
                    let raw = headers
                        .get(APPEND_REQUEST_HEADER)
                        .and_then(|v| STANDARD.decode(v.as_bytes()).ok())
                        .unwrap_or_default();
                    let meta: AppendMessageRequest =
                        serde_json::from_slice(&raw).expect("valid append header");
                    let bytes = to_bytes(body, 1024).await.expect("body fits");
                    Json(AppendOutcome::Appended {
                        uid_validity: UidValidity::new(7).expect("fixture UID field is non-zero"),
                        uid: test_uid(2),
                        change_counter: 6,
                        size: bytes.len() as u64,
                        received_at: meta.received_at.unwrap_or(100),
                        deleted: meta.deleted,
                        keywords: meta.keywords,
                        imap_metadata: haku_core::message::ImapMetadata::default(),
                    })
                }),
            )
            .route(
                SEARCH_MAILBOX_PATH,
                post(|Json(_request): Json<SearchMailboxRequest>| async move {
                    Json(SearchMailboxResponse {
                        found: true,
                        uids: vec![test_uid(1)],
                    })
                }),
            )
    }

    #[tokio::test]
    async fn organise_commands_relay_between_client_and_compute() -> anyhow::Result<()> {
        let output = converse(
            fake_organise_compute().await?,
            "a LOGIN mail@example.test secret\r\n\
             b CREATE Archive\r\n\
             c SUBSCRIBE Archive\r\n\
             d LSUB \"\" *\r\n\
             e APPEND Archive (\\Seen) {25}\r\nSubject: Hello\r\n\r\nHello\r\n\r\n\
             f SELECT INBOX\r\n\
             g FETCH 1 BODY[]\r\n\
             h SEARCH ALL\r\n\
             i STORE 1 +FLAGS (\\Deleted)\r\n\
             j COPY 1 Archive\r\n\
             k MOVE 1 Archive\r\n\
             l EXPUNGE\r\n\
             m CLOSE\r\n\
             n RENAME Archive Old\r\n\
             o DELETE Old\r\n\
             p LOGOUT\r\n",
        )
        .await?;
        assert!(output.contains("b OK CREATE completed\r\n"), "{output}");
        assert!(output.contains("c OK SUBSCRIBE completed\r\n"), "{output}");
        assert!(output.contains("* LSUB () \"/\" Archive\r\n"), "{output}");
        assert!(
            output.contains("e OK [APPENDUID 7 2] APPEND completed\r\n"),
            "{output}"
        );
        assert!(output.contains("g OK FETCH completed\r\n"), "{output}");
        assert!(output.contains("* SEARCH 1\r\n"), "{output}");
        assert!(
            output.contains("* 1 FETCH (FLAGS (\\Deleted))\r\n"),
            "{output}"
        );
        assert!(
            output.contains("j OK [COPYUID 9 1 11] COPY completed\r\n"),
            "{output}"
        );
        assert!(
            output.contains("* OK [COPYUID 9 1 12] Moved\r\n"),
            "{output}"
        );
        assert!(output.contains("* 1 EXPUNGE\r\n"), "{output}");
        assert!(output.contains("m OK CLOSE completed\r\n"), "{output}");
        assert!(output.contains("n OK RENAME completed\r\n"), "{output}");
        assert!(output.contains("o OK DELETE completed\r\n"), "{output}");
        Ok(())
    }

    #[derive(Default)]
    struct RecordedCalls {
        metadata_batches: Vec<Vec<haku_core::message::Uid>>,
        read_message_uids: Vec<haku_core::message::Uid>,
        read_mailbox_count: usize,
    }

    const SECOND_MESSAGE: &[u8] = b"From: Ana <ana@outside.test>\r\n\
        Subject: Legacy\r\nDate: Fri, 4 Dec 2026 10:00:00 +0000\r\n\r\nBody\r\n";

    fn tracked_mailbox_response() -> ReadMailboxResponse {
        ReadMailboxResponse {
            mailbox: Some(MailboxContents {
                id: INBOX_ID,
                uid_validity: UidValidity::new(7).expect("fixture UID field is non-zero"),
                uid_next: test_uid(3),
                change_counter: 1,
                messages: vec![
                    MailboxMessage {
                        uid: test_uid(1),
                        size: MESSAGE.len() as u64,
                        received_at: 0,
                        deleted: false,
                        keywords: Vec::new(),
                    },
                    MailboxMessage {
                        uid: test_uid(2),
                        size: SECOND_MESSAGE.len() as u64,
                        received_at: 0,
                        deleted: false,
                        keywords: Vec::new(),
                    },
                ],
            }),
        }
    }

    fn tracked_metadata_response(
        uids: Vec<haku_core::message::Uid>,
        first_meta: &haku_core::message::ImapMetadata,
    ) -> ReadMessageMetadataResponse {
        let mut messages = Vec::new();
        for uid in uids {
            if uid == test_uid(1) {
                messages.push(MessageImapMetadata {
                    uid,
                    metadata: CachedImapMetadata {
                        envelope: Some(first_meta.envelope.clone()),
                        body_structure: Some(first_meta.body_structure.clone()),
                    },
                });
            } else if uid == test_uid(2) {
                // Simulate a legacy message with missing cached metadata.
                messages.push(MessageImapMetadata {
                    uid,
                    metadata: CachedImapMetadata {
                        envelope: None,
                        body_structure: None,
                    },
                });
            }
        }
        ReadMessageMetadataResponse { messages }
    }

    async fn tracked_compute(
        metadata_error: Option<StatusCode>,
    ) -> anyhow::Result<(Compute, Arc<Mutex<RecordedCalls>>)> {
        let calls = Arc::new(Mutex::new(RecordedCalls::default()));
        let first_meta = haku_protocol::imap::message_metadata(MESSAGE);
        let calls_mailbox = Arc::clone(&calls);
        let calls_meta = Arc::clone(&calls);
        let calls_msg = Arc::clone(&calls);
        let router = Router::new()
            .route(
                AUTHENTICATE_MAIL_ACCOUNT_PATH,
                post(
                    |Json(request): Json<AuthenticateMailAccountRequest>| async move {
                        let valid = request.username == "mail@example.test"
                            && request.password.expose_secret() == "secret";
                        Json(AuthenticateMailAccountResponse {
                            mail_account: valid.then(access),
                        })
                    },
                ),
            )
            .route(
                READ_MAILBOX_PATH,
                post(move |Json(_request): Json<ReadMailboxRequest>| {
                    let calls = Arc::clone(&calls_mailbox);
                    async move {
                        calls
                            .lock()
                            .expect("test call recorder mutex is never poisoned")
                            .read_mailbox_count += 1;
                        Json(tracked_mailbox_response())
                    }
                }),
            )
            .route(
                READ_MESSAGE_METADATA_PATH,
                post(move |Json(request): Json<ReadMessageMetadataRequest>| {
                    let calls = Arc::clone(&calls_meta);
                    let first_meta = first_meta.clone();
                    async move {
                        calls
                            .lock()
                            .expect("test call recorder mutex is never poisoned")
                            .metadata_batches
                            .push(request.uids.clone());
                        if let Some(status) = metadata_error {
                            return Err(status);
                        }
                        Ok(Json(tracked_metadata_response(request.uids, &first_meta)))
                    }
                }),
            )
            .route(
                READ_MESSAGE_PATH,
                post(move |Json(request): Json<ReadMessageRequest>| {
                    let calls = Arc::clone(&calls_msg);
                    async move {
                        calls
                            .lock()
                            .expect("test call recorder mutex is never poisoned")
                            .read_message_uids
                            .push(request.uid);
                        match request.uid.get() {
                            1 => Ok(MESSAGE.to_vec()),
                            2 => Ok(SECOND_MESSAGE.to_vec()),
                            _ => Err(StatusCode::NOT_FOUND),
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        tokio::spawn(async move { axum::serve(listener, router).await });
        Ok((
            Compute::new(url, SecretString::from("0".repeat(64)))?,
            calls,
        ))
    }

    #[tokio::test]
    async fn lightweight_select_noop_and_fetch_make_zero_metadata_calls() -> anyhow::Result<()> {
        let (compute, calls) = tracked_compute(None).await?;
        let output = converse(
            compute,
            "a LOGIN mail@example.test secret\r\n\
             b SELECT INBOX\r\n\
             c NOOP\r\n\
             d FETCH 1:2 (UID FLAGS RFC822.SIZE INTERNALDATE)\r\n\
             e IDLE\r\n\
             DONE\r\n\
             f LOGOUT\r\n",
        )
        .await?;
        assert!(
            output.contains("b OK [READ-WRITE] SELECT completed\r\n"),
            "{output}"
        );
        assert!(output.contains("c OK Completed\r\n"), "{output}");
        assert!(output.contains("d OK FETCH completed\r\n"), "{output}");
        assert!(output.contains("e OK IDLE completed\r\n"), "{output}");
        let recorded = calls
            .lock()
            .expect("test call recorder mutex is never poisoned");
        assert!(recorded.read_mailbox_count >= 2);
        assert_eq!(recorded.metadata_batches, Vec::<Vec<_>>::new());
        assert_eq!(recorded.read_message_uids, Vec::new());
        Ok(())
    }

    #[tokio::test]
    async fn envelope_and_bodystructure_fetch_batches_metadata_and_falls_back_for_legacy_rows()
    -> anyhow::Result<()> {
        let (compute, calls) = tracked_compute(None).await?;
        let output = converse(
            compute,
            "a LOGIN mail@example.test secret\r\n\
             b SELECT INBOX\r\n\
             c FETCH 1:2 (ENVELOPE BODYSTRUCTURE)\r\n\
             d FETCH 1 (ENVELOPE BODY.PEEK[])\r\n\
             e LOGOUT\r\n",
        )
        .await?;
        let expected_first = haku_protocol::imap::message_metadata(MESSAGE);
        let expected_second = haku_protocol::imap::message_metadata(SECOND_MESSAGE);
        let expected_line_1 = format!(
            "* 1 FETCH ({} {})\r\n",
            String::from_utf8_lossy(&expected_first.envelope),
            String::from_utf8_lossy(&expected_first.body_structure),
        );
        let expected_line_2 = format!(
            "* 2 FETCH ({} {})\r\n",
            String::from_utf8_lossy(&expected_second.envelope),
            String::from_utf8_lossy(&expected_second.body_structure),
        );
        assert!(output.contains(&expected_line_1), "{output}");
        assert!(output.contains(&expected_line_2), "{output}");
        assert!(output.contains("c OK FETCH completed\r\n"), "{output}");
        assert!(
            output.contains(
                "BODY[] {25}\r\nSubject: Hello\r\n\r\nHello\r\n)\r\nd OK FETCH completed\r\n"
            ),
            "{output}"
        );

        let recorded = calls
            .lock()
            .expect("test call recorder mutex is never poisoned");
        // Only the metadata-only FETCH calls READ_MESSAGE_METADATA_PATH, in a single batch;
        // FETCH 1 (ENVELOPE BODY.PEEK[]) already loads raw content so it skips metadata.
        assert_eq!(
            recorded.metadata_batches,
            vec![vec![test_uid(1), test_uid(2)]]
        );
        // UID 2 fell back to read_message during FETCH c; UID 1 was read only for FETCH d.
        assert_eq!(recorded.read_message_uids, vec![test_uid(2), test_uid(1)]);
        Ok(())
    }

    #[tokio::test]
    async fn metadata_endpoint_not_found_falls_back_to_raw_messages_for_rolling_upgrades()
    -> anyhow::Result<()> {
        let (compute, calls) = tracked_compute(Some(StatusCode::NOT_FOUND)).await?;
        let output = converse(
            compute,
            "a LOGIN mail@example.test secret\r\n\
             b SELECT INBOX\r\n\
             c FETCH 1:2 (ENVELOPE BODYSTRUCTURE)\r\n\
             d LOGOUT\r\n",
        )
        .await?;
        let expected_first = haku_protocol::imap::message_metadata(MESSAGE);
        let expected_second = haku_protocol::imap::message_metadata(SECOND_MESSAGE);
        let expected_line_1 = format!(
            "* 1 FETCH ({} {})\r\n",
            String::from_utf8_lossy(&expected_first.envelope),
            String::from_utf8_lossy(&expected_first.body_structure),
        );
        let expected_line_2 = format!(
            "* 2 FETCH ({} {})\r\n",
            String::from_utf8_lossy(&expected_second.envelope),
            String::from_utf8_lossy(&expected_second.body_structure),
        );
        assert!(output.contains(&expected_line_1), "{output}");
        assert!(output.contains(&expected_line_2), "{output}");
        assert!(output.contains("c OK FETCH completed\r\n"), "{output}");

        let recorded = calls
            .lock()
            .expect("test call recorder mutex is never poisoned");
        assert_eq!(
            recorded.metadata_batches,
            vec![vec![test_uid(1), test_uid(2)]]
        );
        assert_eq!(recorded.read_message_uids, vec![test_uid(1), test_uid(2)]);
        Ok(())
    }

    #[tokio::test]
    async fn metadata_endpoint_failure_returns_unavailable() -> anyhow::Result<()> {
        let (compute, calls) = tracked_compute(Some(StatusCode::INTERNAL_SERVER_ERROR)).await?;
        let output = converse(
            compute,
            "a LOGIN mail@example.test secret\r\n\
             b SELECT INBOX\r\n\
             c FETCH 1:2 (ENVELOPE)\r\n\
             d LOGOUT\r\n",
        )
        .await?;
        assert!(output.contains("c NO [UNAVAILABLE]"), "{output}");
        let recorded = calls
            .lock()
            .expect("test call recorder mutex is never poisoned");
        assert_eq!(
            recorded.metadata_batches,
            vec![vec![test_uid(1), test_uid(2)]]
        );
        assert_eq!(recorded.read_message_uids, Vec::new());
        Ok(())
    }

    #[tokio::test]
    async fn large_metadata_fetch_chunks_requests_into_bounded_batches() -> anyhow::Result<()> {
        let total = u32::try_from(super::MAX_METADATA_BATCH_UIDS + 5)?;
        let meta = haku_protocol::imap::message_metadata(MESSAGE);
        let batches: Arc<Mutex<Vec<usize>>> = Arc::new(Mutex::new(Vec::new()));
        let batches_meta = Arc::clone(&batches);
        let router = Router::new()
            .route(
                AUTHENTICATE_MAIL_ACCOUNT_PATH,
                post(
                    |Json(_request): Json<AuthenticateMailAccountRequest>| async {
                        Json(AuthenticateMailAccountResponse {
                            mail_account: Some(access()),
                        })
                    },
                ),
            )
            .route(
                READ_MAILBOX_PATH,
                post(move |Json(_request): Json<ReadMailboxRequest>| async move {
                    let messages = (1..=total)
                        .map(|uid| MailboxMessage {
                            uid: test_uid(uid),
                            size: MESSAGE.len() as u64,
                            received_at: 1_764_928_800,
                            deleted: false,
                            keywords: Vec::new(),
                        })
                        .collect();
                    Json(ReadMailboxResponse {
                        mailbox: Some(MailboxContents {
                            id: INBOX_ID,
                            uid_validity: UidValidity::new(1)
                                .expect("fixture UID field is non-zero"),
                            uid_next: test_uid(total + 1),
                            change_counter: 1,
                            messages,
                        }),
                    })
                }),
            )
            .route(
                READ_MESSAGE_METADATA_PATH,
                post(move |Json(request): Json<ReadMessageMetadataRequest>| {
                    let batches = Arc::clone(&batches_meta);
                    let meta = meta.clone();
                    async move {
                        batches
                            .lock()
                            .expect("test batch recorder mutex is never poisoned")
                            .push(request.uids.len());
                        let messages = request
                            .uids
                            .into_iter()
                            .map(|uid| MessageImapMetadata {
                                uid,
                                metadata: CachedImapMetadata {
                                    envelope: Some(meta.envelope.clone()),
                                    body_structure: Some(meta.body_structure.clone()),
                                },
                            })
                            .collect();
                        Json(ReadMessageMetadataResponse { messages })
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?).parse()?;
        tokio::spawn(async move { axum::serve(listener, router).await });
        let compute = Compute::new(url, SecretString::from("0".repeat(64)))?;

        let output = converse(
            compute,
            "a LOGIN mail@example.test secret\r\n\
             b SELECT INBOX\r\n\
             c FETCH 1:* (ENVELOPE)\r\n\
             d LOGOUT\r\n",
        )
        .await?;
        assert!(output.contains("c OK FETCH completed\r\n"), "{output}");
        assert_eq!(
            *batches
                .lock()
                .expect("test batch recorder mutex is never poisoned"),
            vec![super::MAX_METADATA_BATCH_UIDS, 5]
        );
        Ok(())
    }
}
