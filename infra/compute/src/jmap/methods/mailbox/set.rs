//! The `Mailbox/set` method.

use std::collections::HashMap;

use haku_id::MailboxId;
use haku_protocol::jmap::{
    request::{Arguments, MethodError},
    set::{
        MailboxCreate, MailboxPatch, MailboxSetArguments, SetError, SetResponse, insert_set_error,
        parse_mailbox_create, parse_mailbox_patch, resolve_creation_id,
    },
    state::State,
};
use haku_storage::{
    CreateMailboxInput, CreatedMailbox, MailboxSetFailure, MailboxSetRequest, UpdateMailboxInput,
};
use serde_json::{Map, Value, json};

use super::mailbox_rights;
use crate::jmap::methods::{
    Reader,
    write::{count_set_items, map_write_error},
};

impl Reader<'_> {
    pub(super) async fn mailbox_set(
        &self,
        arguments: MailboxSetArguments,
        created_ids: &mut Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        let total = count_set_items(
            arguments.create.as_ref(),
            arguments.update.as_ref(),
            arguments.destroy.as_ref(),
        );
        self.check_set_size(total)?;
        let if_in_state = self
            .check_if_in_state(arguments.if_in_state.as_deref())
            .await?;

        let mut not_created = Map::new();
        let (create_inputs, create_meta) =
            prepare_mailbox_creates(arguments.create, created_ids, &mut not_created);

        let mut not_updated = Map::new();
        let update_inputs =
            prepare_mailbox_updates(arguments.update, created_ids, &mut not_updated);

        let destroys: Vec<String> = arguments
            .destroy
            .unwrap_or_default()
            .into_iter()
            .map(|id| resolve_creation_id(&id, created_ids))
            .collect();

        let result = self
            .databases
            .set_mailboxes(
                self.instance_id,
                self.mail_account_id,
                &MailboxSetRequest {
                    if_in_state,
                    creates: create_inputs,
                    updates: update_inputs,
                    destroys,
                    on_destroy_remove_emails: arguments.on_destroy_remove_emails,
                },
            )
            .await
            .map_err(|error| map_write_error(&error, "cannot update mailboxes"))?;

        let created = collect_created_mailboxes(result.created, &create_meta, created_ids);
        for (id, failure) in result.not_created {
            insert_set_error(
                &mut not_created,
                id,
                &mailbox_failure_to_set_error(&failure),
            );
        }
        let mut updated = Map::new();
        for id in result.updated {
            updated.insert(id, Value::Null);
        }
        for (id, failure) in result.not_updated {
            insert_set_error(
                &mut not_updated,
                id,
                &mailbox_failure_to_set_error(&failure),
            );
        }
        let mut not_destroyed = Map::new();
        for (id, failure) in result.not_destroyed {
            insert_set_error(
                &mut not_destroyed,
                id,
                &mailbox_failure_to_set_error(&failure),
            );
        }

        self.publish_change(result.old_state, result.new_state)
            .await;
        Ok(SetResponse {
            account_id: arguments.account_id,
            old_state: State::new(result.old_state),
            new_state: State::new(result.new_state),
            created,
            updated,
            destroyed: result.destroyed,
            not_created,
            not_updated,
            not_destroyed,
        }
        .into_arguments())
    }
}

fn prepare_mailbox_creates(
    raw_creates: Option<Map<String, Value>>,
    created_ids: &Map<String, Value>,
    not_created: &mut Map<String, Value>,
) -> (Vec<CreateMailboxInput>, HashMap<String, MailboxCreate>) {
    let mut inputs = Vec::new();
    let mut meta = HashMap::new();
    let Some(raw_creates) = raw_creates else {
        return (inputs, meta);
    };
    for (creation_id, value) in raw_creates {
        match parse_mailbox_create(&value) {
            Ok(mut parsed) => {
                if let Some(Some(parent)) = &mut parsed.parent_id {
                    *parent = resolve_creation_id(parent, created_ids);
                }
                let assigned_id = MailboxId::generate();
                inputs.push(CreateMailboxInput {
                    creation_id: creation_id.clone(),
                    assigned_id,
                    name: parsed.name.clone(),
                    parent_id: parsed.parent_id.clone().flatten(),
                    role: parsed.role.clone().flatten(),
                    sort_order: parsed.sort_order.unwrap_or(0),
                    is_subscribed: parsed.is_subscribed,
                });
                meta.insert(creation_id, parsed);
            }
            Err(error) => insert_set_error(not_created, creation_id, &error),
        }
    }
    (inputs, meta)
}

