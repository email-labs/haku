//! JMAP write operations: Mailbox/set, Email/set, Email/import and blob upload tracking.

use std::collections::{BTreeSet, HashMap, HashSet};

use haku_core::storage_quota::StorageLimits;
use haku_core::storage_quota::StorageQuotaScope;
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId, ThreadId};
use sqlx::{Connection, Row, SqliteConnection, types::Text};

use crate::{
    DataType, InstanceDatabases, MessageObjectKey, NewMessage,
    mail_account_write::{
        Attempt, ChangeCounter, ChangeKind, MailAccountChange, WriteConflict, counter_u64,
        write_mail_account,
    },
    mailboxes::next_uid_validity,
    message_write::{
        MessageInsert, Placement, assign_thread, delete_messages, delete_unplaced_messages,
        insert_keywords, insert_message, place_message, reserve_uids,
    },
    storage_quota_charge::{StorageAddition, StorageQuotaCharge, charge},
};

/// How long an unreferenced JMAP upload stays valid before Worker can remove it, in seconds.
pub const UPLOAD_RETENTION_SECONDS: i64 = 24 * 60 * 60;

/// A JMAP write operation could not be completed.
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct JmapWriteError(#[from] WriteErrorKind);

#[derive(Debug, thiserror::Error)]
enum WriteErrorKind {
    #[error("the client's ifInState does not match the current change counter")]
    StateMismatch,
    #[error(transparent)]
    OverStorageQuota(#[from] StorageQuotaScope),
    #[error("other writes to the mail account kept the mail state from being written")]
    Conflict(#[from] WriteConflict),
    #[error("could not write mail state")]
    Storage(#[from] sqlx::Error),
}

impl From<WriteConflict> for JmapWriteError {
    fn from(conflict: WriteConflict) -> Self {
        Self(WriteErrorKind::Conflict(conflict))
    }
}

impl From<sqlx::Error> for JmapWriteError {
    fn from(error: sqlx::Error) -> Self {
        Self(WriteErrorKind::Storage(error))
    }
}

impl JmapWriteError {
    /// Returns whether the write was rejected because `ifInState` no longer matched.
    #[must_use]
    pub fn is_state_mismatch(&self) -> bool {
        matches!(self.0, WriteErrorKind::StateMismatch)
    }

    /// Returns which Storage Quota refused an upload, if any.
    #[must_use]
    pub fn storage_quota_scope(&self) -> Option<StorageQuotaScope> {
        match &self.0 {
            WriteErrorKind::OverStorageQuota(scope) => Some(*scope),
            WriteErrorKind::StateMismatch
            | WriteErrorKind::Conflict(_)
            | WriteErrorKind::Storage(_) => None,
        }
    }

    /// Returns whether other writes to the mail account kept winning on every attempt.
    ///
    /// The failure is transient: the same request can succeed when tried again later.
    #[must_use]
    pub fn is_conflict(&self) -> bool {
        matches!(self.0, WriteErrorKind::Conflict(_))
    }
}

/// One Mailbox to create in `Mailbox/set`.
#[derive(Clone, Debug)]
pub struct CreateMailboxInput {
    /// Client creation ID.
    pub creation_id: String,
    /// Server-assigned ID of this Mailbox.
    pub assigned_id: MailboxId,
    /// Display name.
    pub name: String,
    /// Parent Mailbox ID (may start with `#` to reference an earlier creation in the same call).
    pub parent_id: Option<String>,
    /// Optional special-use role.
    pub role: Option<String>,
    /// Sort order.
    pub sort_order: i64,
    /// Subscription flag.
    pub is_subscribed: bool,
}

/// One Mailbox to update in `Mailbox/set`.
#[derive(Clone, Debug)]
pub struct UpdateMailboxInput {
    /// Target Mailbox ID.
    pub id: String,
    /// New name, if changed.
    pub name: Option<String>,
    /// New parent ID (`Some(None)` clears it), if changed.
    pub parent_id: Option<Option<String>>,
    /// New role (`Some(None)` clears it), if changed.
    pub role: Option<Option<String>>,
    /// New sort order, if changed.
    pub sort_order: Option<i64>,
    /// New subscription state, if changed.
    pub is_subscribed: Option<bool>,
}

/// A `Mailbox/set` batch to execute atomically.
#[derive(Clone, Debug)]
pub struct MailboxSetRequest {
    /// Required change counter before writing, if given.
    pub if_in_state: Option<u64>,
    /// Mailboxes to create.
    pub creates: Vec<CreateMailboxInput>,
    /// Mailboxes to update.
    pub updates: Vec<UpdateMailboxInput>,
    /// Mailbox IDs to destroy.
    pub destroys: Vec<String>,
    /// Whether destroying a non-empty Mailbox removes it from its Emails.
    pub on_destroy_remove_emails: bool,
}

/// Per-item failure reasons for `Mailbox/set`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MailboxSetFailure {
    /// The Mailbox ID was not found.
    NotFound,
    /// The operation is forbidden on this Mailbox (e.g. renaming or deleting INBOX).
    Forbidden(String),
    /// The Mailbox is also being destroyed in this call.
    WillDestroy,
    /// `name` cannot be represented in the shared Mailbox hierarchy.
    InvalidName(String),
    /// `parentId` does not exist or forms a cycle.
    InvalidParent(String),
    /// Another Mailbox with the same parent already has this name.
    DuplicateName,
    /// Another Mailbox already holds this role.
    DuplicateRole,
    /// `INBOX` cannot change its role.
    CannotModifyInboxRole,
    /// The Mailbox still has child Mailboxes.
    MailboxHasChild,
    /// The Mailbox still holds Emails and `onDestroyRemoveEmails` was false.
    MailboxHasEmail,
}

/// Outcome of `Mailbox/set`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MailboxSetResult {
    /// Change counter before the call.
    pub old_state: u64,
    /// Change counter after the call.
    pub new_state: u64,
    /// Created Mailboxes as `(creation_id, server_id)`.
    pub created: Vec<(String, MailboxId)>,
    /// Failed creations as `(creation_id, reason)`.
    pub not_created: Vec<(String, MailboxSetFailure)>,
    /// Updated Mailbox IDs.
    pub updated: Vec<String>,
    /// Failed updates as `(id, reason)`.
    pub not_updated: Vec<(String, MailboxSetFailure)>,
    /// Destroyed Mailbox IDs.
    pub destroyed: Vec<String>,
    /// Failed destructions as `(id, reason)`.
    pub not_destroyed: Vec<(String, MailboxSetFailure)>,
}

/// One Email patch in `Email/set`.
#[derive(Clone, Debug, Default)]
pub struct EmailPatchInput {
    /// Full replacement of keywords, if provided.
    pub replace_keywords: Option<Vec<String>>,
    /// Individual keywords to add.
    pub set_keywords: Vec<String>,
    /// Individual keywords to remove.
    pub clear_keywords: Vec<String>,
    /// Full replacement of Mailbox IDs, if provided.
    pub replace_mailboxes: Option<Vec<String>>,
    /// Individual Mailbox IDs to add.
    pub add_mailboxes: Vec<String>,
    /// Individual Mailbox IDs to remove.
    pub remove_mailboxes: Vec<String>,
}

/// One Email update item in `Email/set`.
#[derive(Clone, Debug)]
pub struct UpdateEmailInput {
    /// Target Email ID.
    pub id: String,
    /// Parsed patch to apply.
    pub patch: EmailPatchInput,
}

/// An `Email/set` batch to execute atomically.
#[derive(Clone, Debug)]
pub struct EmailSetRequest {
    /// Required change counter before writing, if given.
    pub if_in_state: Option<u64>,
    /// Drafts to create. Their Message Objects are already durable.
    pub creates: Vec<ImportEmailInput>,
    /// Email updates.
    pub updates: Vec<UpdateEmailInput>,
    /// Email IDs to destroy.
    pub destroys: Vec<String>,
}

/// Per-item failure reasons for `Email/set`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum EmailSetFailure {
    /// The Email ID was not found.
    NotFound,
    /// The Email is also being destroyed in this call.
    WillDestroy,
    /// The update would leave the Email in zero Mailboxes.
    EmptyMailboxes,
    /// One of the target Mailbox IDs does not exist in this mail account.
    UnknownMailbox(String),
}

/// Outcome of `Email/set`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EmailSetResult {
    /// Change counter before the call.
    pub old_state: u64,
    /// Change counter after the call.
    pub new_state: u64,
    /// Created drafts, keyed by creation ID.
    pub created: Vec<(String, ImportedEmail)>,
    /// Failed draft creations.
    pub not_created: Vec<(String, EmailImportFailure)>,
    /// Updated Email IDs.
    pub updated: Vec<String>,
    /// Failed updates as `(id, reason)`.
    pub not_updated: Vec<(String, EmailSetFailure)>,
    /// Destroyed Email IDs.
    pub destroyed: Vec<String>,
    /// Failed destructions as `(id, reason)`.
    pub not_destroyed: Vec<(String, EmailSetFailure)>,
}

