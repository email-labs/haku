//! JMAP Mailbox methods.

mod set;

use std::collections::{HashMap, HashSet};

use haku_id::MailboxId;
use haku_protocol::jmap::{
    query::{
        Comparator, Filter, GetArguments, MailboxCondition, Operator, QueryArguments, parse_filter,
    },
    request::{Arguments, MethodError, MethodErrorKind, decode_arguments},
    set::resolve_creation_id,
    state::State,
};
use haku_storage::{DataType, MailboxRow};
use serde_json::{Map, Value, json};

use super::{
    Reader, check_collation, get_response, properties, select, server_fail_caused_by,
    unsupported_sort,
};

/// The Mailbox properties (RFC 8621 section 2).
const MAILBOX_PROPERTIES: [&str; 11] = [
    "id",
    "name",
    "parentId",
    "role",
    "sortOrder",
    "totalEmails",
    "unreadEmails",
    "totalThreads",
    "unreadThreads",
    "myRights",
    "isSubscribed",
];

/// The Mailbox properties a delivery changes, reported by `Mailbox/changes`.
const MAILBOX_COUNTS: [&str; 4] = [
    "totalEmails",
    "unreadEmails",
    "totalThreads",
    "unreadThreads",
];

impl Reader<'_> {
    pub(super) async fn mailbox_call(
        &self,
        name: &str,
        arguments: Arguments,
        created_ids: &mut Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        match name {
            "Mailbox/get" => {
                self.mailbox_get(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "Mailbox/changes" => {
                let arguments = decode_arguments(arguments)?;
                self.changes(&arguments, DataType::Mailbox, Some(&MAILBOX_COUNTS))
                    .await
            }
            "Mailbox/query" => {
                self.mailbox_query(decode_arguments(arguments)?, created_ids)
                    .await
            }
            "Mailbox/queryChanges" => {
                self.query_changes(decode_arguments(arguments)?, created_ids, DataType::Mailbox)
                    .await
            }
            "Mailbox/set" => {
                self.mailbox_set(decode_arguments(arguments)?, created_ids)
                    .await
            }
            _ => Err(MethodError::new(MethodErrorKind::UnknownMethod)),
        }
    }

    async fn mailbox_get(
        &self,
        arguments: GetArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_get_size(arguments.ids.as_ref())?;
        let properties = properties(arguments.properties, &MAILBOX_PROPERTIES)?;
        let snapshot = self
            .databases
            .mailboxes(self.instance_id, self.mail_account_id)
            .await
            .map_err(|cause| server_fail_caused_by("cannot read mailboxes", cause))?;
        let mut not_found = Vec::new();
        let rows: Vec<&MailboxRow> = match &arguments.ids {
            None => snapshot.mailboxes.iter().collect(),
            Some(ids) => ids
                .iter()
                .filter_map(|raw_id| {
                    let resolved = resolve_creation_id(raw_id, created_ids);
                    let row = snapshot
                        .mailboxes
                        .iter()
                        .find(|row| row.id.to_string() == resolved);
                    if row.is_none() {
                        not_found.push(raw_id.clone());
                    }
                    row
                })
                .collect(),
        };
        let list = rows
            .into_iter()
            .map(|row| select(&mailbox_object(row), &properties))
            .collect();
        Ok(get_response(
            &arguments.account_id,
            State::new(snapshot.change_counter),
            list,
            not_found,
        ))
    }

    async fn mailbox_query(
        &self,
        arguments: QueryArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        let (state, ids, can_calculate_changes) =
            self.mailbox_query_result(&arguments, created_ids).await?;
        let mut response = arguments.window(ids)?.into_arguments(
            &arguments.account_id,
            state,
            arguments.calculate_total,
        );
        response.insert("canCalculateChanges".into(), can_calculate_changes.into());
        Ok(response)
    }

    pub(super) async fn mailbox_query_result(
        &self,
        arguments: &QueryArguments,
        created_ids: &Map<String, Value>,
    ) -> Result<(State, Vec<String>, bool), MethodError> {
        self.check_account(&arguments.account_id)?;
        let filter = arguments
            .filter
            .clone()
            .map(parse_filter::<MailboxCondition>)
            .transpose()?;
        let sort = mailbox_sort(arguments.sort.as_deref().unwrap_or_default())?;
        let snapshot = self
            .databases
            .mailboxes(self.instance_id, self.mail_account_id)
            .await
            .map_err(|cause| server_fail_caused_by("cannot read mailboxes", cause))?;
        let by_id: HashMap<MailboxId, &MailboxRow> =
            snapshot.mailboxes.iter().map(|row| (row.id, row)).collect();
        let mut rows: Vec<&MailboxRow> = snapshot
            .mailboxes
            .iter()
            .filter(|row| {
                filter.as_ref().is_none_or(|filter| {
                    if arguments.filter_as_tree {
                        mailbox_matches_tree(row, filter, &by_id, created_ids)
                    } else {
                        mailbox_matches(row, filter, created_ids)
                    }
                })
            })
            .collect();
        let ids = if arguments.sort_as_tree {
            sort_mailboxes_as_tree(&rows, &sort)
        } else {
            sort_mailbox_slice(&mut rows, &sort);
            rows.into_iter().map(|row| row.id.to_string()).collect()
        };
        Ok((
            State::new(snapshot.change_counter),
            ids,
            !arguments.sort_as_tree && !arguments.filter_as_tree,
        ))
    }
}

fn mailbox_object(row: &MailboxRow) -> Value {
    json!({
        "id": row.id,
        "name": row.name,
        "parentId": row.parent_id,
        "role": row.role,
        "sortOrder": row.sort_order,
        "totalEmails": row.total_emails,
        "unreadEmails": row.unread_emails,
        "totalThreads": row.total_threads,
        "unreadThreads": row.unread_threads,
        "myRights": mailbox_rights(row.role.as_deref()),
        "isSubscribed": row.is_subscribed,
    })
}

/// Returns the `myRights` of a Mailbox with this role (RFC 8621 section 2).
fn mailbox_rights(role: Option<&str>) -> Value {
    let is_inbox = role == Some("inbox");
    json!({
        "mayReadItems": true,
        "mayAddItems": true,
        "mayRemoveItems": true,
        "maySetSeen": true,
        "maySetKeywords": true,
        "mayCreateChild": true,
        "mayRename": !is_inbox,
        "mayDelete": !is_inbox,
        "maySubmit": true,
    })
}

fn mailbox_matches_tree(
    row: &MailboxRow,
    filter: &Filter<MailboxCondition>,
    by_id: &HashMap<MailboxId, &MailboxRow>,
    created_ids: &Map<String, Value>,
) -> bool {
    let mut cursor = Some(row);
    let mut visited = HashSet::new();
    while let Some(current) = cursor {
        if !visited.insert(current.id) {
            return false;
        }
        if !mailbox_matches(current, filter, created_ids) {
            return false;
        }
        cursor = current
            .parent_id
            .and_then(|parent_id| by_id.get(&parent_id).copied());
    }
    true
}

fn mailbox_matches(
    row: &MailboxRow,
    filter: &Filter<MailboxCondition>,
    created_ids: &Map<String, Value>,
) -> bool {
    match filter {
        Filter::Operator(operator) => {
            let mut matches = operator
                .conditions
                .iter()
                .map(|filter| mailbox_matches(row, filter, created_ids));
            match operator.operator {
                Operator::And => matches.all(|matched| matched),
                Operator::Or => matches.any(|matched| matched),
                Operator::Not => !matches.any(|matched| matched),
            }
        }
        Filter::Condition(condition) => {
            let parent_matches = condition.parent_id.as_ref().is_none_or(|expected| {
                let resolved = expected
                    .as_deref()
                    .map(|id| resolve_creation_id(id, created_ids));
                row.parent_id.map(|id| id.to_string()) == resolved
            });
            parent_matches
                && condition.name.as_ref().is_none_or(|name| {
                    row.name
                        .to_ascii_lowercase()
                        .contains(&name.to_ascii_lowercase())
                })
                && condition
                    .role
                    .as_ref()
                    .is_none_or(|role| row.role.as_deref() == role.as_deref())
                && condition
                    .has_any_role
                    .is_none_or(|has_role| row.role.is_some() == has_role)
                && condition
                    .is_subscribed
                    .is_none_or(|subscribed| row.is_subscribed == subscribed)
        }
    }
}

#[derive(Clone, Copy)]
enum MailboxSortField {
    SortOrder,
    Name,
}

#[derive(Clone, Copy)]
struct MailboxSortCriterion {
    field: MailboxSortField,
    is_ascending: bool,
}

fn mailbox_sort(sort: &[Comparator]) -> Result<Vec<MailboxSortCriterion>, MethodError> {
    let mut criteria = Vec::with_capacity(sort.len());
    for comparator in sort {
        check_collation(comparator)?;
        let field = match comparator.property.as_str() {
            "sortOrder" => MailboxSortField::SortOrder,
            "name" => MailboxSortField::Name,
            _ => return Err(unsupported_sort(&comparator.property)),
        };
        criteria.push(MailboxSortCriterion {
            field,
            is_ascending: comparator.is_ascending,
        });
    }
    Ok(criteria)
}

fn sort_mailbox_slice(rows: &mut [&MailboxRow], criteria: &[MailboxSortCriterion]) {
    if criteria.is_empty() {
        return;
    }
    rows.sort_by(|left, right| compare_mailboxes(left, right, criteria));
}

fn compare_mailboxes(
    left: &MailboxRow,
    right: &MailboxRow,
    criteria: &[MailboxSortCriterion],
) -> std::cmp::Ordering {
    for criterion in criteria {
        let ordering = match criterion.field {
            MailboxSortField::SortOrder => left.sort_order.cmp(&right.sort_order),
            MailboxSortField::Name => left
                .name
                .to_ascii_lowercase()
                .cmp(&right.name.to_ascii_lowercase()),
        };
        let ordering = if criterion.is_ascending {
            ordering
        } else {
            ordering.reverse()
        };
        if ordering != std::cmp::Ordering::Equal {
            return ordering;
        }
    }
    left.name.cmp(&right.name)
}

fn sort_mailboxes_as_tree(rows: &[&MailboxRow], criteria: &[MailboxSortCriterion]) -> Vec<String> {
    let included: HashSet<MailboxId> = rows.iter().map(|row| row.id).collect();
    let mut by_parent: HashMap<Option<MailboxId>, Vec<&MailboxRow>> = HashMap::new();
    for row in rows {
        let parent = row.parent_id.filter(|parent| included.contains(parent));
        by_parent.entry(parent).or_default().push(*row);
    }
    for siblings in by_parent.values_mut() {
        sort_mailbox_slice(siblings, criteria);
    }
    let mut ordered = Vec::with_capacity(rows.len());
    let mut stack: Vec<&MailboxRow> = Vec::new();
    if let Some(roots) = by_parent.get(&None) {
        for root in roots.iter().rev() {
            stack.push(*root);
        }
    }
    while let Some(node) = stack.pop() {
        ordered.push(node.id.to_string());
        if let Some(children) = by_parent.get(&Some(node.id)) {
            for child in children.iter().rev() {
                stack.push(*child);
            }
        }
    }
    ordered
}
