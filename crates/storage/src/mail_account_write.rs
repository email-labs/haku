//! The atomic write to one Mail Account, guarded by its Change Counter.
//!
//! Every write to a Mail Account's mail moves its Change Counter by one and
//! logs what changed at the new number, in one batch that fails if another
//! write moved the counter first ([ADR 0011]). A write path describes only its
//! mutation; this module reads the counter, begins the transaction, guards and
//! advances the counter, collects the change log, commits, and retries on
//! conflict.
//!
//! [ADR 0011]: ../../../docs/adr/0011-one-change-counter-per-mail-account.md

use std::{collections::BTreeMap, fmt::Display, ops::ControlFlow};

use sqlx::{Connection, Sqlite, SqliteConnection, Transaction, types::Text};

use crate::DataType;
use haku_id::MailAccountId;

/// How many times a write rereads and retries after another write moved the Change Counter.
///
/// Each conflict means another write to the same Mail Account committed, so
/// this bounds the writes one operation can lose to during a burst.
const MAX_WRITE_ATTEMPTS: usize = 64;

/// A write lost to other writes on every attempt.
///
/// It is transient: the same write can succeed once the burst of other writes
/// to the Mail Account ends. Public error types keep it as their source.
#[derive(Debug, thiserror::Error)]
#[error("{operation} kept conflicting with other writes")]
pub(crate) struct WriteConflict {
    operation: &'static str,
}

/// Runs attempts on one Mail Account until one finishes or its Change Counter keeps moving under them.
///
/// Each attempt starts with a fresh read of the Change Counter, `None` when
/// the Mail Account does not exist, which it reads its other state against and
/// writes through with [`ChangeCounter::write`]. The counter is read before
/// anything else, so the guard on it also covers every later read. An attempt
/// returns `None` when another write committed first, and a fresh attempt then
/// runs with fresh reads.
///
/// This is the entry point for a write to a known Mail Account. Delivery,
/// which finds its Mail Account by address within each attempt, reads the
/// counter itself with [`ChangeCounter::read`] and retries with
/// [`retry_conflicts`]; a write under a held write lock uses
/// [`MailAccountChange::begin_locked`] and needs no snapshot.
pub(crate) async fn write_mail_account<T, E, A>(
    connection: &mut SqliteConnection,
    operation: &'static str,
    mail_account_id: &MailAccountId,
    mut attempt: impl FnMut() -> A,
) -> Result<T, E>
where
    A: AsyncFnOnce(&mut SqliteConnection, Option<ChangeCounter>) -> Result<Option<T>, E>,
    E: From<WriteConflict> + From<sqlx::Error>,
{
    retry_conflicts(connection, operation, || {
        let attempt = attempt();
        async move |connection: &mut SqliteConnection| {
            let counter = ChangeCounter::read(connection, mail_account_id).await?;
            attempt(connection, counter).await
        }
    })
    .await
}

/// Runs attempts from `attempt` until one finishes or the Change Counter keeps moving under them.
///
/// Each attempt reads what it needs and writes; it returns `None` when another
/// write committed first, and a fresh attempt then runs with fresh reads.
/// `attempt` makes a new one-shot attempt each time, which keeps the
/// operation's future `Send`; a reusable `AsyncFnMut` would not be. Prefer
/// [`write_mail_account`], which also reads the Change Counter.
pub(crate) async fn retry_conflicts<T, E, A>(
    connection: &mut SqliteConnection,
    operation: &'static str,
    mut attempt: impl FnMut() -> A,
) -> Result<T, E>
where
    A: AsyncFnOnce(&mut SqliteConnection) -> Result<Option<T>, E>,
    E: From<WriteConflict>,
{
    for _ in 0..MAX_WRITE_ATTEMPTS {
        if let Some(done) = attempt()(connection).await? {
            return Ok(done);
        }
    }
    Err(WriteConflict { operation }.into())
}

/// What a mutation asks of its batch.
#[derive(Debug)]
pub(crate) enum Attempt<T> {
    /// Commit the batch and return the value.
    Commit(T),
    /// Roll the batch back and return the value; nothing was changed.
    Abandon(T),
    /// Roll the batch back because a read it relied on no longer holds.
    Conflict,
}