/// One message to import in `Email/import`.
#[derive(Clone, Debug)]
pub struct ImportEmailInput {
    /// Client creation ID.
    pub creation_id: String,
    /// The message to store, with its server-assigned ID.
    pub message: NewMessage,
    /// Target Mailbox IDs (at least one).
    pub mailbox_ids: Vec<String>,
    /// Initial keywords.
    pub keywords: Vec<String>,
}

/// Per-item failure reasons for `Email/import`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum EmailImportFailure {
    /// A referenced Mailbox ID does not exist in this mail account.
    UnknownMailbox(String),
    /// A Storage Quota refused the new Message.
    OverStorageQuota(StorageQuotaScope),
}

/// One imported Email returned by `import_emails`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ImportedEmail {
    /// Server-assigned Message ID.
    pub id: MessageId,
    /// Assigned Thread ID.
    pub thread_id: ThreadId,
}

/// Outcome of `Email/import`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EmailImportResult {
    /// Change counter before the call.
    pub old_state: u64,
    /// Change counter after the call.
    pub new_state: u64,
    /// Successfully imported Emails as `(creation_id, info)`.
    pub created: Vec<(String, ImportedEmail)>,
    /// Failed imports as `(creation_id, reason)`.
    pub not_created: Vec<(String, EmailImportFailure)>,
}

impl InstanceDatabases {
    /// Records a JMAP blob upload for a mail account with a 24-hour expiry.
    ///
    /// The upload counts against the Instance's Storage Quota unless its Message Object already
    /// has a live reference. `uploaded_at` also expires the uploads that lapsed before it.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written, or if
    /// the upload exceeds the Instance's Storage Quota.
    #[expect(
        clippy::too_many_arguments,
        reason = "an upload needs blob metadata and the applicable storage limit"
    )]
    pub async fn record_upload(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        blob_id: &MessageObjectKey,
        size: u64,
        media_type: &str,
        uploaded_at: i64,
        storage_limits: StorageLimits,
    ) -> Result<(), JmapWriteError> {
        let expires_at = uploaded_at.saturating_add(UPLOAD_RETENTION_SECONDS);
        let mut connection = self.open(instance_id).await?;
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        if let Some(scope) = charge(
            &mut transaction,
            storage_limits,
            uploaded_at,
            mail_account_id,
            StorageAddition::Reference {
                object: blob_id,
                size,
            },
        )
        .await?
        {
            transaction.rollback().await?;
            return Err(WriteErrorKind::OverStorageQuota(scope).into());
        }
        let size = i64::try_from(size).map_err(|error| sqlx::Error::Encode(Box::new(error)))?;
        sqlx::query(
            "INSERT INTO uploads (mail_account_id, blob_id, size, media_type, uploaded_at, expires_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (mail_account_id, blob_id) DO UPDATE SET
                 size = excluded.size,
                 media_type = excluded.media_type,
                 uploaded_at = excluded.uploaded_at,
                 expires_at = excluded.expires_at",
        )
        .bind(Text(mail_account_id))
        .bind(blob_id.as_str())
        .bind(size)
        .bind(media_type)
        .bind(uploaded_at)
        .bind(expires_at)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(())
    }

    /// Returns whether the mail account owns this blob via a stored message or an unexpired upload.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or read.
    pub async fn mail_account_has_blob(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        blob_id: &MessageObjectKey,
        now: i64,
    ) -> Result<bool, JmapWriteError> {
        let mut connection = self.open(instance_id).await?;
        let exists = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (
                 SELECT 1 FROM messages WHERE mail_account_id = ? AND message_object = ?
             ) OR EXISTS (
                 SELECT 1 FROM uploads WHERE mail_account_id = ? AND blob_id = ? AND expires_at > ?
             )",
        )
        .bind(Text(mail_account_id))
        .bind(blob_id.as_str())
        .bind(Text(mail_account_id))
        .bind(blob_id.as_str())
        .bind(now)
        .fetch_one(&mut connection)
        .await?;
        Ok(exists)
    }

    /// Executes a `Mailbox/set` batch atomically against the instance database.
    ///
    /// # Errors
    ///
    /// Returns `StateMismatch` if `if_in_state` does not match the current counter,
    /// a storage error if the write fails, or an error for which
    /// [`JmapWriteError::is_conflict`] holds if other writes kept winning.
    pub async fn set_mailboxes(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        request: &MailboxSetRequest,
    ) -> Result<MailboxSetResult, JmapWriteError> {
        let mut connection = self.open(instance_id).await?;
        write_mail_account(&mut connection, "Mailbox/set", mail_account_id, || {
            async |connection, counter| {
                let counter = counter.ok_or(sqlx::Error::RowNotFound)?;
                let snapshot = read_mailbox_snapshot(connection, counter).await?;
                check_state(request.if_in_state, snapshot.counter.value())?;
                let plan = plan_mailbox_set(&snapshot, request);
                if !plan.has_mutations() {
                    let state = counter_u64(snapshot.counter.value())?;
                    return Ok(Some(plan.into_result(state, state)));
                }
                Ok(commit_mailbox_set(connection, mail_account_id, &snapshot, &plan).await?)
            }
        })
        .await
    }

    /// Executes an `Email/set` batch atomically against the instance database.
    ///
    /// New Messages are checked against `storage_limits` and refused per creation. `now` expires
    /// uploads that lapsed, so only live references count towards the Instance.
    ///
    /// # Errors
    ///
    /// Returns `StateMismatch` if `if_in_state` does not match the current counter,
    /// a storage error if the write fails, or an error for which
    /// [`JmapWriteError::is_conflict`] holds if other writes kept winning.
    pub async fn set_emails(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        request: &EmailSetRequest,
        storage_limits: StorageLimits,
        now: i64,
    ) -> Result<EmailSetResult, JmapWriteError> {
        let mut connection = self.open(instance_id).await?;
        write_mail_account(&mut connection, "Email/set", mail_account_id, || {
            async |connection, counter| {
                let counter = counter.ok_or(sqlx::Error::RowNotFound)?;
                let snapshot = read_email_set_snapshot(connection, counter, request).await?;
                check_state(request.if_in_state, snapshot.counter.value())?;
                let plan = plan_email_set(&snapshot, request);
                if !plan.has_mutations() && request.creates.is_empty() {
                    let state = counter_u64(snapshot.counter.value())?;
                    return Ok(Some(plan.into_result(state, state, Vec::new(), Vec::new())));
                }
                Ok(commit_email_set(
                    connection,
                    &snapshot,
                    plan,
                    &request.creates,
                    storage_limits,
                    now,
                )
                .await?)
            }
        })
        .await
    }

    /// Executes an `Email/import` batch atomically against the instance database.
    ///
    /// New Messages are checked against `storage_limits` and refused per creation. `now` expires
    /// uploads that lapsed, so only live references count towards the Instance.
    ///
    /// # Errors
    ///
    /// Returns `StateMismatch` if `if_in_state` does not match the current counter,
    /// a storage error if the write fails, or an error for which
    /// [`JmapWriteError::is_conflict`] holds if other writes kept winning.
    pub async fn import_emails(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        if_in_state: Option<u64>,
        items: &[ImportEmailInput],
        storage_limits: StorageLimits,
        now: i64,
    ) -> Result<EmailImportResult, JmapWriteError> {
        let mut connection = self.open(instance_id).await?;
        write_mail_account(&mut connection, "Email/import", mail_account_id, || {
            async |connection, counter| {
                let counter = counter.ok_or(sqlx::Error::RowNotFound)?;
                let snapshot = read_import_snapshot(connection, counter).await?;
                check_state(if_in_state, snapshot.counter.value())?;
                Ok(commit_email_import(connection, &snapshot, items, storage_limits, now).await?)
            }
        })
        .await
    }
}

