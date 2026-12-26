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
    mailbox_tree::{MailboxTree, NewMailbox, PlaceRefusal, insert_mailbox, store_place},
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

/// A JMAP blob upload to record. Its Message Object is already durable.
#[derive(Clone, Copy, Debug)]
pub struct NewUpload<'a> {
    /// The Message Object the blob is stored as.
    pub blob_id: &'a MessageObjectKey,
    /// Size of the blob in octets.
    pub size: u64,
    /// The media type the client gave.
    pub media_type: &'a str,
    /// When the client uploaded it, in seconds since the Unix epoch.
    pub uploaded_at: i64,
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
    /// Subscription state, if the client gave one. Otherwise the Mailbox takes the subscription
    /// waiting at its path, if any.
    pub is_subscribed: Option<bool>,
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

/// One Mailbox created by `Mailbox/set`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CreatedMailbox {
    /// Server-assigned ID.
    pub id: MailboxId,
    /// Whether the Mailbox is subscribed once the call is complete.
    pub is_subscribed: bool,
}

/// Outcome of `Mailbox/set`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MailboxSetResult {
    /// Change counter before the call.
    pub old_state: u64,
    /// Change counter after the call.
    pub new_state: u64,
    /// Created Mailboxes, keyed by creation ID.
    pub created: Vec<(String, CreatedMailbox)>,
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
    /// has a live reference. Its `uploaded_at` also expires the uploads that lapsed before it.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened, migrated or written, or if
    /// the upload exceeds the Instance's Storage Quota.
    pub async fn record_upload(
        &self,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
        upload: NewUpload<'_>,
        storage_limits: StorageLimits,
    ) -> Result<(), JmapWriteError> {
        let NewUpload {
            blob_id,
            size,
            media_type,
            uploaded_at,
        } = upload;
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
        .fetch_one(&mut *connection)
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
                    return Ok(Some(plan.into_result(state, state, &HashSet::new())));
                }
                Ok(commit_mailbox_set(connection, mail_account_id, &snapshot, plan).await?)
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

impl From<PlaceRefusal> for MailboxSetFailure {
    fn from(refusal: PlaceRefusal) -> Self {
        match refusal {
            PlaceRefusal::InboxStays => Self::Forbidden("INBOX cannot be renamed or moved".into()),
            PlaceRefusal::ParentNotFound => Self::InvalidParent("parentId not found".into()),
            PlaceRefusal::BelowItself => Self::InvalidParent("parentId creates a cycle".into()),
            PlaceRefusal::NameHasDelimiter => {
                Self::InvalidName("Mailbox name must not contain '/'".into())
            }
            PlaceRefusal::ReservedForInbox => {
                Self::InvalidName("INBOX is reserved at the top level".into())
            }
            PlaceRefusal::Taken => Self::DuplicateName,
        }
    }
}

/// What `Mailbox/set` checks of a Mailbox besides its place in the tree.
#[derive(Clone)]
struct MailboxState {
    role: Option<String>,
    has_emails: bool,
}

struct MailboxSnapshot {
    counter: ChangeCounter,
    last_uid_validity: i64,
    states: HashMap<MailboxId, MailboxState>,
    tree: MailboxTree,
}

/// A Mailbox to create, whose parent ID is resolved.
struct PlannedCreate {
    input: CreateMailboxInput,
    parent_id: Option<MailboxId>,
}

/// An update of a Mailbox that exists.
struct PlannedUpdate {
    id: MailboxId,
    input: UpdateMailboxInput,
}

struct MailboxSetPlan {
    /// The tree as the planned changes leave it.
    tree: MailboxTree,
    /// The states, as the planned changes leave them.
    states: HashMap<MailboxId, MailboxState>,
    creates: Vec<PlannedCreate>,
    updates: Vec<PlannedUpdate>,
    destroys: Vec<MailboxId>,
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

    /// Returns the subscriptions the client asked for.
    fn requested_subscriptions(&self) -> HashMap<MailboxId, bool> {
        let created = self
            .creates
            .iter()
            .filter_map(|create| Some((create.input.assigned_id, create.input.is_subscribed?)));
        let updated = self
            .updates
            .iter()
            .filter_map(|update| Some((update.id, update.input.is_subscribed?)));
        created.chain(updated).collect()
    }

