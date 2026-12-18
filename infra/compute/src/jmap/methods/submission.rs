//! JMAP Identity and `EmailSubmission` methods.

use std::collections::{HashMap, HashSet};

use haku_core::{
    delivery::RecipientDelivery,
    email_address::EmailAddress,
    message::MessageId,
    submission::{MAX_SUBMISSION_RECIPIENTS, SubmissionId, SubmissionRejection},
};
use haku_protocol::jmap::{
    changes::{ChangesArguments, page},
    query::{GetArguments, utc_date},
    request::{Arguments, Invocation, MethodError, MethodErrorKind, decode_arguments},
    set::{SetArguments, SetError, SetResponse, resolve_creation_id},
    state::State,
    submission::{EnvelopeError, SubmissionCreate, SubmissionSetArguments, envelope_recipients},
};
use haku_storage::{JmapSubmissionCommit, JmapSubmissionRow, SubmissionSource};
use serde_json::{Map, Value, json};

use crate::{
    Compute,
    submission::{BatchError, CreateRefusal, JmapBatch, ReadCreateError, RequestedSubmission},
};

use super::{Reader, get_response, properties, select, server_fail_caused_by};

/// Properties of Haku's one immutable Identity (RFC 8621 section 6).
const IDENTITY_PROPERTIES: [&str; 8] = [
    "id",
    "name",
    "email",
    "replyTo",
    "bcc",
    "textSignature",
    "htmlSignature",
    "mayDelete",
];

impl Reader<'_> {
    pub(super) async fn identity_call(
        &self,
        name: &str,
        arguments: Arguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        match name {
            "Identity/get" => {
                self.identity_get(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "Identity/changes" => self.identity_changes(&decode_arguments(arguments)?),
            "Identity/set" => self.identity_set(decode_arguments(arguments)?, created_ids),
            _ => Err(MethodError::new(MethodErrorKind::UnknownMethod)),
        }
    }

    async fn identity_get(
        &self,
        arguments: GetArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_get_size(arguments.ids.as_ref())?;
        let properties = properties(arguments.properties, &IDENTITY_PROPERTIES)?;
        let address = self
            .databases
            .submission_mail_account(self.instance_id, self.mail_account_id)
            .await
            .map_err(|cause| server_fail_caused_by("cannot read Identity", cause))?;
        let id = self.mail_account_id.as_str();
        let identity = address.map(|address| {
            select(
                &json!({
                    "id": id, "name": "", "email": address, "replyTo": null, "bcc": null,
                    "textSignature": "", "htmlSignature": "", "mayDelete": false,
                }),
                &properties,
            )
        });
        let (list, not_found) = match arguments.ids {
            None => (identity.into_iter().collect(), Vec::new()),
            Some(ids) => {
                let (found, missing): (Vec<_>, Vec<_>) = ids.into_iter().partition(|raw| {
                    identity.is_some() && resolve_creation_id(raw, created_ids) == id
                });
                let list = if found.is_empty() {
                    Vec::new()
                } else {
                    identity.into_iter().collect()
                };
                (list, missing)
            }
        };
        Ok(get_response(
            &arguments.account_id,
            State::new(0),
            list,
            not_found,
        ))
    }

    fn identity_changes(&self, arguments: &ChangesArguments) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        Ok(page(
            arguments.since()?,
            State::new(0),
            &[],
            arguments.max_changes,
        )?
        .into_arguments(&arguments.account_id, None))
    }

    fn identity_set(
        &self,
        arguments: SetArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_set_size(super::write::count_set_items(
            arguments.create.as_ref(),
            arguments.update.as_ref(),
            arguments.destroy.as_ref(),
        ))?;
        let state = State::new(0);
        if arguments
            .if_in_state
            .is_some_and(|expected| expected != state.to_string())
        {
            return Err(MethodError::new(MethodErrorKind::StateMismatch));
        }
        let refuse = |raw: String| {
            let id = resolve_creation_id(&raw, created_ids);
            let error = if id == self.mail_account_id.as_str() {
                "forbidden"
            } else {
                "notFound"
            };
            (id, json!({"type": error}))
        };
        Ok(SetResponse {
            account_id: arguments.account_id,
            old_state: state,
            new_state: state,
            created: Map::new(),
            updated: Map::new(),
            destroyed: Vec::new(),
            not_created: arguments
                .create
                .unwrap_or_default()
                .into_iter()
                .map(|(id, _)| (id, json!({"type": "forbidden"})))
                .collect(),
            not_updated: arguments
                .update
                .unwrap_or_default()
                .into_iter()
                .map(|(id, _)| refuse(id))
                .collect(),
            not_destroyed: arguments
                .destroy
                .unwrap_or_default()
                .into_iter()
                .map(refuse)
                .collect(),
        }
        .into_arguments())
    }
}