fn check_state(if_in_state: Option<u64>, current: i64) -> Result<(), JmapWriteError> {
    if let Some(expected) = if_in_state {
        let current = counter_u64(current)?;
        if expected != current {
            return Err(WriteErrorKind::StateMismatch.into());
        }
    }
    Ok(())
}

// ============================================================================
// Mailbox/set snapshot, planner and commit
// ============================================================================

#[derive(Clone)]
struct MailboxState {
    id: String,
    name: String,
    parent_id: Option<String>,
    role: Option<String>,
    is_subscribed: bool,
    has_emails: bool,
}

struct MailboxSnapshot {
    counter: ChangeCounter,
    last_uid_validity: i64,
    mailboxes: HashMap<String, MailboxState>,
}

struct MailboxSetPlan {
    creates: Vec<CreateMailboxInput>,
    updates: Vec<UpdateMailboxInput>,
    destroys: Vec<String>,
    on_destroy_remove_emails: bool,
    created: Vec<(String, MailboxId)>,
    not_created: Vec<(String, MailboxSetFailure)>,
    updated: Vec<String>,
    not_updated: Vec<(String, MailboxSetFailure)>,
    destroyed: Vec<String>,
    not_destroyed: Vec<(String, MailboxSetFailure)>,
}

impl MailboxSetPlan {
    fn has_mutations(&self) -> bool {
        !self.creates.is_empty() || !self.updates.is_empty() || !self.destroys.is_empty()
    }

    fn into_result(self, old_state: u64, new_state: u64) -> MailboxSetResult {
        MailboxSetResult {
            old_state,
            new_state,
            created: self.created,
            not_created: self.not_created,
            updated: self.updated,
            not_updated: self.not_updated,
            destroyed: self.destroyed,
            not_destroyed: self.not_destroyed,
        }
    }
}

async fn read_mailbox_snapshot(
    connection: &mut SqliteConnection,
    counter: ChangeCounter,
) -> Result<MailboxSnapshot, sqlx::Error> {
    let mail_account_id = counter.mail_account_id();
    let last_uid_validity =
        sqlx::query_scalar::<_, i64>("SELECT last_uid_validity FROM mail_accounts WHERE id = ?")
            .bind(Text(mail_account_id))
            .fetch_one(&mut *connection)
            .await?;
    let rows = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, bool, bool)>(
        "SELECT b.id, b.name, b.parent_id, b.role, b.is_subscribed != 0,
                EXISTS (SELECT 1 FROM mailbox_messages mm WHERE mm.mailbox_id = b.id)
         FROM mailboxes b WHERE b.mail_account_id = ?",
    )
    .bind(Text(mail_account_id))
    .fetch_all(&mut *connection)
    .await?;
    let mut mailboxes = HashMap::with_capacity(rows.len());
    for (id, name, parent_id, role, is_subscribed, has_emails) in rows {
        mailboxes.insert(
            id.clone(),
            MailboxState {
                id,
                name,
                parent_id,
                role,
                is_subscribed,
                has_emails,
            },
        );
    }
    Ok(MailboxSnapshot {
        counter,
        last_uid_validity,
        mailboxes,
    })
}

fn plan_mailbox_set(snapshot: &MailboxSnapshot, request: &MailboxSetRequest) -> MailboxSetPlan {
    let mut state_map = snapshot.mailboxes.clone();
    let mut created_ids: HashMap<String, String> = HashMap::new();
    let mut plan = MailboxSetPlan {
        creates: Vec::new(),
        updates: Vec::new(),
        destroys: Vec::new(),
        on_destroy_remove_emails: request.on_destroy_remove_emails,
        created: Vec::new(),
        not_created: Vec::new(),
        updated: Vec::new(),
        not_updated: Vec::new(),
        destroyed: Vec::new(),
        not_destroyed: Vec::new(),
    };

    plan_mailbox_creates(
        &mut state_map,
        &mut created_ids,
        &request.creates,
        &mut plan,
    );
    let destroy_set: HashSet<&str> = request.destroys.iter().map(String::as_str).collect();
    plan_mailbox_updates(
        &mut state_map,
        &created_ids,
        &destroy_set,
        &request.updates,
        &mut plan,
    );
    plan_mailbox_destroys(
        &mut state_map,
        &request.destroys,
        request.on_destroy_remove_emails,
        &mut plan,
    );
    plan
}

fn plan_mailbox_creates(
    state_map: &mut HashMap<String, MailboxState>,
    created_ids: &mut HashMap<String, String>,
    creates: &[CreateMailboxInput],
    plan: &mut MailboxSetPlan,
) {
    let creation_set: HashSet<&str> = creates.iter().map(|c| c.creation_id.as_str()).collect();
    let mut failed_creations: HashSet<String> = HashSet::new();
    let mut pending: Vec<CreateMailboxInput> = creates.to_vec();

    loop {
        let mut next_pending = Vec::new();
        let mut progressed = false;
        for mut item in pending {
            let parent = resolve_create_parent(
                item.parent_id.as_deref(),
                &creation_set,
                created_ids,
                &failed_creations,
                state_map,
            );
            match parent {
                CreateParent::Wait => {
                    next_pending.push(item);
                    continue;
                }
                CreateParent::Error(failure) => {
                    failed_creations.insert(item.creation_id.clone());
                    plan.not_created.push((item.creation_id, failure));
                    progressed = true;
                    continue;
                }
                CreateParent::Ready(resolved_parent) => {
                    item.parent_id = resolved_parent;
                }
            }
            if let Some(failure) = validate_new_mailbox(
                state_map,
                None,
                &item.name,
                item.parent_id.as_deref(),
                item.role.as_deref(),
            ) {
                failed_creations.insert(item.creation_id.clone());
                plan.not_created.push((item.creation_id, failure));
            } else {
                state_map.insert(
                    item.assigned_id.to_string(),
                    MailboxState {
                        id: item.assigned_id.to_string(),
                        name: item.name.clone(),
                        parent_id: item.parent_id.clone(),
                        role: item.role.clone(),
                        is_subscribed: item.is_subscribed,
                        has_emails: false,
                    },
                );
                created_ids.insert(item.creation_id.clone(), item.assigned_id.to_string());
                plan.created
                    .push((item.creation_id.clone(), item.assigned_id));
                plan.creates.push(item);
            }
            progressed = true;
        }
        pending = next_pending;
        if !progressed || pending.is_empty() {
            break;
        }
    }

    for item in pending {
        plan.not_created.push((
            item.creation_id,
            MailboxSetFailure::InvalidParent("parentId forms a creation cycle".into()),
        ));
    }
}