/// A Mail Account's Change Counter as one attempt read it, which its write is guarded by.
#[derive(Debug)]
pub(crate) struct ChangeCounter {
    mail_account_id: MailAccountId,
    value: i64,
}

impl ChangeCounter {
    /// Reads the Change Counter; `None` when the Mail Account does not exist.
    pub(crate) async fn read(
        connection: &mut SqliteConnection,
        mail_account_id: &MailAccountId,
    ) -> Result<Option<Self>, sqlx::Error> {
        let value =
            sqlx::query_scalar::<_, i64>("SELECT change_counter FROM mail_accounts WHERE id = ?")
                .bind(Text(mail_account_id))
                .fetch_optional(connection)
                .await?;
        Ok(value.map(|value| Self {
            mail_account_id: *mail_account_id,
            value,
        }))
    }

    /// The counter as read: the Mail Account's current state.
    pub(crate) fn value(&self) -> i64 {
        self.value
    }

    /// The Mail Account the counter belongs to.
    pub(crate) fn mail_account_id(&self) -> &MailAccountId {
        &self.mail_account_id
    }

    /// Writes one batch at the Mail Account's next change, if the Change Counter has not moved.
    ///
    /// Returns `None`, with nothing written, when another write moved the
    /// counter or `mutate` reported a conflict.
    pub(crate) async fn write<T>(
        &self,
        connection: &mut SqliteConnection,
        mutate: impl AsyncFnOnce(
            &mut Transaction<'_, Sqlite>,
            &mut MailAccountChange,
        ) -> Result<Attempt<T>, sqlx::Error>,
    ) -> Result<Option<T>, sqlx::Error> {
        self.write_unless(
            connection,
            async |_transaction| Ok(ControlFlow::Continue(())),
            async |transaction, change, ()| mutate(transaction, change).await,
        )
        .await
    }

    /// Like [`Self::write`], but `check` runs first within the batch and can end it unchanged.
    ///
    /// When `check` breaks with a value, the batch ends before the Change
    /// Counter is guarded, so a write with nothing to do neither conflicts nor
    /// retries. Otherwise what it continues with is passed to `mutate`.
    pub(crate) async fn write_unless<T, P>(
        &self,
        connection: &mut SqliteConnection,
        check: impl AsyncFnOnce(&mut Transaction<'_, Sqlite>) -> Result<ControlFlow<T, P>, sqlx::Error>,
        mutate: impl AsyncFnOnce(
            &mut Transaction<'_, Sqlite>,
            &mut MailAccountChange,
            P,
        ) -> Result<Attempt<T>, sqlx::Error>,
    ) -> Result<Option<T>, sqlx::Error> {
        let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
        let checked = match check(&mut transaction).await? {
            ControlFlow::Break(value) => {
                transaction.commit().await?;
                return Ok(Some(value));
            }
            ControlFlow::Continue(checked) => checked,
        };
        let Some(mut change) = self.begin(&mut transaction).await? else {
            transaction.rollback().await?;
            return Ok(None);
        };
        match mutate(&mut transaction, &mut change, checked).await? {
            Attempt::Commit(value) => {
                change.finish(&mut transaction).await?;
                transaction.commit().await?;
                Ok(Some(value))
            }
            Attempt::Abandon(value) => {
                transaction.rollback().await?;
                Ok(Some(value))
            }
            Attempt::Conflict => {
                transaction.rollback().await?;
                Ok(None)
            }
        }
    }

    /// Advances the Change Counter within `transaction` if it has not moved since it was read.
    ///
    /// Returns `None` when another write moved it; the caller then rolls back.
    pub(crate) async fn begin(
        &self,
        transaction: &mut Transaction<'_, Sqlite>,
    ) -> Result<Option<MailAccountChange>, sqlx::Error> {
        let advanced = sqlx::query(
            "UPDATE mail_accounts SET change_counter = change_counter + 1
             WHERE id = ? AND change_counter = ?",
        )
        .bind(Text(self.mail_account_id))
        .bind(self.value)
        .execute(&mut **transaction)
        .await?;
        Ok((advanced.rows_affected() == 1)
            .then(|| MailAccountChange::at(&self.mail_account_id, self.value + 1)))
    }
}

/// What kind of change a change log row records.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum ChangeKind {
    Created,
    Updated,
    Counts,
    Destroyed,
}