/// Properties of an `EmailSubmission` (RFC 8621 section 7).
const SUBMISSION_PROPERTIES: [&str; 10] = [
    "id",
    "identityId",
    "emailId",
    "threadId",
    "envelope",
    "sendAt",
    "undoStatus",
    "deliveryStatus",
    "dsnBlobIds",
    "mdnBlobIds",
];

/// The creates of one call, with every refusal already in its response form.
struct AcceptedCreates {
    commit: JmapSubmissionCommit,
    accepted: Vec<(String, AcceptedCreate)>,
    not_created: Map<String, Value>,
}

struct AcceptedCreate {
    row: JmapSubmissionRow,
    /// Whether Haku derived the envelope because the client set none.
    derived_envelope: bool,
}

impl Reader<'_> {
    pub(super) async fn submission_get(
        &self,
        arguments: GetArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_get_size(arguments.ids.as_ref())?;
        let properties = properties(arguments.properties, &SUBMISSION_PROPERTIES)?;
        let resolved = arguments.ids.as_ref().map(|ids| {
            ids.iter()
                .map(|id| resolve_creation_id(id, created_ids))
                .collect::<Vec<_>>()
        });
        let ids = resolved
            .as_ref()
            .map(|ids| super::parse_ids(ids, SubmissionId::from).0);
        let limit = self.limits.max_objects_in_get.saturating_add(1);
        let (state, rows) = self
            .databases
            .jmap_submissions(
                self.instance_id,
                self.mail_account_id,
                ids.as_deref(),
                limit,
            )
            .await
            .map_err(|_cause| unavailable("read_submissions"))?;
        if rows.len() >= limit {
            return Err(MethodError::new(MethodErrorKind::RequestTooLarge));
        }
        let found: HashSet<_> = rows.iter().map(|row| row.id.to_string()).collect();
        let not_found = resolved
            .into_iter()
            .flatten()
            .filter(|id| !found.contains(id))
            .collect();
        let list = rows
            .iter()
            .map(|row| {
                select(
                    &submission_object(self.mail_account_id.as_str(), row),
                    &properties,
                )
            })
            .collect();
        Ok(get_response(
            &arguments.account_id,
            State::new(state),
            list,
            not_found,
        ))
    }

    pub(super) async fn submission_set_call(
        &self,
        call_id: &str,
        arguments: Arguments,
        created_ids: &mut Map<String, Value>,
    ) -> Result<Vec<Invocation>, MethodError> {
        let arguments: SubmissionSetArguments = decode_arguments(arguments)?;
        let (response, follow_up) = self.submission_set(arguments, created_ids).await?;
        let mut responses = vec![Invocation {
            name: "EmailSubmission/set".into(),
            arguments: response.into_arguments(),
            call_id: call_id.into(),
        }];
        if let Some(follow_up) = follow_up {
            let response = match self.email_set(follow_up, created_ids).await {
                Ok(arguments) => Invocation {
                    name: "Email/set".into(),
                    arguments,
                    call_id: call_id.into(),
                },
                Err(error) => error.into_invocation(call_id.into()),
            };
            responses.push(response);
        }
        Ok(responses)
    }

    async fn submission_set(
        &self,
        mut arguments: SubmissionSetArguments,
        created_ids: &mut Map<String, Value>,
    ) -> Result<(SetResponse, Option<SetArguments>), MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_set_size(super::write::count_set_items(
            arguments.create.as_ref(),
            arguments.update.as_ref(),
            arguments.destroy.as_ref(),
        ))?;
        let if_in_state = arguments
            .if_in_state
            .as_deref()
            .map(str::parse::<State>)
            .transpose()
            .map_err(|_invalid| MethodError::new(MethodErrorKind::StateMismatch))?
            .map(State::change_counter);
        let raw_creates = arguments.create.take().unwrap_or_default();
        // Read before accepting anything, so that a failure here can still report no changes.
        let mut existing = self.existing_submissions(&arguments, created_ids).await?;
        let AcceptedCreates {
            commit,
            accepted,
            not_created,
        } = self
            .accept_creates(raw_creates, created_ids, if_in_state)
            .await?;
        self.publish_change(commit.old_state, commit.new_state)
            .await;
        let mut response = SetResponse {
            account_id: arguments.account_id.clone(),
            old_state: State::new(commit.old_state),
            new_state: State::new(commit.new_state),
            created: Map::new(),
            updated: Map::new(),
            destroyed: Vec::new(),
            not_created,
            not_updated: Map::new(),
            not_destroyed: Map::new(),
        };
        let accepted_sources = self.apply_create_results(&mut response, accepted, created_ids);
        let follow_up = follow_up(&mut arguments, &accepted_sources);
        existing.extend(
            response
                .created
                .values()
                .filter_map(|created| created["id"].as_str().map(str::to_owned)),
        );
        let refuse = |key: String, patch: Option<&Value>| {
            let id = resolve_creation_id(&key, created_ids);
            // Haku hands a Submission off at once, so it can never be unsent.
            let error = if !existing.contains(&id) {
                "notFound"
            } else if patch.and_then(|patch| patch.get("undoStatus")) == Some(&json!("canceled")) {
                "cannotUnsend"
            } else {
                "forbidden"
            };
            (id, json!({"type": error}))
        };
        response.not_updated = arguments
            .update
            .unwrap_or_default()
            .into_iter()
            .map(|(key, patch)| refuse(key, Some(&patch)))
            .collect();
        response.not_destroyed = arguments
            .destroy
            .unwrap_or_default()
            .into_iter()
            .map(|key| refuse(key, None))
            .collect();
        Ok((response, follow_up))
    }

    /// The Submissions named by `update` or `destroy` that this Mail Account has.
    async fn existing_submissions(
        &self,
        arguments: &SubmissionSetArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<HashSet<String>, MethodError> {
        let ids: Vec<_> = arguments
            .update
            .iter()
            .flat_map(Map::keys)
            .chain(arguments.destroy.iter().flatten())
            .map(|id| resolve_creation_id(id, created_ids))
            .collect();
        if ids.is_empty() {
            return Ok(HashSet::new());
        }
        let ids = super::parse_ids(&ids, SubmissionId::from).0;
        let (_, rows) = self
            .databases
            .jmap_submissions(
                self.instance_id,
                self.mail_account_id,
                Some(&ids),
                ids.len(),
            )
            .await
            .map_err(|_cause| unavailable("read_submissions"))?;
        Ok(rows.iter().map(|row| row.id.to_string()).collect())
    }

    async fn accept_creates(
        &self,
        raw_creates: Map<String, Value>,
        created_ids: &Map<String, Value>,
        if_in_state: Option<u64>,
    ) -> Result<AcceptedCreates, MethodError> {
        let batch = JmapBatch {
            instance_id: self.instance_id,
            mail_account_id: self.mail_account_id,
            // A JSON object has no defined order (RFC 8259 §4).
            creates: raw_creates.into_iter().collect(),
            if_in_state,
        };
        if batch.creates.is_empty() {
            return Ok(AcceptedCreates {
                commit: batch
                    .unchanged(self.databases)
                    .await
                    .map_err(batch_method_error)?,
                accepted: Vec::new(),
                not_created: Map::new(),
            });
        }
        let compute = self
            .compute
            .ok_or_else(|| unavailable("start_submission"))?;
        let outcome = compute
            .submit_jmap(&batch, |create, sender| {
                self.read_create(compute, created_ids, create, sender)
            })
            .await
            .map_err(batch_method_error)?;
        Ok(AcceptedCreates {
            commit: outcome.commit,
            accepted: outcome
                .accepted
                .into_iter()
                .map(|(creation_id, row)| {
                    let derived_envelope = batch
                        .creates
                        .get(&creation_id)
                        .is_none_or(|create| create["envelope"].is_null());
                    let create = AcceptedCreate {
                        row,
                        derived_envelope,
                    };
                    (creation_id, create)
                })
                .collect(),
            not_created: outcome
                .refused
                .into_iter()
                .map(|(creation_id, refusal)| {
                    (creation_id, set_error(refusal, compute.max_message_size))
                })
                .collect(),
        })
    }

    async fn read_create(
        &self,
        compute: &Compute,
        created_ids: &Map<String, Value>,
        create: Value,
        sender: EmailAddress,
    ) -> Result<RequestedSubmission, ReadCreateError> {
        let request: SubmissionCreate = serde_json::from_value(create)
            .map_err(|_invalid| invalid_properties(&["identityId", "emailId", "envelope"]))?;
        if resolve_creation_id(&request.identity_id, created_ids) != self.mail_account_id.as_str() {
            return Err(invalid_properties(&["identityId"]));
        }
        let (source, bytes) = self
            .submission_source(&request, created_ids, compute.max_message_size)
            .await?;
        let recipients = envelope_recipients(request.envelope.as_ref(), &bytes, &sender)
            .map_err(envelope_refusal)?;
        Ok(RequestedSubmission {
            source,
            bytes,
            recipients,
        })
    }

    async fn submission_source(
        &self,
        request: &SubmissionCreate,
        created_ids: &Map<String, Value>,
        max_size: u64,
    ) -> Result<(SubmissionSource, Vec<u8>), ReadCreateError> {
        let id = resolve_creation_id(&request.email_id, created_ids);
        let id = id
            .parse::<uuid::Uuid>()
            .ok()
            .filter(|uuid| uuid.to_string() == id)
            .map(MessageId::from)
            .ok_or_else(|| invalid_properties(&["emailId"]))?;
        let row = self
            .databases
            .emails(self.instance_id, self.mail_account_id, &[id])
            .await
            .map_err(|_cause| ReadCreateError::Unavailable("read_submission_email"))?
            .emails
            .into_iter()
            .next()
            .ok_or_else(|| invalid_properties(&["emailId"]))?;
        if row.size > max_size {
            return Err(ReadCreateError::Refused(CreateRefusal::Rejected(
                SubmissionRejection::TooLarge,
            )));
        }
        let bytes = self
            .message_storage
            .get(self.instance_id, &row.message_object)
            .await
            .map_err(|_cause| ReadCreateError::Unavailable("read_submission_source"))?;
        Ok((
            SubmissionSource {
                email_id: id,
                thread_id: row.thread_id,
            },
            bytes,
        ))
    }

    /// Reports every accepted create and returns their source Emails by creation ID.
    fn apply_create_results(
        &self,
        response: &mut SetResponse,
        accepted: Vec<(String, AcceptedCreate)>,
        created_ids: &mut Map<String, Value>,
    ) -> HashMap<String, MessageId> {
        let mut sources = HashMap::new();
        for (creation_id, create) in accepted {
            created_ids.insert(
                creation_id.clone(),
                Value::String(create.row.id.to_string()),
            );
            sources.insert(creation_id.clone(), create.row.source.email_id);
            response.created.insert(
                creation_id,
                created_object(self.mail_account_id.as_str(), &create),
            );
        }
        sources
    }
}