enum CreateParent {
    Ready(Option<String>),
    Wait,
    Error(MailboxSetFailure),
}

fn resolve_create_parent(
    parent_id: Option<&str>,
    creation_set: &HashSet<&str>,
    created_ids: &HashMap<String, String>,
    failed_creations: &HashSet<String>,
    state_map: &HashMap<String, MailboxState>,
) -> CreateParent {
    let Some(parent) = parent_id else {
        return CreateParent::Ready(None);
    };
    if let Some(target_creation) = parent.strip_prefix('#') {
        if let Some(server_id) = created_ids.get(target_creation) {
            return CreateParent::Ready(Some(server_id.clone()));
        }
        if failed_creations.contains(target_creation) {
            return CreateParent::Error(MailboxSetFailure::InvalidParent(
                "parent Mailbox failed to create".into(),
            ));
        }
        if creation_set.contains(target_creation) {
            return CreateParent::Wait;
        }
        return CreateParent::Error(MailboxSetFailure::InvalidParent(
            "parentId not found".into(),
        ));
    }
    if state_map.contains_key(parent) {
        CreateParent::Ready(Some(parent.to_owned()))
    } else {
        CreateParent::Error(MailboxSetFailure::InvalidParent(
            "parentId not found".into(),
        ))
    }
}

fn plan_mailbox_updates(
    state_map: &mut HashMap<String, MailboxState>,
    created_ids: &HashMap<String, String>,
    destroy_set: &HashSet<&str>,
    updates: &[UpdateMailboxInput],
    plan: &mut MailboxSetPlan,
) {
    for raw in updates {
        if destroy_set.contains(raw.id.as_str()) {
            plan.not_updated
                .push((raw.id.clone(), MailboxSetFailure::WillDestroy));
            continue;
        }
        let Some(current) = state_map.get(&raw.id).cloned() else {
            plan.not_updated
                .push((raw.id.clone(), MailboxSetFailure::NotFound));
            continue;
        };
        let mut update = raw.clone();
        if let Some(Some(parent)) = &update.parent_id
            && let Some(creation) = parent.strip_prefix('#')
        {
            if let Some(server_id) = created_ids.get(creation) {
                update.parent_id = Some(Some(server_id.clone()));
            } else {
                plan.not_updated.push((
                    update.id,
                    MailboxSetFailure::InvalidParent("parentId not found".into()),
                ));
                continue;
            }
        }
        if let Some(failure) = validate_mailbox_update(state_map, &current, &update) {
            plan.not_updated.push((update.id, failure));
            continue;
        }
        let next = MailboxState {
            id: current.id.clone(),
            name: update.name.clone().unwrap_or(current.name),
            parent_id: update.parent_id.clone().unwrap_or(current.parent_id),
            role: update.role.clone().unwrap_or(current.role),
            is_subscribed: update.is_subscribed.unwrap_or(current.is_subscribed),
            has_emails: current.has_emails,
        };
        state_map.insert(next.id.clone(), next);
        plan.updated.push(update.id.clone());
        plan.updates.push(update);
    }
}

fn validate_mailbox_update(
    state_map: &HashMap<String, MailboxState>,
    current: &MailboxState,
    update: &UpdateMailboxInput,
) -> Option<MailboxSetFailure> {
    let is_inbox = current.role.as_deref() == Some("inbox");
    if is_inbox {
        if update.name.as_deref().is_some_and(|n| n != current.name)
            || update
                .parent_id
                .as_ref()
                .is_some_and(|p| *p != current.parent_id)
        {
            return Some(MailboxSetFailure::Forbidden(
                "INBOX cannot be renamed or moved".into(),
            ));
        }
        if update.role.as_ref().is_some_and(|r| *r != current.role) {
            return Some(MailboxSetFailure::CannotModifyInboxRole);
        }
    }
    let next_parent = update.parent_id.as_ref().unwrap_or(&current.parent_id);
    if let Some(parent) = next_parent {
        if !state_map.contains_key(parent) {
            return Some(MailboxSetFailure::InvalidParent(
                "parentId not found".into(),
            ));
        }
        if creates_parent_cycle(state_map, &current.id, parent) {
            return Some(MailboxSetFailure::InvalidParent(
                "parentId creates a cycle".into(),
            ));
        }
    }
    let next_name = update.name.as_deref().unwrap_or(&current.name);
    let next_role = update
        .role
        .as_ref()
        .map_or(current.role.as_deref(), Option::as_deref);
    validate_new_mailbox(
        state_map,
        Some(&current.id),
        next_name,
        next_parent.as_deref(),
        next_role,
    )
}

fn creates_parent_cycle<'a>(
    state_map: &'a HashMap<String, MailboxState>,
    mailbox_id: &str,
    mut cursor: &'a str,
) -> bool {
    let mut visited = HashSet::new();
    loop {
        if cursor == mailbox_id {
            return true;
        }
        if !visited.insert(cursor) {
            return true;
        }
        let Some(Some(parent)) = state_map.get(cursor).map(|m| m.parent_id.as_deref()) else {
            return false;
        };
        cursor = parent;
    }
}

fn validate_mailbox_name(
    name: &str,
    parent_id: Option<&str>,
    is_inbox: bool,
) -> Option<MailboxSetFailure> {
    // IMAP uses '/' as its hierarchy delimiter and reserves top-level INBOX in any case (RFC 8621 section 2).
    if name.contains('/') {
        return Some(MailboxSetFailure::InvalidName(
            "Mailbox name must not contain '/'".into(),
        ));
    }
    if !is_inbox && parent_id.is_none() && name.eq_ignore_ascii_case("INBOX") {
        return Some(MailboxSetFailure::InvalidName(
            "INBOX is reserved at the top level".into(),
        ));
    }
    None
}

fn validate_new_mailbox(
    state_map: &HashMap<String, MailboxState>,
    self_id: Option<&str>,
    name: &str,
    parent_id: Option<&str>,
    role: Option<&str>,
) -> Option<MailboxSetFailure> {
    let is_inbox = self_id
        .and_then(|id| state_map.get(id))
        .is_some_and(|mailbox| mailbox.role.as_deref() == Some("inbox"));
    if let Some(failure) = validate_mailbox_name(name, parent_id, is_inbox) {
        return Some(failure);
    }
    for other in state_map.values() {
        if self_id == Some(other.id.as_str()) {
            continue;
        }
        if let Some(role) = role
            && other.role.as_deref() == Some(role)
        {
            return Some(MailboxSetFailure::DuplicateRole);
        }
        if other.parent_id.as_deref() == parent_id && other.name == name {
            return Some(MailboxSetFailure::DuplicateName);
        }
    }
    None
}

