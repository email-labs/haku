//! JMAP Email methods.

mod write;

use std::collections::HashSet;

use haku_id::MessageId;
use haku_protocol::jmap::{
    email::{EmailGetArguments, EmailRecord},
    query::{
        Comparator, EmailCondition, Filter, Operator, QueryArguments, parse_filter, parse_utc_date,
    },
    request::{Arguments, MethodError, MethodErrorKind, decode_arguments},
    set::resolve_creation_id,
    state::State,
};
use haku_storage::{DataType, EmailFilter, EmailQuery, EmailSort, EmailSortProperty};
use serde_json::{Map, Value};

use super::{
    Reader, check_collation, content_filter, get_response, parse_ids, server_fail,
    server_fail_caused_by, unsupported_sort,
};

impl Reader<'_> {
    pub(super) async fn email_call(
        &self,
        name: &str,
        arguments: Arguments,
        created_ids: &mut Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        match name {
            "Email/get" => {
                self.email_get(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "Email/changes" => {
                self.changes(&decode_arguments(arguments)?, DataType::Email, None)
                    .await
            }
            "Email/query" => {
                self.email_query(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "Email/queryChanges" => {
                self.query_changes(decode_arguments(arguments)?, created_ids, DataType::Email)
                    .await
            }
            "Email/set" => {
                self.email_set(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "Email/import" => {
                self.email_import(decode_arguments(arguments)?, created_ids)
                    .await
            }
            _ => Err(MethodError::new(MethodErrorKind::UnknownMethod)),
        }
    }

    async fn email_get(
        &self,
        arguments: EmailGetArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_get_size(arguments.ids.as_ref())?;
        let projection = arguments.projection()?;
        let raw_ids = match arguments.ids.as_ref() {
            Some(ids) => ids.clone(),
            None => self.all_email_ids(false).await?,
        };
        self.check_get_size(Some(&raw_ids))?;
        let resolved_ids: Vec<String> = raw_ids
            .iter()
            .map(|id| resolve_creation_id(id, created_ids))
            .collect();
        let (message_ids, mut not_found) = parse_ids::<MessageId>(&resolved_ids);
        let snapshot = self
            .databases
            .emails(self.instance_id, self.mail_account_id, &message_ids)
            .await
            .map_err(|cause| server_fail_caused_by("cannot read messages", cause))?;
        let found: Vec<String> = snapshot
            .emails
            .iter()
            .map(|row| row.id.to_string())
            .collect();
        not_found.extend(
            message_ids
                .iter()
                .map(ToString::to_string)
                .filter(|id| !found.contains(id)),
        );
        let mut list = Vec::with_capacity(snapshot.emails.len());
        for (row, id) in snapshot.emails.iter().zip(&found) {
            let message = if projection.needs_message() {
                let bytes = self
                    .message_storage
                    .get(self.instance_id, &row.message_object)
                    .await
                    .map_err(|cause| {
                        server_fail_caused_by("cannot read a message object", cause)
                    })?;
                Some(bytes)
            } else {
                None
            };
            let thread_id = row.thread_id.to_string();
            let record = EmailRecord {
                id,
                blob_id: row.message_object.as_str(),
                thread_id: &thread_id,
                mailbox_ids: &row.mailbox_ids,
                keywords: &row.keywords,
                size: row.size,
                received_at: row.received_at,
            };
            list.push(Value::Object(projection.email(&record, message.as_deref())));
        }
        Ok(get_response(
            &arguments.account_id,
            State::new(snapshot.change_counter),
            list,
            not_found,
        ))
    }

    pub(super) async fn all_email_ids(&self, threads: bool) -> Result<Vec<String>, MethodError> {
        let result = self
            .databases
            .query_emails(
                self.instance_id,
                self.mail_account_id,
                &EmailQuery {
                    filter: None,
                    sort: Vec::new(),
                    collapse_threads: threads,
                },
            )
            .await
            .map_err(|cause| server_fail_caused_by("cannot list messages", cause))?;
        Ok(result
            .emails
            .into_iter()
            .map(|(email, thread)| {
                if threads {
                    thread.to_string()
                } else {
                    email.to_string()
                }
            })
            .collect())
    }

    async fn email_query(
        &self,
        arguments: QueryArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        let (state, ids, can_calculate_changes) =
            self.email_query_result(&arguments, created_ids).await?;
        let mut response = arguments.window(ids)?.into_arguments(
            &arguments.account_id,
            state,
            arguments.calculate_total,
        );
        response.insert("canCalculateChanges".into(), can_calculate_changes.into());
        Ok(response)
    }

    pub(super) async fn email_query_result(
        &self,
        arguments: &QueryArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<(State, Vec<String>, bool), MethodError> {
        self.check_account(&arguments.account_id)?;
        let parsed_filter = arguments
            .filter
            .clone()
            .map(parse_filter::<EmailCondition>)
            .transpose()?;
        if let Some(filter) = &parsed_filter {
            content_filter::validate(filter)?;
        }
        let needs_content = parsed_filter
            .as_ref()
            .is_some_and(content_filter::needs_content);
        let filter = if needs_content {
            None
        } else {
            parsed_filter
                .as_ref()
                .map(|filter| email_filter(filter, created_ids))
                .transpose()?
        };
        let sort = arguments
            .sort
            .as_deref()
            .unwrap_or_default()
            .iter()
            .map(email_sort)
            .collect::<Result<_, _>>()?;
        let result = self
            .databases
            .query_emails(
                self.instance_id,
                self.mail_account_id,
                &EmailQuery {
                    filter,
                    sort,
                    collapse_threads: arguments.collapse_threads && !needs_content,
                },
            )
            .await
            .map_err(|cause| server_fail_caused_by("cannot query messages", cause))?;
        let ids = if needs_content {
            let message_ids: Vec<_> = result.emails.iter().map(|(id, _)| *id).collect();
            let snapshot = self
                .databases
                .emails(self.instance_id, self.mail_account_id, &message_ids)
                .await
                .map_err(|cause| server_fail_caused_by("cannot read messages", cause))?;
            if snapshot.change_counter != result.change_counter {
                return Err(server_fail("messages changed while evaluating the query"));
            }
            let needs_message = parsed_filter
                .as_ref()
                .is_some_and(content_filter::needs_message);
            let mut ids = Vec::new();
            let mut threads = HashSet::new();
            for row in &snapshot.emails {
                let bytes = if needs_message {
                    self.message_storage
                        .get(self.instance_id, &row.message_object)
                        .await
                        .map_err(|cause| {
                            server_fail_caused_by("cannot read a message object", cause)
                        })?
                } else {
                    Vec::new()
                };
                if parsed_filter.as_ref().is_some_and(|filter| {
                    content_filter::matches(filter, row, &snapshot.emails, &bytes, created_ids)
                }) && (!arguments.collapse_threads || threads.insert(row.thread_id))
                {
                    ids.push(row.id.to_string());
                }
            }
            ids
        } else {
            result.emails.iter().map(|(id, _)| id.to_string()).collect()
        };
        Ok((
            State::new(result.change_counter),
            ids,
            !arguments.collapse_threads
                && !parsed_filter
                    .as_ref()
                    .is_some_and(content_filter::has_thread_keyword),
        ))
    }
}

fn email_sort(comparator: &Comparator) -> Result<EmailSort, MethodError> {
    check_collation(comparator)?;
    let property = match comparator.property.as_str() {
        "receivedAt" => EmailSortProperty::ReceivedAt,
        "size" => EmailSortProperty::Size,
        "subject" => EmailSortProperty::Subject,
        _ => return Err(unsupported_sort(&comparator.property)),
    };
    Ok(EmailSort {
        property,
        is_ascending: comparator.is_ascending,
    })
}

fn email_filter(
    filter: &Filter<EmailCondition>,
    created_ids: &Map<String, Value>,
) -> Result<EmailFilter, MethodError> {
    match filter {
        Filter::Operator(operator) => {
            let filters = operator
                .conditions
                .iter()
                .map(|child| email_filter(child, created_ids))
                .collect::<Result<_, _>>()?;
            Ok(match operator.operator {
                Operator::And => EmailFilter::And(filters),
                Operator::Or => EmailFilter::Or(filters),
                Operator::Not => EmailFilter::Not(filters),
            })
        }
        Filter::Condition(condition) => email_condition(condition, created_ids),
    }
}

/// A condition with several properties matches when all of them do (RFC 8621 section 4.4.1).
fn email_condition(
    condition: &EmailCondition,
    created_ids: &Map<String, Value>,
) -> Result<EmailFilter, MethodError> {
    let mut all = Vec::new();
    if let Some(mailbox_id) = &condition.in_mailbox {
        all.push(EmailFilter::InMailbox(resolve_creation_id(
            mailbox_id,
            created_ids,
        )));
    }
    if let Some(mailbox_ids) = &condition.in_mailbox_other_than {
        let resolved = mailbox_ids
            .iter()
            .map(|id| resolve_creation_id(id, created_ids))
            .collect();
        all.push(EmailFilter::InMailboxOtherThan(resolved));
    }
    if let Some(before) = &condition.before {
        all.push(EmailFilter::Before(parse_utc_date(before)?));
    }
    if let Some(after) = &condition.after {
        all.push(EmailFilter::After(parse_utc_date(after)?));
    }
    if let Some(size) = condition.min_size {
        all.push(EmailFilter::MinSize(size));
    }
    if let Some(size) = condition.max_size {
        all.push(EmailFilter::MaxSize(size));
    }
    if let Some(keyword) = &condition.has_keyword {
        all.push(EmailFilter::HasKeyword(keyword.clone()));
    }
    if let Some(keyword) = &condition.not_keyword {
        all.push(EmailFilter::NotKeyword(keyword.clone()));
    }
    if let Some(subject) = &condition.subject {
        all.push(EmailFilter::Subject(subject.clone()));
    }
    Ok(EmailFilter::And(all))
}