/// The server-set properties of a new `EmailSubmission` (RFC 8620 section 5.3).
fn created_object(account: &str, create: &AcceptedCreate) -> Value {
    let mut object = submission_object(account, &create.row);
    if let Value::Object(properties) = &mut object {
        // The client already knows what it set itself.
        properties.remove("identityId");
        properties.remove("emailId");
        if !create.derived_envelope {
            properties.remove("envelope");
        }
    }
    object
}

fn follow_up(
    arguments: &mut SubmissionSetArguments,
    sources: &HashMap<String, MessageId>,
) -> Option<SetArguments> {
    let updates = arguments.on_success_update_email.take();
    let destroys = arguments.on_success_destroy_email.take();
    let email_id = |reference: &str| {
        reference
            .strip_prefix('#')
            .and_then(|key| sources.get(key))
            .map(ToString::to_string)
    };
    let mut update = Map::new();
    for (reference, patch) in updates.unwrap_or_default() {
        if let Some(id) = email_id(&reference) {
            match (update.get_mut(&id), patch) {
                (Some(Value::Object(previous)), Value::Object(patch)) => previous.extend(patch),
                (_, patch) => {
                    update.insert(id, patch);
                }
            }
        }
    }
    let destroy: Vec<_> = destroys
        .unwrap_or_default()
        .into_iter()
        .filter_map(|reference| email_id(&reference))
        .collect();
    if update.is_empty() && destroy.is_empty() {
        return None;
    }
    Some(SetArguments {
        account_id: arguments.account_id.clone(),
        if_in_state: None,
        create: None,
        update: Some(update),
        destroy: Some(destroy),
    })
}