fn plan_mailbox_destroys(
    state_map: &mut HashMap<String, MailboxState>,
    destroys: &[String],
    on_destroy_remove_emails: bool,
    plan: &mut MailboxSetPlan,
) {
    let mut pending = Vec::new();
    let mut seen = HashSet::new();
    for id in destroys {
        if !seen.insert(id.clone()) {
            plan.not_destroyed
                .push((id.clone(), MailboxSetFailure::NotFound));
            continue;
        }
        let Some(current) = state_map.get(id) else {
            plan.not_destroyed
                .push((id.clone(), MailboxSetFailure::NotFound));
            continue;
        };
        if current.role.as_deref() == Some("inbox") {
            plan.not_destroyed.push((
                id.clone(),
                MailboxSetFailure::Forbidden("INBOX cannot be destroyed".into()),
            ));
            continue;
        }
        if current.has_emails && !on_destroy_remove_emails {
            plan.not_destroyed
                .push((id.clone(), MailboxSetFailure::MailboxHasEmail));
            continue;
        }
        pending.push(id.clone());
    }

    loop {
        let mut next_pending = Vec::new();
        let mut progressed = false;
        for id in pending {
            let has_child = state_map
                .values()
                .any(|mailbox| mailbox.parent_id.as_deref() == Some(id.as_str()));
            if has_child {
                next_pending.push(id);
            } else {
                state_map.remove(&id);
                plan.destroyed.push(id.clone());
                plan.destroys.push(id);
                progressed = true;
            }
        }
        pending = next_pending;
        if !progressed || pending.is_empty() {
            break;
        }
    }

    for id in pending {
        plan.not_destroyed
            .push((id, MailboxSetFailure::MailboxHasChild));
    }
}

async fn commit_mailbox_set(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    snapshot: &MailboxSnapshot,
    plan: &MailboxSetPlan,
) -> Result<Option<MailboxSetResult>, sqlx::Error> {
    snapshot
        .counter
        .write(connection, async |transaction, changes| {
            let mut last_uid_validity = snapshot.last_uid_validity;
            let mut mailboxes = snapshot.mailboxes.clone();
            if !apply_mailbox_creates(
                transaction,
                mail_account_id,
                &plan.creates,
                &mut last_uid_validity,
                &mut mailboxes,
                changes,
            )
            .await?
            {
                return Ok(Attempt::Conflict);
            }
            apply_mailbox_updates(
                transaction,
                mail_account_id,
                &plan.updates,
                &mut mailboxes,
                changes,
            )
            .await?;
            apply_mailbox_destroys(
                transaction,
                mail_account_id,
                &plan.destroys,
                plan.on_destroy_remove_emails,
                &mailboxes,
                changes,
            )
            .await?;
            Ok(Attempt::Commit(MailboxSetResult {
                old_state: counter_u64(snapshot.counter.value())?,
                new_state: counter_u64(changes.number())?,
                created: plan.created.clone(),
                not_created: plan.not_created.clone(),
                updated: plan.updated.clone(),
                not_updated: plan.not_updated.clone(),
                destroyed: plan.destroyed.clone(),
                not_destroyed: plan.not_destroyed.clone(),
            }))
        })
        .await
}