impl ChangeKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Created => "created",
            Self::Updated => "updated",
            Self::Counts => "counts",
            Self::Destroyed => "destroyed",
        }
    }
}

fn data_type_rank(data_type: DataType) -> u8 {
    match data_type {
        DataType::Email => 0,
        DataType::Thread => 1,
        DataType::Mailbox => 2,
        DataType::EmailSubmission => 3,
    }
}

/// One change to a Mail Account: its number and the change log entries collected for it.
#[derive(Debug)]
pub(crate) struct MailAccountChange {
    mail_account_id: MailAccountId,
    number: i64,
    entries: BTreeMap<(u8, String), (DataType, String, ChangeKind)>,
}

impl MailAccountChange {
    /// Advances the Change Counter within `transaction`, which has held the write lock since it began.
    ///
    /// Every read in such a transaction sees the latest state, so no guard is
    /// needed and the change cannot conflict. A write that must commit with
    /// other rows, such as a Submission with its Outbox rows, uses this.
    ///
    /// # Errors
    ///
    /// Returns `sqlx::Error::RowNotFound` when the Mail Account does not exist.
    pub(crate) async fn begin_locked(
        transaction: &mut Transaction<'_, Sqlite>,
        mail_account_id: &MailAccountId,
    ) -> Result<Self, sqlx::Error> {
        let number: i64 = sqlx::query_scalar(
            "UPDATE mail_accounts SET change_counter = change_counter + 1
             WHERE id = ? RETURNING change_counter",
        )
        .bind(Text(mail_account_id))
        .fetch_one(&mut **transaction)
        .await?;
        Ok(Self::at(mail_account_id, number))
    }

    fn at(mail_account_id: &MailAccountId, number: i64) -> Self {
        Self {
            mail_account_id: *mail_account_id,
            number,
            entries: BTreeMap::new(),
        }
    }

    /// The Mail Account this change belongs to.
    pub(crate) fn mail_account_id(&self) -> &MailAccountId {
        &self.mail_account_id
    }

    /// The change number this batch writes at.
    pub(crate) fn number(&self) -> i64 {
        self.number
    }

    /// Logs a change to one entity, merging with an earlier entry for it in this batch.
    ///
    /// `Counts` gives way to any other kind and `Destroyed` overrides every
    /// kind; otherwise the first kind recorded stays.
    pub(crate) fn record(
        &mut self,
        data_type: DataType,
        entity_id: impl Display,
        kind: ChangeKind,
    ) {
        let entity_id = entity_id.to_string();
        let key = (data_type_rank(data_type), entity_id.clone());
        match self.entries.get_mut(&key) {
            Some((_, _, existing)) => {
                if *existing == ChangeKind::Counts || kind == ChangeKind::Destroyed {
                    *existing = kind;
                }
            }
            None => {
                self.entries.insert(key, (data_type, entity_id, kind));
            }
        }
    }

    /// Writes the collected change log entries within `transaction`.
    pub(crate) async fn finish(
        self,
        transaction: &mut Transaction<'_, Sqlite>,
    ) -> Result<(), sqlx::Error> {
        for (data_type, entity_id, kind) in self.entries.values() {
            sqlx::query(
                "INSERT INTO changes (mail_account_id, change, data_type, entity_id, kind)
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(Text(self.mail_account_id))
            .bind(self.number)
            .bind(data_type.as_str())
            .bind(entity_id)
            .bind(kind.as_str())
            .execute(&mut **transaction)
            .await?;
        }
        Ok(())
    }
}

/// Reads a counter or size that the schema keeps at zero or more.
pub(crate) fn counter_u64(value: i64) -> Result<u64, sqlx::Error> {
    u64::try_from(value).map_err(|error| sqlx::Error::Decode(Box::new(error)))
}