fn submission_object(account: &str, row: &JmapSubmissionRow) -> Value {
    let recipients = row
        .recipients
        .iter()
        .map(|(address, _)| json!({"email": address, "parameters": null}))
        .collect::<Vec<_>>();
    let status: Map<String, Value> = row
        .recipients
        .iter()
        .map(|(address, delivery)| {
            let (delivered, smtp_reply) = RecipientDelivery::client_status(delivery.as_ref());
            (
                address.to_string(),
                json!({"smtpReply": smtp_reply, "delivered": delivered, "displayed": "unknown"}),
            )
        })
        .collect();
    json!({
        "id": row.id,
        "identityId": account,
        "emailId": row.source.email_id.to_string(),
        "threadId": row.source.thread_id.to_string(),
        "envelope": {"mailFrom": {"email": row.sender, "parameters": null}, "rcptTo": recipients},
        "sendAt": utc_date(row.accepted_at),
        "undoStatus": "final",
        "deliveryStatus": status,
        "dsnBlobIds": [],
        "mdnBlobIds": [],
    })
}

/// Log reason for a create whose properties or Email could not be used.
const INVALID_PROPERTIES_REASON: &str = "invalid_properties";

fn invalid_request(error: Value, reason: &'static str) -> ReadCreateError {
    ReadCreateError::Refused(CreateRefusal::InvalidRequest { error, reason })
}