async fn apply_mailbox_creates(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    creates: &[CreateMailboxInput],
    last_uid_validity: &mut i64,
    mailboxes: &mut HashMap<String, MailboxState>,
    changes: &mut MailAccountChange,
) -> Result<bool, sqlx::Error> {
    for create in creates {
        let Some(uid_validity) =
            next_uid_validity(transaction, mail_account_id, last_uid_validity).await?
        else {
            return Ok(false);
        };
        sqlx::query(
            "INSERT INTO mailboxes
                 (id, mail_account_id, name, parent_id, role, sort_order, is_subscribed, uid_validity)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(Text(create.assigned_id))
        .bind(Text(mail_account_id))
        .bind(&create.name)
        .bind(create.parent_id.as_deref())
        .bind(create.role.as_deref())
        .bind(create.sort_order)
        .bind(i64::from(create.is_subscribed))
        .bind(uid_validity)
        .execute(&mut **transaction)
        .await?;
        if create.parent_id.is_none() {
            sync_subscription_row(
                transaction,
                mail_account_id,
                &create.name,
                create.is_subscribed,
            )
            .await?;
        }
        mailboxes.insert(
            create.assigned_id.to_string(),
            MailboxState {
                id: create.assigned_id.to_string(),
                name: create.name.clone(),
                parent_id: create.parent_id.clone(),
                role: create.role.clone(),
                is_subscribed: create.is_subscribed,
                has_emails: false,
            },
        );
        changes.record(
            DataType::Mailbox,
            create.assigned_id.to_string(),
            ChangeKind::Created,
        );
    }
    Ok(true)
}

async fn apply_mailbox_updates(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    updates: &[UpdateMailboxInput],
    mailboxes: &mut HashMap<String, MailboxState>,
    changes: &mut MailAccountChange,
) -> Result<(), sqlx::Error> {
    for update in updates {
        apply_one_mailbox_update(transaction, mail_account_id, update, mailboxes, changes).await?;
    }
    Ok(())
}

async fn apply_one_mailbox_update(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    update: &UpdateMailboxInput,
    mailboxes: &mut HashMap<String, MailboxState>,
    changes: &mut MailAccountChange,
) -> Result<(), sqlx::Error> {
    if let Some(name) = &update.name {
        sqlx::query("UPDATE mailboxes SET name = ? WHERE id = ? AND mail_account_id = ?")
            .bind(name)
            .bind(&update.id)
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    if let Some(parent_id) = &update.parent_id {
        sqlx::query("UPDATE mailboxes SET parent_id = ? WHERE id = ? AND mail_account_id = ?")
            .bind(parent_id.as_deref())
            .bind(&update.id)
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    if let Some(role) = &update.role {
        sqlx::query("UPDATE mailboxes SET role = ? WHERE id = ? AND mail_account_id = ?")
            .bind(role.as_deref())
            .bind(&update.id)
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    if let Some(sort_order) = update.sort_order {
        sqlx::query("UPDATE mailboxes SET sort_order = ? WHERE id = ? AND mail_account_id = ?")
            .bind(sort_order)
            .bind(&update.id)
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    if let Some(is_subscribed) = update.is_subscribed {
        sqlx::query("UPDATE mailboxes SET is_subscribed = ? WHERE id = ? AND mail_account_id = ?")
            .bind(i64::from(is_subscribed))
            .bind(&update.id)
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    sync_updated_mailbox_subscription(transaction, mail_account_id, update, mailboxes).await?;
    changes.record(DataType::Mailbox, update.id.clone(), ChangeKind::Updated);
    Ok(())
}

async fn sync_updated_mailbox_subscription(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    update: &UpdateMailboxInput,
    mailboxes: &mut HashMap<String, MailboxState>,
) -> Result<(), sqlx::Error> {
    let Some(prev) = mailboxes.get(&update.id).cloned() else {
        return Ok(());
    };
    let next_name = update.name.clone().unwrap_or_else(|| prev.name.clone());
    let next_parent = update
        .parent_id
        .clone()
        .unwrap_or_else(|| prev.parent_id.clone());
    let next_subscribed = update.is_subscribed.unwrap_or(prev.is_subscribed);
    if prev.parent_id.is_none()
        && prev.is_subscribed
        && (next_parent.is_some() || !next_subscribed || next_name != prev.name)
    {
        sync_subscription_row(transaction, mail_account_id, &prev.name, false).await?;
    }
    if next_parent.is_none() && next_subscribed {
        sync_subscription_row(transaction, mail_account_id, &next_name, true).await?;
    }
    mailboxes.insert(
        update.id.clone(),
        MailboxState {
            id: prev.id,
            name: next_name,
            parent_id: next_parent,
            role: update.role.clone().unwrap_or(prev.role),
            is_subscribed: next_subscribed,
            has_emails: prev.has_emails,
        },
    );
    Ok(())
}

async fn apply_mailbox_destroys(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    destroys: &[String],
    on_destroy_remove_emails: bool,
    mailboxes: &HashMap<String, MailboxState>,
    changes: &mut MailAccountChange,
) -> Result<(), sqlx::Error> {
    if destroys.is_empty() {
        return Ok(());
    }
    let mut affected_emails: Vec<(String, String)> = Vec::new();
    if on_destroy_remove_emails {
        for mailbox_id in destroys {
            let rows = sqlx::query_as::<_, (String, String)>(
                "SELECT mm.message_id, m.thread_id
                 FROM mailbox_messages mm
                 JOIN messages m ON m.id = mm.message_id
                 WHERE mm.mailbox_id = ? AND m.mail_account_id = ?",
            )
            .bind(mailbox_id)
            .bind(Text(mail_account_id))
            .fetch_all(&mut **transaction)
            .await?;
            affected_emails.extend(rows);
            sqlx::query("DELETE FROM mailbox_messages WHERE mailbox_id = ?")
                .bind(mailbox_id)
                .execute(&mut **transaction)
                .await?;
        }
    }
    for mailbox_id in destroys {
        sqlx::query("DELETE FROM mailboxes WHERE id = ? AND mail_account_id = ?")
            .bind(mailbox_id)
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
        if let Some(state) = mailboxes.get(mailbox_id)
            && state.parent_id.is_none()
        {
            sync_subscription_row(transaction, mail_account_id, &state.name, false).await?;
        }
        changes.record(DataType::Mailbox, mailbox_id.clone(), ChangeKind::Destroyed);
    }

    delete_unplaced_messages(transaction, changes, affected_emails).await
}

// ============================================================================
// Email/set snapshot, planner and commit
// ============================================================================

struct EmailState {
    thread_id: String,
    mailboxes: BTreeSet<String>,
    keywords: Vec<String>,
}

struct EmailSetSnapshot {
    counter: ChangeCounter,
    mailbox_uid_next: HashMap<String, i64>,
    emails: HashMap<String, EmailState>,
}

struct PlannedEmailUpdate {
    id: String,
    added_mailboxes: Vec<String>,
    removed_mailboxes: Vec<String>,
    added_keywords: Vec<String>,
    removed_keywords: Vec<String>,
}

struct EmailSetPlan {
    updates: Vec<PlannedEmailUpdate>,
    /// Emails to destroy, as `(message ID, thread ID)`.
    destroys: Vec<(String, String)>,
    updated: Vec<String>,
    not_updated: Vec<(String, EmailSetFailure)>,
    destroyed: Vec<String>,
    not_destroyed: Vec<(String, EmailSetFailure)>,
    mailbox_counts: BTreeSet<String>,
    uid_bumps: HashMap<String, usize>,
}

impl EmailSetPlan {
    fn has_mutations(&self) -> bool {
        !self.destroys.is_empty()
            || self.updates.iter().any(|update| {
                !update.added_mailboxes.is_empty()
                    || !update.removed_mailboxes.is_empty()
                    || !update.added_keywords.is_empty()
                    || !update.removed_keywords.is_empty()
            })
    }

    fn into_result(
        self,
        old_state: u64,
        new_state: u64,
        created: Vec<(String, ImportedEmail)>,
        not_created: Vec<(String, EmailImportFailure)>,
    ) -> EmailSetResult {
        EmailSetResult {
            old_state,
            new_state,
            created,
            not_created,
            updated: self.updated,
            not_updated: self.not_updated,
            destroyed: self.destroyed,
            not_destroyed: self.not_destroyed,
        }
    }
}

async fn read_email_set_snapshot(
    connection: &mut SqliteConnection,
    counter: ChangeCounter,
    request: &EmailSetRequest,
) -> Result<EmailSetSnapshot, sqlx::Error> {
    let mail_account_id = counter.mail_account_id();
    let mailbox_uid_next = read_mailbox_uid_next(connection, mail_account_id).await?;

    let mut target_ids: BTreeSet<&str> = BTreeSet::new();
    for update in &request.updates {
        target_ids.insert(&update.id);
    }
    for id in &request.destroys {
        target_ids.insert(id);
    }

    let mut emails = HashMap::new();
    if !target_ids.is_empty() {
        let ids: Vec<&str> = target_ids.into_iter().collect();
        let list = placeholders(ids.len());
        emails = read_email_threads(connection, mail_account_id, &ids, &list).await?;
        read_email_mailboxes(connection, mail_account_id, &ids, &list, &mut emails).await?;
        read_email_keywords(connection, mail_account_id, &ids, &list, &mut emails).await?;
    }

    Ok(EmailSetSnapshot {
        counter,
        mailbox_uid_next,
        emails,
    })
}

async fn read_email_threads(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    ids: &[&str],
    list: &str,
) -> Result<HashMap<String, EmailState>, sqlx::Error> {
    let mut query = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT id, thread_id FROM messages WHERE mail_account_id = ? AND id IN ({list})"
    )))
    .bind(Text(mail_account_id));
    for id in ids {
        query = query.bind(*id);
    }
    let mut emails = HashMap::new();
    for row in query.fetch_all(&mut *connection).await? {
        let id: String = row.try_get(0)?;
        let thread_id: String = row.try_get(1)?;
        emails.insert(
            id,
            EmailState {
                thread_id,
                mailboxes: BTreeSet::new(),
                keywords: Vec::new(),
            },
        );
    }
    Ok(emails)
}

async fn read_email_mailboxes(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    ids: &[&str],
    list: &str,
    emails: &mut HashMap<String, EmailState>,
) -> Result<(), sqlx::Error> {
    let mut query = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT mm.message_id, mm.mailbox_id FROM mailbox_messages mm
         JOIN mailboxes b ON b.id = mm.mailbox_id
         WHERE b.mail_account_id = ? AND mm.message_id IN ({list})"
    )))
    .bind(Text(mail_account_id));
    for id in ids {
        query = query.bind(*id);
    }
    for row in query.fetch_all(&mut *connection).await? {
        let msg_id: String = row.try_get(0)?;
        let mb_id: String = row.try_get(1)?;
        if let Some(email) = emails.get_mut(&msg_id) {
            email.mailboxes.insert(mb_id);
        }
    }
    Ok(())
}

async fn read_email_keywords(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    ids: &[&str],
    list: &str,
    emails: &mut HashMap<String, EmailState>,
) -> Result<(), sqlx::Error> {
    let mut query = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT mk.message_id, mk.keyword FROM message_keywords mk
         JOIN messages m ON m.id = mk.message_id
         WHERE m.mail_account_id = ? AND mk.message_id IN ({list})"
    )))
    .bind(Text(mail_account_id));
    for id in ids {
        query = query.bind(*id);
    }
    for row in query.fetch_all(&mut *connection).await? {
        let msg_id: String = row.try_get(0)?;
        let kw: String = row.try_get(1)?;
        if let Some(email) = emails.get_mut(&msg_id) {
            email.keywords.push(kw);
        }
    }
    Ok(())
}