    /// Reports the plan, given the Mailboxes that are subscribed after it.
    fn into_result(
        self,
        old_state: u64,
        new_state: u64,
        subscribed: &HashSet<MailboxId>,
    ) -> MailboxSetResult {
        let created = self
            .created
            .into_iter()
            .map(|(creation_id, id)| {
                let is_subscribed = subscribed.contains(&id);
                (creation_id, CreatedMailbox { id, is_subscribed })
            })
            .collect();
        MailboxSetResult {
            old_state,
            new_state,
            created,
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
    let rows = sqlx::query_as::<_, (Text<MailboxId>, Option<String>, bool)>(
        "SELECT b.id, b.role,
                EXISTS (SELECT 1 FROM mailbox_messages mm WHERE mm.mailbox_id = b.id)
         FROM mailboxes b WHERE b.mail_account_id = ?",
    )
    .bind(Text(mail_account_id))
    .fetch_all(&mut *connection)
    .await?;
    let states = rows
        .into_iter()
        .map(|(Text(id), role, has_emails)| (id, MailboxState { role, has_emails }))
        .collect();
    let tree = MailboxTree::read(connection, mail_account_id).await?;
    Ok(MailboxSnapshot {
        counter,
        last_uid_validity,
        states,
        tree,
    })
}

fn plan_mailbox_set(snapshot: &MailboxSnapshot, request: &MailboxSetRequest) -> MailboxSetPlan {
    let mut created_ids: HashMap<String, MailboxId> = HashMap::new();
    let mut plan = MailboxSetPlan {
        tree: snapshot.tree.clone(),
        states: snapshot.states.clone(),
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

    plan_mailbox_creates(&mut created_ids, &request.creates, &mut plan);
    let destroy_set: HashSet<&str> = request.destroys.iter().map(String::as_str).collect();
    for update in &request.updates {
        match plan_mailbox_update(&created_ids, &destroy_set, update, &mut plan) {
            Ok(id) => {
                plan.updates.push(PlannedUpdate {
                    id,
                    input: update.clone(),
                });
                plan.updated.push(update.id.clone());
            }
            Err(failure) => plan.not_updated.push((update.id.clone(), failure)),
        }
    }
    plan_mailbox_destroys(&request.destroys, &mut plan);
    plan
}

fn plan_mailbox_creates(
    created_ids: &mut HashMap<String, MailboxId>,
    creates: &[CreateMailboxInput],
    plan: &mut MailboxSetPlan,
) {
    let creation_set: HashSet<&str> = creates.iter().map(|c| c.creation_id.as_str()).collect();
    let mut failed_creations: HashSet<String> = HashSet::new();
    let mut pending: Vec<CreateMailboxInput> = creates.to_vec();

    loop {
        let mut next_pending = Vec::new();
        let mut progressed = false;
        for item in pending {
            let planned = match resolve_create_parent(
                item.parent_id.as_deref(),
                &creation_set,
                created_ids,
                &failed_creations,
            ) {
                CreateParent::Wait => {
                    next_pending.push(item);
                    continue;
                }
                CreateParent::Error(failure) => Err(failure),
                CreateParent::Ready(parent) => plan_mailbox_create(&item, parent, plan),
            };
            match planned {
                Ok(parent_id) => {
                    created_ids.insert(item.creation_id.clone(), item.assigned_id);
                    plan.created
                        .push((item.creation_id.clone(), item.assigned_id));
                    plan.creates.push(PlannedCreate {
                        input: item,
                        parent_id,
                    });
                }
                Err(failure) => {
                    failed_creations.insert(item.creation_id.clone());
                    plan.not_created.push((item.creation_id, failure));
                }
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

/// Reads a parent ID the client sent. No Mailbox has one that is not a Mailbox ID.
fn parse_parent(parent_id: &str) -> Result<MailboxId, PlaceRefusal> {
    parent_id
        .parse()
        .map_err(|_invalid_id| PlaceRefusal::ParentNotFound)
}

/// Plans a new Mailbox and returns its parent.
fn plan_mailbox_create(
    item: &CreateMailboxInput,
    parent: Result<Option<MailboxId>, PlaceRefusal>,
    plan: &mut MailboxSetPlan,
) -> Result<Option<MailboxId>, MailboxSetFailure> {
    let id = item.assigned_id;
    check_role_is_free(&plan.states, id, item.role.as_deref())?;
    let parent_id = parent?;
    plan.tree.place(id, parent_id, &item.name)?;
    plan.states.insert(
        id,
        MailboxState {
            role: item.role.clone(),
            has_emails: false,
        },
    );
    Ok(parent_id)
}

fn check_role_is_free(
    states: &HashMap<MailboxId, MailboxState>,
    id: MailboxId,
    role: Option<&str>,
) -> Result<(), MailboxSetFailure> {
    let taken = role.is_some()
        && states
            .iter()
            .any(|(other_id, other)| *other_id != id && other.role.as_deref() == role);
    if taken {
        Err(MailboxSetFailure::DuplicateRole)
    } else {
        Ok(())
    }
}

enum CreateParent {
    /// The parent, or the refusal to report once the checks before it pass.
    Ready(Result<Option<MailboxId>, PlaceRefusal>),
    Wait,
    Error(MailboxSetFailure),
}

/// Replaces a `#` reference to another creation. The tree checks that the parent exists.
fn resolve_create_parent(
    parent_id: Option<&str>,
    creation_set: &HashSet<&str>,
    created_ids: &HashMap<String, MailboxId>,
    failed_creations: &HashSet<String>,
) -> CreateParent {
    let Some(creation) = parent_id.and_then(|parent| parent.strip_prefix('#')) else {
        return CreateParent::Ready(parent_id.map(parse_parent).transpose());
    };
    if let Some(server_id) = created_ids.get(creation) {
        return CreateParent::Ready(Ok(Some(*server_id)));
    }
    if failed_creations.contains(creation) {
        return CreateParent::Error(MailboxSetFailure::InvalidParent(
            "parent Mailbox failed to create".into(),
        ));
    }
    if creation_set.contains(creation) {
        return CreateParent::Wait;
    }
    CreateParent::Error(PlaceRefusal::ParentNotFound.into())
}

fn plan_mailbox_update(
    created_ids: &HashMap<String, MailboxId>,
    destroy_set: &HashSet<&str>,
    update: &UpdateMailboxInput,
    plan: &mut MailboxSetPlan,
) -> Result<MailboxId, MailboxSetFailure> {
    if destroy_set.contains(update.id.as_str()) {
        return Err(MailboxSetFailure::WillDestroy);
    }
    let id: MailboxId = update
        .id
        .parse()
        .map_err(|_invalid_id| MailboxSetFailure::NotFound)?;
    let (Some(current), Some(state)) = (plan.tree.with_id(id), plan.states.get(&id).cloned())
    else {
        return Err(MailboxSetFailure::NotFound);
    };
    let name = update.name.clone().unwrap_or_else(|| current.name.clone());
    let parent = match &update.parent_id {
        None => Ok(current.parent_id),
        Some(None) => Ok(None),
        Some(Some(parent)) => match parent.strip_prefix('#') {
            Some(creation) => Ok(Some(
                *created_ids
                    .get(creation)
                    .ok_or(PlaceRefusal::ParentNotFound)?,
            )),
            None => parse_parent(parent).map(Some),
        },
    };
    let role = update.role.clone().unwrap_or_else(|| state.role.clone());
    let is_inbox = plan.tree.is_inbox(id);
    if is_inbox && role != state.role {
        return Err(MailboxSetFailure::CannotModifyInboxRole);
    }
    check_role_is_free(&plan.states, id, role.as_deref())?;
    let parent_id = match parent {
        // INBOX refuses every parent, so an unknown one is not the reason.
        Err(_) if is_inbox => return Err(PlaceRefusal::InboxStays.into()),
        parent => parent?,
    };
    plan.tree.place(id, parent_id, &name)?;
    plan.states.insert(id, MailboxState { role, ..state });
    Ok(id)
}

fn plan_mailbox_destroys(destroys: &[String], plan: &mut MailboxSetPlan) {
    let mut pending = Vec::new();
    let mut seen = HashSet::new();
    for id in destroys {
        match check_mailbox_destroy(id, &mut seen, plan) {
            Ok(id) => pending.push(id),
            Err(failure) => plan.not_destroyed.push((id.clone(), failure)),
        }
    }

    loop {
        let mut next_pending = Vec::new();
        let mut progressed = false;
        for id in pending {
            if plan.tree.has_children(id) {
                next_pending.push(id);
            } else {
                plan.tree.remove(id);
                plan.states.remove(&id);
                plan.destroyed.push(id.to_string());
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
            .push((id.to_string(), MailboxSetFailure::MailboxHasChild));
    }
}

/// Checks everything about a destroy but its children, which the same call may destroy too.
fn check_mailbox_destroy(
    id: &str,
    seen: &mut HashSet<MailboxId>,
    plan: &MailboxSetPlan,
) -> Result<MailboxId, MailboxSetFailure> {
    let id: MailboxId = id
        .parse()
        .map_err(|_invalid_id| MailboxSetFailure::NotFound)?;
    let state = plan.states.get(&id).ok_or(MailboxSetFailure::NotFound)?;
    if !seen.insert(id) {
        return Err(MailboxSetFailure::NotFound);
    }
    if plan.tree.is_inbox(id) {
        return Err(MailboxSetFailure::Forbidden(
            "INBOX cannot be destroyed".into(),
        ));
    }
    if state.has_emails && !plan.on_destroy_remove_emails {
        return Err(MailboxSetFailure::MailboxHasEmail);
    }
    Ok(id)
}

async fn commit_mailbox_set(
    connection: &mut SqliteConnection,
    mail_account_id: &MailAccountId,
    snapshot: &MailboxSnapshot,
    plan: MailboxSetPlan,
) -> Result<Option<MailboxSetResult>, sqlx::Error> {
    snapshot
        .counter
        .write(connection, async |transaction, changes| {
            let mut last_uid_validity = snapshot.last_uid_validity;
            if !apply_mailbox_creates(transaction, &plan.creates, &mut last_uid_validity, changes)
                .await?
            {
                return Ok(Attempt::Conflict);
            }
            apply_mailbox_updates(transaction, mail_account_id, &plan, changes).await?;
            apply_mailbox_destroys(
                transaction,
                mail_account_id,
                &plan.destroys,
                plan.on_destroy_remove_emails,
                changes,
            )
            .await?;
            let subscribed = snapshot
                .tree
                .settle_subscriptions(
                    transaction,
                    changes,
                    &plan.tree,
                    &plan.requested_subscriptions(),
                )
                .await?;
            Ok(Attempt::Commit(plan.into_result(
                counter_u64(snapshot.counter.value())?,
                counter_u64(changes.number())?,
                &subscribed,
            )))
        })
        .await
}

async fn apply_mailbox_creates(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    creates: &[PlannedCreate],
    last_uid_validity: &mut i64,
    changes: &mut MailAccountChange,
) -> Result<bool, sqlx::Error> {
    for PlannedCreate { input, parent_id } in creates {
        let new = NewMailbox {
            id: input.assigned_id,
            name: &input.name,
            parent_id: *parent_id,
            role: input.role.as_deref(),
            sort_order: input.sort_order,
        };
        if !insert_mailbox(transaction, changes, last_uid_validity, &new).await? {
            return Ok(false);
        }
    }
    Ok(true)
}

async fn apply_mailbox_updates(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    plan: &MailboxSetPlan,
    changes: &mut MailAccountChange,
) -> Result<(), sqlx::Error> {
    for update in &plan.updates {
        if let Some(mailbox) = plan.tree.with_id(update.id) {
            store_place(transaction, changes, mailbox).await?;
        }
        apply_mailbox_role_and_order(transaction, mail_account_id, update).await?;
    }
    Ok(())
}

async fn apply_mailbox_role_and_order(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    PlannedUpdate { id, input }: &PlannedUpdate,
) -> Result<(), sqlx::Error> {
    if let Some(role) = &input.role {
        sqlx::query("UPDATE mailboxes SET role = ? WHERE id = ? AND mail_account_id = ?")
            .bind(role.as_deref())
            .bind(Text(id))
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    if let Some(sort_order) = input.sort_order {
        sqlx::query("UPDATE mailboxes SET sort_order = ? WHERE id = ? AND mail_account_id = ?")
            .bind(sort_order)
            .bind(Text(id))
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
    }
    Ok(())
}

async fn apply_mailbox_destroys(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    mail_account_id: &MailAccountId,
    destroys: &[MailboxId],
    on_destroy_remove_emails: bool,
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
            .bind(Text(mailbox_id))
            .bind(Text(mail_account_id))
            .fetch_all(&mut **transaction)
            .await?;
            affected_emails.extend(rows);
            sqlx::query("DELETE FROM mailbox_messages WHERE mailbox_id = ?")
                .bind(Text(mailbox_id))
                .execute(&mut **transaction)
                .await?;
        }
    }
    for mailbox_id in destroys {
        sqlx::query("DELETE FROM mailboxes WHERE id = ? AND mail_account_id = ?")
            .bind(Text(mailbox_id))
            .bind(Text(mail_account_id))
            .execute(&mut **transaction)
            .await?;
        changes.record(DataType::Mailbox, mailbox_id, ChangeKind::Destroyed);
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

fn placeholders(count: usize) -> String {
    vec!["?"; count].join(", ")
}
