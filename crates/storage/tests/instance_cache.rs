//! Exercise WAL mode, bounded per-Instance SQLite pool caching, eviction, deletion, and concurrent writes.

use std::{
    collections::BTreeSet,
    num::NonZeroUsize,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use haku_core::{email_address::EmailAddress, message::ImapMetadata, storage_quota::StorageLimits};
use haku_id::{InstanceId, MessageId, SubmissionId};
use haku_storage::{
    DeliveryFingerprint, ExistingPassword, InstanceDatabases, MessageDelivery, NewMessage,
};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address(local: &str) -> EmailAddress {
    format!("{local}@example.test")
        .parse()
        .expect("test address is valid")
}

async fn provision(
    databases: &InstanceDatabases,
    id: InstanceId,
    local: &str,
) -> Result<bool, haku_storage::CreateMailAccountError> {
    Ok(databases
        .provision_mail_account(id, None, &address(local), "hash", ExistingPassword::Keep)
        .await?
        .created)
}

fn delivery(id: u128) -> MessageDelivery {
    let header_id = format!("<{id}@example.test>");
    MessageDelivery {
        message: NewMessage {
            id: MessageId::from_u128(id),
            message_object: "a".repeat(64).parse().expect("test key is valid"),
            imap_metadata: ImapMetadata::default(),
            size: 128,
            received_at: 1_700_000_000,
            subject: Some(format!("Subject {id}")),
            header_message_id: Some(header_id.clone()),
            references: Vec::new(),
            headers: Vec::new(),
            sent_date: None,
        },
        fingerprint: DeliveryFingerprint::of(header_id.as_bytes()),
    }
}

#[tokio::test]
async fn opened_instance_database_uses_wal_journal_mode() -> TestResult {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let id = instance(1);

    assert!(
        databases
            .provision_mail_account(id, None, &address("alice"), "hash", ExistingPassword::Keep)
            .await?
            .created
    );

    let options =
        SqliteConnectOptions::new().filename(directory.path().join(format!("{id}.sqlite3")));
    let mut connection = SqliteConnection::connect_with(&options).await?;
    let journal_mode: String = sqlx::query_scalar("PRAGMA journal_mode")
        .fetch_one(&mut connection)
        .await?;
    assert_eq!(journal_mode.to_ascii_lowercase(), "wal");
    Ok(())
}

#[tokio::test]
async fn repeated_operations_reuse_cache_and_evict_least_recently_used_instances() -> TestResult {
    let directory = tempfile::tempdir()?;
    let capacity = NonZeroUsize::new(2).expect("2 is non-zero");
    let databases = InstanceDatabases::with_cache_limits(
        directory.path().to_owned(),
        capacity,
        Duration::from_mins(1),
    );
    let first = instance(1);
    let second = instance(2);
    let third = instance(3);
    let fourth = instance(4);

    assert!(provision(&databases, first, "first").await?);
    assert!(
        databases
            .deliver_message(
                first,
                &address("first"),
                &delivery(1),
                StorageLimits::default()
            )
            .await?
            .is_some()
    );
    assert!(
        databases
            .mail_account_exists(first, &address("first"))
            .await?
    );
    assert_eq!(databases.cached_instance_count(), 1);

    assert!(provision(&databases, second, "second").await?);
    assert_eq!(databases.cached_instance_count(), 2);

    // Touch `first` so `second` becomes least-recently-used.
    assert!(
        databases
            .mail_account_exists(first, &address("first"))
            .await?
    );

    // Opening `third` and `fourth` must keep the cache bounded at capacity.
    assert!(provision(&databases, third, "third").await?);
    assert_eq!(databases.cached_instance_count(), 2);

    assert!(provision(&databases, fourth, "fourth").await?);
    assert_eq!(databases.cached_instance_count(), 2);

    // Evicted Instances reopen cleanly with their data intact and strictly isolated.
    assert!(
        databases
            .mail_account_exists(first, &address("first"))
            .await?
    );
    assert!(
        !databases
            .mail_account_exists(first, &address("second"))
            .await?
    );
    assert!(
        databases
            .mail_account_exists(second, &address("second"))
            .await?
    );
    assert!(
        !databases
            .mail_account_exists(second, &address("first"))
            .await?
    );
    assert_eq!(databases.cached_instance_count(), 2);

    let delivered = databases
        .deliver_message(
            first,
            &address("first"),
            &delivery(2),
            StorageLimits::default(),
        )
        .await?
        .ok_or("first mail account still exists after reopen")?;
    assert_eq!(delivered.uid.get(), 2);
    Ok(())
}

#[tokio::test]
async fn idle_instances_are_evicted_after_timeout_and_reopen_cleanly() -> TestResult {
    let directory = tempfile::tempdir()?;
    let capacity = NonZeroUsize::new(4).expect("test cache capacity 4 is non-zero");
    let idle_timeout = Duration::from_secs(30);
    let now = Arc::new(Mutex::new(Instant::now()));
    let clock = {
        let now = Arc::clone(&now);
        move || *now.lock().expect("test clock mutex is never poisoned")
    };
    let databases = InstanceDatabases::with_cache_limits_and_clock(
        directory.path().to_owned(),
        capacity,
        idle_timeout,
        clock,
    );
    let first = instance(10);
    let second = instance(11);

    databases
        .provision_mail_account(
            first,
            None,
            &address("first"),
            "hash",
            ExistingPassword::Keep,
        )
        .await?;
    databases
        .provision_mail_account(
            second,
            None,
            &address("second"),
            "hash",
            ExistingPassword::Keep,
        )
        .await?;
    assert_eq!(databases.cached_instance_count(), 2);

    *now.lock().expect("test clock mutex is never poisoned") += Duration::from_secs(31);
    assert_eq!(databases.evict_idle().await, 2);
    assert_eq!(databases.cached_instance_count(), 0);

    // Lazy idle eviction also drops expired entries when another Instance is opened.
    assert!(
        databases
            .mail_account_exists(first, &address("first"))
            .await?
    );
    assert_eq!(databases.cached_instance_count(), 1);
    *now.lock().expect("test clock mutex is never poisoned") += Duration::from_secs(31);
    assert!(
        databases
            .mail_account_exists(second, &address("second"))
            .await?
    );
    assert_eq!(databases.cached_instance_count(), 1);
    assert!(
        databases
            .mail_account_exists(first, &address("first"))
            .await?
    );
    Ok(())
}

#[tokio::test]
async fn deleting_an_instance_evicts_its_pool_and_removes_its_files() -> TestResult {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let removed = instance(20);
    let kept = instance(21);

    databases
        .provision_mail_account(
            removed,
            None,
            &address("gone"),
            "hash",
            ExistingPassword::Keep,
        )
        .await?;
    databases
        .provision_mail_account(kept, None, &address("stay"), "hash", ExistingPassword::Keep)
        .await?;
    assert_eq!(databases.cached_instance_count(), 2);

    databases.delete_instance(removed).await?;
    assert_eq!(databases.cached_instance_count(), 1);
    // Repeating deletion is idempotent.
    databases.delete_instance(removed).await?;
    assert_eq!(databases.cached_instance_count(), 1);

    for suffix in ["sqlite3", "sqlite3-journal", "sqlite3-wal", "sqlite3-shm"] {
        assert!(
            !tokio::fs::try_exists(directory.path().join(format!("{removed}.{suffix}"))).await?,
            "sidecar {suffix} should be removed with the Instance Database"
        );
    }
    assert_eq!(databases.instance_ids().await?, vec![kept]);

    // Reads and writes for a deleted Instance fail rather than hitting a lingering pool or
    // recreating the database.
    let submission = SubmissionId::from_u128(1);
    assert!(
        databases
            .submission_status(removed, submission)
            .await
            .is_err()
    );
    assert!(
        databases
            .provision_mail_account(
                removed,
                None,
                &address("fresh"),
                "hash",
                ExistingPassword::Keep
            )
            .await
            .is_err()
    );
    assert_eq!(databases.cached_instance_count(), 1);
    assert!(
        databases
            .mail_account_exists(kept, &address("stay"))
            .await?
    );
    Ok(())
}

#[tokio::test]
async fn external_deletion_evicts_the_stale_cached_pool() -> TestResult {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let id = instance(30);

    databases
        .provision_mail_account(id, None, &address("before"), "hash", ExistingPassword::Keep)
        .await?;
    assert_eq!(databases.cached_instance_count(), 1);

    for suffix in ["sqlite3", "sqlite3-wal", "sqlite3-shm"] {
        let path = directory.path().join(format!("{id}.{suffix}"));
        if let Err(error) = tokio::fs::remove_file(&path).await
            && error.kind() != std::io::ErrorKind::NotFound
        {
            return Err(error.into());
        }
    }

    let submission = SubmissionId::from_u128(2);
    assert!(databases.submission_status(id, submission).await.is_err());
    assert_eq!(databases.cached_instance_count(), 0);

    assert!(
        databases
            .provision_mail_account(id, None, &address("after"), "hash", ExistingPassword::Keep)
            .await?
            .created
    );
    assert!(
        !databases
            .mail_account_exists(id, &address("before"))
            .await?
    );
    assert!(databases.mail_account_exists(id, &address("after")).await?);
    Ok(())
}

#[tokio::test]
async fn external_deletion_marker_evicts_cached_pool_and_removes_database_files() -> TestResult {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let id = instance(31);

    databases
        .provision_mail_account(id, None, &address("marked"), "hash", ExistingPassword::Keep)
        .await?;
    assert_eq!(databases.cached_instance_count(), 1);
    assert!(tokio::fs::try_exists(directory.path().join(format!("{id}.sqlite3"))).await?);

    // Simulate another process writing the deletion marker before the SQLite files are removed.
    tokio::fs::write(directory.path().join(format!("{id}.deleted")), b"").await?;

    assert!(
        databases
            .mail_account_exists(id, &address("marked"))
            .await
            .is_err()
    );
    assert_eq!(databases.cached_instance_count(), 0);
    for suffix in ["sqlite3", "sqlite3-journal", "sqlite3-wal", "sqlite3-shm"] {
        assert!(
            !tokio::fs::try_exists(directory.path().join(format!("{id}.{suffix}"))).await?,
            "database file {suffix} should be removed once the deletion marker is observed"
        );
    }
    assert!(
        databases
            .provision_mail_account(id, None, &address("again"), "hash", ExistingPassword::Keep)
            .await
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn concurrent_multi_writer_deliveries_succeed_with_change_counter_retries() -> TestResult {
    const WRITERS: u128 = 40;
    const READERS: usize = 12;

    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let id = instance(40);
    let recipient = address("busy");
    databases
        .provision_mail_account(id, None, &recipient, "hash", ExistingPassword::Keep)
        .await?;

    let writers: Vec<_> = (1..=WRITERS)
        .map(|message_id| {
            let databases = databases.clone();
            let recipient = recipient.clone();
            tokio::spawn(async move {
                databases
                    .deliver_message(
                        id,
                        &recipient,
                        &delivery(message_id),
                        StorageLimits::default(),
                    )
                    .await
            })
        })
        .collect();
    let readers: Vec<_> = (0..READERS)
        .map(|_| {
            let databases = databases.clone();
            let recipient = recipient.clone();
            tokio::spawn(async move { databases.mail_account_exists(id, &recipient).await })
        })
        .collect();

    let mut uids = BTreeSet::new();
    let mut changes = BTreeSet::new();
    for writer in writers {
        let stored = writer.await??.ok_or("mail account exists")?;
        uids.insert(stored.uid.get());
        changes.insert(stored.change);
    }
    for reader in readers {
        assert!(reader.await??);
    }

    let expected = 1..=u32::try_from(WRITERS)?;
    assert_eq!(uids, expected.clone().collect());
    assert_eq!(changes, expected.map(u64::from).collect());
    assert_eq!(databases.cached_instance_count(), 1);
    Ok(())
}