fn plan_email_set(snapshot: &EmailSetSnapshot, request: &EmailSetRequest) -> EmailSetPlan {
    let destroy_set: HashSet<&str> = request.destroys.iter().map(String::as_str).collect();
    let mut plan = EmailSetPlan {
        updates: Vec::new(),
        destroys: Vec::new(),
        updated: Vec::new(),
        not_updated: Vec::new(),
        destroyed: Vec::new(),
        not_destroyed: Vec::new(),
        mailbox_counts: BTreeSet::new(),
        uid_bumps: HashMap::new(),
    };

    for update in &request.updates {
        if destroy_set.contains(update.id.as_str()) {
            plan.not_updated
                .push((update.id.clone(), EmailSetFailure::WillDestroy));
            continue;
        }
        let Some(current) = snapshot.emails.get(&update.id) else {
            plan.not_updated
                .push((update.id.clone(), EmailSetFailure::NotFound));
            continue;
        };
        match plan_one_email_update(current, &update.patch, &snapshot.mailbox_uid_next) {
            Ok(planned) => {
                for mb in &planned.added_mailboxes {
                    *plan.uid_bumps.entry(mb.clone()).or_insert(0) += 1;
                    plan.mailbox_counts.insert(mb.clone());
                }
                for mb in &planned.removed_mailboxes {
                    plan.mailbox_counts.insert(mb.clone());
                }
                let seen_changed = keyword_toggled(&planned, "$seen");
                if seen_changed {
                    for mb in &current.mailboxes {
                        if !planned.removed_mailboxes.contains(mb) {
                            plan.mailbox_counts.insert(mb.clone());
                        }
                    }
                }
                plan.updated.push(update.id.clone());
                plan.updates.push(PlannedEmailUpdate {
                    id: update.id.clone(),
                    ..planned
                });
            }
            Err(failure) => plan.not_updated.push((update.id.clone(), failure)),
        }
    }

    let mut seen_destroys = HashSet::new();
    for id in &request.destroys {
        if !seen_destroys.insert(id.clone()) {
            plan.not_destroyed
                .push((id.clone(), EmailSetFailure::NotFound));
            continue;
        }
        let Some(current) = snapshot.emails.get(id) else {
            plan.not_destroyed
                .push((id.clone(), EmailSetFailure::NotFound));
            continue;
        };
        for mb in &current.mailboxes {
            plan.mailbox_counts.insert(mb.clone());
        }
        plan.destroyed.push(id.clone());
        plan.destroys.push((id.clone(), current.thread_id.clone()));
    }

    plan
}

fn plan_one_email_update(
    current: &EmailState,
    patch: &EmailPatchInput,
    mailboxes: &HashMap<String, i64>,
) -> Result<PlannedEmailUpdate, EmailSetFailure> {
    let next_mailboxes = compute_next_mailboxes(&current.mailboxes, patch, mailboxes)?;
    let added_mailboxes: Vec<String> = next_mailboxes
        .iter()
        .filter(|mb| !current.mailboxes.contains(*mb))
        .cloned()
        .collect();
    let removed_mailboxes: Vec<String> = current
        .mailboxes
        .iter()
        .filter(|mb| !next_mailboxes.contains(*mb))
        .cloned()
        .collect();

    let next_keywords = compute_next_keywords(&current.keywords, patch);
    let added_keywords: Vec<String> = next_keywords
        .iter()
        .filter(|kw| {
            !current
                .keywords
                .iter()
                .any(|existing| existing.eq_ignore_ascii_case(kw))
        })
        .cloned()
        .collect();
    let removed_keywords: Vec<String> = current
        .keywords
        .iter()
        .filter(|kw| {
            !next_keywords
                .iter()
                .any(|target| target.eq_ignore_ascii_case(kw))
        })
        .cloned()
        .collect();

    Ok(PlannedEmailUpdate {
        id: String::new(),
        added_mailboxes,
        removed_mailboxes,
        added_keywords,
        removed_keywords,
    })
}

fn compute_next_mailboxes(
    current: &BTreeSet<String>,
    patch: &EmailPatchInput,
    known_mailboxes: &HashMap<String, i64>,
) -> Result<BTreeSet<String>, EmailSetFailure> {
    let mut next = match &patch.replace_mailboxes {
        Some(list) => list.iter().cloned().collect(),
        None => current.clone(),
    };
    for mb in &patch.remove_mailboxes {
        next.remove(mb);
    }
    for mb in &patch.add_mailboxes {
        next.insert(mb.clone());
    }
    if next.is_empty() {
        return Err(EmailSetFailure::EmptyMailboxes);
    }
    for mb in &next {
        if !known_mailboxes.contains_key(mb) {
            return Err(EmailSetFailure::UnknownMailbox(mb.clone()));
        }
    }
    Ok(next)
}

fn compute_next_keywords(current: &[String], patch: &EmailPatchInput) -> Vec<String> {
    let mut next: Vec<String> = match &patch.replace_keywords {
        Some(list) => list.clone(),
        None => current.to_vec(),
    };
    next.retain(|kw| {
        !patch
            .clear_keywords
            .iter()
            .any(|clear| clear.eq_ignore_ascii_case(kw))
    });
    for kw in &patch.set_keywords {
        if !next
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(kw))
        {
            next.push(kw.clone());
        }
    }
    next
}

fn keyword_toggled(update: &PlannedEmailUpdate, target: &str) -> bool {
    update
        .added_keywords
        .iter()
        .chain(&update.removed_keywords)
        .any(|kw| kw.eq_ignore_ascii_case(target))
}

async fn commit_email_set(
    connection: &mut SqliteConnection,
    snapshot: &EmailSetSnapshot,
    plan: EmailSetPlan,
    creates: &[ImportEmailInput],
    storage_limits: StorageLimits,
    now: i64,
) -> Result<Option<EmailSetResult>, sqlx::Error> {
    let mail_account_id = snapshot.counter.mail_account_id();
    snapshot
        .counter
        .write(connection, async |transaction, changes| {
            let drafts = plan_email_import(
                transaction,
                mail_account_id,
                &snapshot.mailbox_uid_next,
                creates,
                storage_limits,
                now,
            )
            .await?;
            if !plan.has_mutations() && drafts.created.is_empty() {
                let state = counter_u64(snapshot.counter.value())?;
                return Ok(Attempt::Abandon(plan.into_result(
                    state,
                    state,
                    Vec::new(),
                    drafts.not_created,
                )));
            }
            let mut uid_bumps = plan.uid_bumps.clone();
            for (mailbox, count) in &drafts.uid_bumps {
                *uid_bumps.entry(mailbox.clone()).or_default() += count;
            }
            if !bump_mailbox_uids(transaction, &snapshot.mailbox_uid_next, &uid_bumps).await? {
                return Ok(Attempt::Conflict);
            }

            let mut next_uid = snapshot.mailbox_uid_next.clone();
            for update in &plan.updates {
                apply_one_email_update(transaction, update, &mut next_uid, changes).await?;
            }
            let imported =
                apply_email_imports(transaction, &drafts, &mut next_uid, changes).await?;
            delete_messages(transaction, changes, &plan.destroys).await?;
            for mailbox_id in &plan.mailbox_counts {
                changes.record(DataType::Mailbox, mailbox_id.clone(), ChangeKind::Counts);
            }
            Ok(Attempt::Commit(plan.into_result(
                counter_u64(snapshot.counter.value())?,
                counter_u64(changes.number())?,
                imported,
                drafts.not_created,
            )))
        })
        .await
}

async fn apply_one_email_update(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    update: &PlannedEmailUpdate,
    next_uid: &mut HashMap<String, i64>,
    changes: &mut MailAccountChange,
) -> Result<(), sqlx::Error> {
    let mutated = !update.added_mailboxes.is_empty()
        || !update.removed_mailboxes.is_empty()
        || !update.added_keywords.is_empty()
        || !update.removed_keywords.is_empty();
    for mb in &update.removed_mailboxes {
        sqlx::query("DELETE FROM mailbox_messages WHERE mailbox_id = ? AND message_id = ?")
            .bind(mb)
            .bind(&update.id)
            .execute(&mut **transaction)
            .await?;
    }
    for mb in &update.added_mailboxes {
        let uid = next_uid
            .get_mut(mb)
            .expect("mailbox uid_next exists after snapshot check");
        let placement = Placement {
            mailbox_id: mb,
            uid: *uid,
            deleted: false,
        };
        place_message(transaction, changes, &update.id, placement).await?;
        *uid += 1;
    }
    for kw in &update.removed_keywords {
        sqlx::query("DELETE FROM message_keywords WHERE message_id = ? AND keyword = ?")
            .bind(&update.id)
            .bind(kw)
            .execute(&mut **transaction)
            .await?;
    }
    insert_keywords(transaction, &update.id, &update.added_keywords).await?;
    if mutated {
        changes.record(DataType::Email, update.id.clone(), ChangeKind::Updated);
    }
    Ok(())
}

