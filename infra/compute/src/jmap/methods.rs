//! The JMAP methods, run for one signed-in mail account of one instance.

mod content_filter;
mod email;
mod mailbox;
mod query_changes;
mod storage_quota;
mod submission;
mod thread;
mod write;

use std::{fmt::Display, str::FromStr};

use haku_id::{InstanceId, MailAccountId};
use haku_protocol::jmap::{
    CORE_CAPABILITY, Limits, MAIL_CAPABILITY, STORAGE_QUOTA_CAPABILITY, SUBMISSION_CAPABILITY,
    changes::{ChangesArguments, LoggedChange, page},
    query::Comparator,
    request::{
        Arguments, Invocation, MethodError, MethodErrorKind, Request, Response, decode_arguments,
        resolve_references,
    },
    session::COLLATION,
    state::State,
};
use haku_storage::{ChangeLog, DataType, InstanceDatabases, MessageStorage};
use serde_json::{Map, Value};

/// One signed-in mail account and the stores its data lives in.
pub(crate) struct Reader<'a> {
    pub(crate) databases: &'a InstanceDatabases,
    pub(crate) compute: Option<&'a crate::Compute>,
    pub(crate) message_storage: &'a MessageStorage,
    pub(crate) storage_quotas: &'a crate::storage_quotas::StorageQuotaLookup,
    pub(crate) registry: Option<&'a sqlx::PgPool>,
    pub(crate) instance_id: InstanceId,
    pub(crate) mail_account_id: &'a MailAccountId,
    pub(crate) limits: &'a Limits,
}

/// Runs each call in order, resolving its references against earlier responses.
pub(crate) async fn execute(
    mail: &Reader<'_>,
    request: Request,
    session_state: String,
) -> Response {
    let using = Using(&request.using);
    let had_created_ids = request.created_ids.is_some();
    let mut created_ids = request.created_ids.unwrap_or_default();
    let initial_created_len = created_ids.len();
    let mut responses: Vec<Invocation> = Vec::with_capacity(request.method_calls.len());
    for call in request.method_calls {
        let result = match resolve_references(call.arguments, &responses) {
            Ok(arguments)
                if call.name == "EmailSubmission/set" && using.has(SUBMISSION_CAPABILITY) =>
            {
                match Box::pin(mail.submission_set_call(&call.call_id, arguments, &mut created_ids))
                    .await
                {
                    Ok(replies) => {
                        responses.extend(replies);
                        continue;
                    }
                    Err(error) => Err(error),
                }
            }
            Ok(arguments) => {
                mail.call(&call.name, arguments, using, &mut created_ids)
                    .await
            }
            Err(error) => Err(error),
        };
        responses.push(match result {
            Ok(arguments) => Invocation {
                name: call.name,
                arguments,
                call_id: call.call_id,
            },
            Err(error) => error.into_invocation(call.call_id),
        });
    }
    let created_ids =
        (had_created_ids || created_ids.len() > initial_created_len).then_some(created_ids);
    Response {
        method_responses: responses,
        created_ids,
        session_state,
    }
}

/// The capabilities the request listed in `using`.
#[derive(Clone, Copy, Debug)]
struct Using<'a>(&'a [String]);

impl Using<'_> {
    fn has(self, capability: &str) -> bool {
        self.0.iter().any(|used| used == capability)
    }

    fn supports(self, name: &str) -> bool {
        // RFC 8620 section 3.6.2: a method whose capability is not in `using` is unknown.
        let capability = match name {
            "Core/echo" => CORE_CAPABILITY,
            "Quota/get" | "Quota/changes" => STORAGE_QUOTA_CAPABILITY,
            "Identity/get"
            | "Identity/set"
            | "Identity/changes"
            | "EmailSubmission/get"
            | "EmailSubmission/changes" => SUBMISSION_CAPABILITY,
            "Mailbox/get"
            | "Mailbox/changes"
            | "Mailbox/query"
            | "Mailbox/set"
            | "Thread/get"
            | "Thread/changes"
            | "Email/get"
            | "Email/changes"
            | "Email/query"
            | "Email/set"
            | "Email/import"
            | "Email/queryChanges"
            | "Mailbox/queryChanges" => MAIL_CAPABILITY,
            _ => return false,
        };
        self.has(capability)
    }
}