fn prepare_mailbox_updates(
    raw_updates: Option<Map<String, Value>>,
    created_ids: &Map<String, Value>,
    not_updated: &mut Map<String, Value>,
) -> Vec<UpdateMailboxInput> {
    let mut inputs = Vec::new();
    let Some(raw_updates) = raw_updates else {
        return inputs;
    };
    for (raw_id, value) in raw_updates {
        let id = resolve_creation_id(&raw_id, created_ids);
        match parse_mailbox_patch(&value) {
            Ok(patch) => inputs.push(to_storage_mailbox_update(id, patch, created_ids)),
            Err(error) => insert_set_error(not_updated, id, &error),
        }
    }
    inputs
}

fn collect_created_mailboxes(
    created: Vec<(String, CreatedMailbox)>,
    create_meta: &HashMap<String, MailboxCreate>,
    created_ids: &mut Map<String, Value>,
) -> Map<String, Value> {
    let mut map = Map::new();
    for (creation_id, mailbox) in created {
        created_ids.insert(creation_id.clone(), mailbox.id.to_string().into());
        if let Some(meta) = create_meta.get(&creation_id) {
            map.insert(creation_id, created_mailbox_object(mailbox, meta));
        }
    }
    map
}

fn to_storage_mailbox_update(
    id: String,
    patch: MailboxPatch,
    created_ids: &Map<String, Value>,
) -> UpdateMailboxInput {
    let parent_id = patch
        .parent_id
        .map(|maybe| maybe.map(|parent| resolve_creation_id(&parent, created_ids)));
    UpdateMailboxInput {
        id,
        name: patch.name,
        parent_id,
        role: patch.role,
        sort_order: patch.sort_order,
        is_subscribed: patch.is_subscribed,
    }
}

fn created_mailbox_object(created: CreatedMailbox, meta: &MailboxCreate) -> Value {
    let role = meta.role.as_ref().and_then(Option::as_deref);
    let mut object = Map::new();
    object.insert("id".into(), created.id.to_string().into());
    if meta.parent_id.is_none() {
        object.insert("parentId".into(), Value::Null);
    }
    if meta.role.is_none() {
        object.insert("role".into(), Value::Null);
    }
    if meta.sort_order.is_none() {
        object.insert("sortOrder".into(), json!(0));
    }
    if meta.is_subscribed.is_none() {
        object.insert("isSubscribed".into(), json!(created.is_subscribed));
    }
    object.insert("totalEmails".into(), json!(0));
    object.insert("unreadEmails".into(), json!(0));
    object.insert("totalThreads".into(), json!(0));
    object.insert("unreadThreads".into(), json!(0));
    object.insert("myRights".into(), mailbox_rights(role));
    Value::Object(object)
}

fn mailbox_failure_to_set_error(failure: &MailboxSetFailure) -> SetError {
    match failure {
        MailboxSetFailure::NotFound => SetError::not_found("mailbox not found"),
        MailboxSetFailure::Forbidden(reason) => SetError::forbidden(reason),
        MailboxSetFailure::WillDestroy => SetError::will_destroy("mailbox is also being destroyed"),
        MailboxSetFailure::InvalidName(reason) => SetError::invalid_properties(["name"], reason),
        MailboxSetFailure::InvalidParent(reason) => {
            SetError::invalid_properties(["parentId"], reason)
        }
        MailboxSetFailure::DuplicateName => {
            SetError::already_exists("another mailbox with that parent has that name")
        }
        MailboxSetFailure::DuplicateRole => {
            SetError::invalid_properties(["role"], "another mailbox already has that role")
        }
        MailboxSetFailure::CannotModifyInboxRole => {
            SetError::invalid_properties(["role"], "cannot modify INBOX role")
        }
        MailboxSetFailure::MailboxHasChild => {
            SetError::mailbox_has_child("mailbox has child mailboxes")
        }
        MailboxSetFailure::MailboxHasEmail => {
            SetError::mailbox_has_email("mailbox still contains emails")
        }
    }
}