// ============================================================================
// Email/import snapshot, planner and commit
// ============================================================================

struct ImportSnapshot {
    counter: ChangeCounter,
    mailbox_uid_next: HashMap<String, i64>,
}

struct PlannedImport<'a> {
    item: &'a ImportEmailInput,
    thread_id: ThreadId,
}

struct EmailImportPlan<'a> {
    created: Vec<PlannedImport<'a>>,
    not_created: Vec<(String, EmailImportFailure)>,
    uid_bumps: HashMap<String, usize>,
}

async fn read_import_snapshot(
    connection: &mut SqliteConnection,
    counter: ChangeCounter,
) -> Result<ImportSnapshot, sqlx::Error> {
    let mailbox_uid_next = read_mailbox_uid_next(connection, counter.mail_account_id()).await?;
    Ok(ImportSnapshot {
        counter,
        mailbox_uid_next,
    })
}

async fn plan_email_import<'a>(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    mailbox_uid_next: &HashMap<String, i64>,
    items: &'a [ImportEmailInput],
    storage_limits: StorageLimits,
    now: i64,
) -> Result<EmailImportPlan<'a>, sqlx::Error> {
    let mut plan = EmailImportPlan {
        created: Vec::new(),
        not_created: Vec::new(),
        uid_bumps: HashMap::new(),
    };
    let mut charge = StorageQuotaCharge::new(storage_limits, now, mail_account_id);
    // Tracks threads created earlier inside this same import call.
    let mut batch_keys: Vec<(String, String, ThreadId)> = Vec::new();

    for item in items {
        if let Some(missing) = item
            .mailbox_ids
            .iter()
            .find(|mb| !mailbox_uid_next.contains_key(*mb))
        {
            plan.not_created.push((
                item.creation_id.clone(),
                EmailImportFailure::UnknownMailbox(missing.clone()),
            ));
            continue;
        }
        if let Some(scope) = charge
            .add(
                connection,
                StorageAddition::Message {
                    object: &item.message.message_object,
                    size: item.message.size,
                },
            )
            .await?
        {
            plan.not_created.push((
                item.creation_id.clone(),
                EmailImportFailure::OverStorageQuota(scope),
            ));
            continue;
        }
        let subject_key = item.message.base_subject();
        let existing_in_batch = item.message.thread_keys().find_map(|key| {
            batch_keys
                .iter()
                .find(|(k, s, _)| k == key && s == &subject_key)
                .map(|(_, _, thread_id)| *thread_id)
        });
        let thread_id = match existing_in_batch {
            Some(thread_id) => thread_id,
            None => assign_thread(connection, mail_account_id, &item.message).await?,
        };
        for key in item.message.thread_keys() {
            batch_keys.push((key.to_owned(), subject_key.clone(), thread_id));
        }
        let unique_mailboxes: BTreeSet<&str> =
            item.mailbox_ids.iter().map(String::as_str).collect();
        for mb in unique_mailboxes {
            *plan.uid_bumps.entry(mb.to_owned()).or_insert(0) += 1;
        }
        plan.created.push(PlannedImport { item, thread_id });
    }

    Ok(plan)
}

async fn commit_email_import(
    connection: &mut SqliteConnection,
    snapshot: &ImportSnapshot,
    items: &[ImportEmailInput],
    storage_limits: StorageLimits,
    now: i64,
) -> Result<Option<EmailImportResult>, sqlx::Error> {
    let mail_account_id = snapshot.counter.mail_account_id();
    snapshot
        .counter
        .write(connection, async |transaction, changes| {
            let plan = plan_email_import(
                transaction,
                mail_account_id,
                &snapshot.mailbox_uid_next,
                items,
                storage_limits,
                now,
            )
            .await?;
            let old_state = counter_u64(snapshot.counter.value())?;
            if plan.created.is_empty() {
                return Ok(Attempt::Abandon(EmailImportResult {
                    old_state,
                    new_state: old_state,
                    created: Vec::new(),
                    not_created: plan.not_created,
                }));
            }
            if !bump_mailbox_uids(transaction, &snapshot.mailbox_uid_next, &plan.uid_bumps).await? {
                return Ok(Attempt::Conflict);
            }
            let mut next_uid = snapshot.mailbox_uid_next.clone();
            let created = apply_email_imports(transaction, &plan, &mut next_uid, changes).await?;
            Ok(Attempt::Commit(EmailImportResult {
                old_state,
                new_state: counter_u64(changes.number())?,
                created,
                not_created: plan.not_created,
            }))
        })
        .await
}

async fn apply_email_imports(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    plan: &EmailImportPlan<'_>,
    next_uid: &mut HashMap<String, i64>,
    changes: &mut MailAccountChange,
) -> Result<Vec<(String, ImportedEmail)>, sqlx::Error> {
    let mut created = Vec::with_capacity(plan.created.len());

    for entry in &plan.created {
        let item = entry.item;
        let unique_mailboxes: BTreeSet<&str> =
            item.mailbox_ids.iter().map(String::as_str).collect();
        let mut placements = Vec::with_capacity(unique_mailboxes.len());
        for mailbox_id in unique_mailboxes {
            let uid = next_uid
                .get_mut(mailbox_id)
                .expect("mailbox uid_next exists after snapshot check");
            placements.push(Placement {
                mailbox_id,
                uid: *uid,
                deleted: false,
            });
            *uid += 1;
        }
        insert_message(
            transaction,
            changes,
            &MessageInsert {
                message: &item.message,
                thread_id: entry.thread_id,
                fingerprint: None,
                keywords: &item.keywords,
                placements: &placements,
            },
        )
        .await?;
        created.push((
            item.creation_id.clone(),
            ImportedEmail {
                id: item.message.id,
                thread_id: entry.thread_id,
            },
        ));
    }

    Ok(created)
}

// ============================================================================
// Shared transaction helpers
// ============================================================================

async fn read_mailbox_uid_next(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
) -> Result<HashMap<String, i64>, sqlx::Error> {
    let rows = sqlx::query_as::<_, (String, i64)>(
        "SELECT id, uid_next FROM mailboxes WHERE mail_account_id = ?",
    )
    .bind(Text(mail_account_id))
    .fetch_all(&mut *connection)
    .await?;
    Ok(rows.into_iter().collect())
}

async fn bump_mailbox_uids(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    expected_uid_next: &HashMap<String, i64>,
    bumps: &HashMap<String, usize>,
) -> Result<bool, sqlx::Error> {
    for (mailbox_id, count) in bumps {
        let Some(&expected) = expected_uid_next.get(mailbox_id) else {
            return Ok(false);
        };
        let count = i64::try_from(*count).map_err(|error| sqlx::Error::Encode(Box::new(error)))?;
        if !reserve_uids(transaction, mailbox_id, expected, count).await? {
            return Ok(false);
        }
    }
    Ok(true)
}

async fn sync_subscription_row(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    name: &str,
    subscribed: bool,
) -> Result<(), sqlx::Error> {
    if subscribed {
        sqlx::query(
            "INSERT INTO subscriptions (mail_account_id, name) VALUES (?, ?)
             ON CONFLICT DO NOTHING",
        )
        .bind(Text(mail_account_id))
        .bind(name)
        .execute(&mut **transaction)
        .await?;
    } else {
        sqlx::query("DELETE FROM subscriptions WHERE mail_account_id = ? AND name = ?")
            .bind(Text(mail_account_id))
            .bind(name)
            .execute(&mut **transaction)
            .await?;
    }
    Ok(())
}

fn placeholders(count: usize) -> String {
    vec!["?"; count].join(", ")
}