impl Reader<'_> {
    async fn call(
        &self,
        name: &str,
        arguments: Arguments,
        using: Using<'_>,
        created_ids: &mut Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        if !using.supports(name) {
            return Err(MethodError::new(MethodErrorKind::UnknownMethod));
        }
        match name {
            "Core/echo" => Ok(arguments),
            "Quota/get" => {
                self.storage_quota_get(
                    decode_arguments(arguments)?,
                    using.has(MAIL_CAPABILITY),
                    created_ids,
                )
                .await
            }
            "Quota/changes" => {
                self.storage_quota_changes(decode_arguments(arguments)?, using.has(MAIL_CAPABILITY))
                    .await
            }
            "Identity/get" | "Identity/set" | "Identity/changes" => {
                self.identity_call(name, arguments, created_ids).await
            }
            "EmailSubmission/get" => {
                self.submission_get(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "EmailSubmission/changes" => {
                self.changes(
                    &decode_arguments(arguments)?,
                    DataType::EmailSubmission,
                    None,
                )
                .await
            }
            _ if name.starts_with("Mailbox/") => {
                self.mailbox_call(name, arguments, created_ids).await
            }
            _ if name.starts_with("Thread/") => self.thread_call(name, arguments).await,
            _ if name.starts_with("Email/") => self.email_call(name, arguments, created_ids).await,
            _ => Err(MethodError::new(MethodErrorKind::UnknownMethod)),
        }
    }

    /// Only the signed-in mail account's own data is readable.
    fn check_account(&self, account_id: &str) -> Result<(), MethodError> {
        if account_id == self.mail_account_id.to_string() {
            Ok(())
        } else {
            Err(MethodError::new(MethodErrorKind::AccountNotFound))
        }
    }

    fn check_get_size(&self, ids: Option<&Vec<String>>) -> Result<(), MethodError> {
        if ids.is_some_and(|ids| ids.len() > self.limits.max_objects_in_get) {
            return Err(MethodError::described(
                MethodErrorKind::RequestTooLarge,
                "more IDs than maxObjectsInGet",
            ));
        }
        Ok(())
    }

    async fn changes(
        &self,
        arguments: &ChangesArguments,
        data_type: DataType,
        counts: Option<&[&str]>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        let since = arguments.since()?;
        let ChangeLog {
            change_counter,
            entries,
        } = self
            .databases
            .changes(
                self.instance_id,
                self.mail_account_id,
                data_type,
                since.change_counter(),
            )
            .await
            .map_err(|cause| server_fail_caused_by("cannot read the change log", cause))?;
        let log: Vec<LoggedChange> = entries
            .into_iter()
            .map(|entry| LoggedChange {
                change: entry.change,
                entity_id: entry.entity_id,
                created_at: entry.created_at,
                counts_only: entry.counts_only,
                destroyed: entry.destroyed,
            })
            .collect();
        Ok(page(
            since,
            State::new(change_counter),
            &log,
            arguments.max_changes,
        )?
        .into_arguments(&arguments.account_id, counts))
    }
}

/// Logs a server failure that has no underlying error, and returns the method error to send.
fn server_fail(message: &'static str) -> MethodError {
    tracing::error!(event = "jmap.server_fail", message);
    MethodError::new(MethodErrorKind::ServerFail)
}

/// Logs a server failure with the error that caused it, and returns the method error to send.
fn server_fail_caused_by(message: &'static str, cause: impl Display) -> MethodError {
    tracing::error!(event = "jmap.server_fail", %cause, message);
    MethodError::new(MethodErrorKind::ServerFail)
}

/// Checks requested properties against the type's, always including `id`.
fn properties(requested: Option<Vec<String>>, all: &[&str]) -> Result<Vec<String>, MethodError> {
    let Some(mut requested) = requested else {
        return Ok(all.iter().map(|property| (*property).to_owned()).collect());
    };
    if let Some(unknown) = requested
        .iter()
        .find(|property| !all.contains(&property.as_str()))
    {
        return Err(MethodError::invalid_arguments(format!(
            "unknown property {unknown}"
        )));
    }
    if !requested.iter().any(|property| property == "id") {
        requested.insert(0, "id".into());
    }
    Ok(requested)
}

fn select(object: &Value, properties: &[String]) -> Value {
    Value::Object(
        properties
            .iter()
            .map(|property| (property.clone(), object[property.as_str()].clone()))
            .collect(),
    )
}

/// Parses client IDs; IDs that cannot be the server's are reported not found.
fn parse_ids<T: FromStr>(ids: &[String]) -> (Vec<T>, Vec<String>) {
    let mut parsed = Vec::new();
    let mut not_found = Vec::new();
    for id in ids {
        match id.parse() {
            Ok(id) => parsed.push(id),
            Err(_) => not_found.push(id.clone()),
        }
    }
    (parsed, not_found)
}

fn get_response(
    account_id: &str,
    state: impl Display,
    list: Vec<Value>,
    not_found: Vec<String>,
) -> Arguments {
    let mut arguments = Map::new();
    arguments.insert("accountId".into(), account_id.into());
    arguments.insert("state".into(), state.to_string().into());
    arguments.insert("list".into(), list.into());
    arguments.insert("notFound".into(), not_found.into());
    arguments
}

fn check_collation(comparator: &Comparator) -> Result<(), MethodError> {
    match comparator.collation.as_deref() {
        None => Ok(()),
        Some(collation) if collation == COLLATION => Ok(()),
        Some(collation) => Err(MethodError::described(
            MethodErrorKind::UnsupportedSort,
            format!("the collation {collation} is not supported"),
        )),
    }
}

fn unsupported_sort(property: &str) -> MethodError {
    MethodError::described(
        MethodErrorKind::UnsupportedSort,
        format!("sorting on {property} is not supported"),
    )
}

#[cfg(test)]
mod tests;