fn invalid_properties(properties: &[&str]) -> ReadCreateError {
    invalid_request(
        json!({"type": "invalidProperties", "properties": properties}),
        INVALID_PROPERTIES_REASON,
    )
}

fn envelope_refusal(error: EnvelopeError) -> ReadCreateError {
    match error {
        EnvelopeError::Refused(reason) => ReadCreateError::Refused(CreateRefusal::Rejected(reason)),
        EnvelopeError::InvalidProperties(error) => {
            invalid_request(json!(error), INVALID_PROPERTIES_REASON)
        }
        EnvelopeError::InvalidRecipients(addresses) => invalid_request(
            json!({"type": "invalidRecipients", "invalidRecipients": addresses}),
            SubmissionRejection::InvalidAddress.as_str(),
        ),
    }
}

/// The `SetError` that `notCreated` reports for a refused create.
fn set_error(refusal: CreateRefusal, max_size: u64) -> Value {
    match refusal {
        CreateRefusal::Rejected(reason) => rejection_error(reason, max_size),
        CreateRefusal::InvalidRequest { error, .. } => error,
    }
}

fn rejection_error(reason: SubmissionRejection, max_size: u64) -> Value {
    match reason {
        SubmissionRejection::InvalidAddress | SubmissionRejection::ForbiddenMailFrom => {
            json!({"type":"forbiddenMailFrom"})
        }
        SubmissionRejection::ForbiddenFrom => json!({"type":"forbiddenFrom"}),
        SubmissionRejection::NoRecipients => json!({"type":"noRecipients"}),
        SubmissionRejection::TooManyRecipients => {
            json!({"type":"tooManyRecipients","maxRecipients":MAX_SUBMISSION_RECIPIENTS})
        }
        SubmissionRejection::TooLarge => json!({"type":"tooLarge","maxSize":max_size}),
        SubmissionRejection::BareLineEnding => {
            json!(SetError::invalid_email(
                "the Email contains a bare CR or LF; line endings must be CRLF",
            ))
        }
        SubmissionRejection::WhitespaceBeforeHeaderColon => {
            json!(SetError::invalid_email(
                "the Email contains whitespace before a header field colon",
            ))
        }
        SubmissionRejection::RateLimit => json!({"type":"rateLimit"}),
        SubmissionRejection::OverStorageQuota(scope) => {
            json!(crate::jmap::over_quota(scope))
        }
        // The Submission module fails the whole batch instead of refusing one create.
        SubmissionRejection::Unavailable => json!({"type":"serverFail"}),
        SubmissionRejection::NoActivation
        | SubmissionRejection::NotVerified
        | SubmissionRejection::MissingConnection
        | SubmissionRejection::SettingsMismatch
        | SubmissionRejection::SecretMismatch
        | SubmissionRejection::DkimNoActiveSelector
        | SubmissionRejection::DkimKekMissing
        | SubmissionRejection::DkimKekMismatch
        | SubmissionRejection::DkimUnavailable => json!({
            "type":"forbiddenToSend", "description": reason.as_str(),
        }),
    }
}

fn batch_method_error(error: BatchError) -> MethodError {
    match error {
        BatchError::StateMismatch => MethodError::new(MethodErrorKind::StateMismatch),
        BatchError::MailAccountNotFound => MethodError::new(MethodErrorKind::AccountNotFound),
        BatchError::CommitUnknown => MethodError::new(MethodErrorKind::ServerPartialFail),
        BatchError::Unavailable(stage) => unavailable(stage),
    }
}

fn unavailable(stage: &'static str) -> MethodError {
    tracing::warn!(
        event = "submission.dependency_failed",
        stage,
        "JMAP Submission dependency unavailable"
    );
    MethodError::new(MethodErrorKind::ServerUnavailable)
}
