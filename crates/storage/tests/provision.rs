//! Exercise provisioning against real SQLite files.

use std::collections::BTreeMap;

use haku_id::{InstanceId, MailAccountId};
use haku_storage::InstanceDatabases;
use sqlx::SqlitePool;

#[tokio::test]
async fn concurrent_first_writes_migrate_once_and_keep_the_first_credential()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let instance = InstanceId::from_u128(1);
    let address = "mail@example.test".parse()?;

    let (first, second) = tokio::join!(
        databases.provision_mail_account(
            instance,
            None,
            &address,
            "first",
            haku_storage::ExistingPassword::Keep
        ),
        databases.provision_mail_account(
            instance,
            None,
            &address,
            "second",
            haku_storage::ExistingPassword::Keep
        ),
    );

    let first = first?.created;
    assert_ne!(first, second?.created);
    assert!(
        !databases
            .provision_mail_account(
                instance,
                None,
                &address,
                "retry",
                haku_storage::ExistingPassword::Keep
            )
            .await?
            .created
    );

    let file = directory.path().join(format!("{instance}.sqlite3"));
    let database = SqlitePool::connect(&format!("sqlite://{}", file.display())).await?;
    let hashes = sqlx::query_scalar::<_, String>("SELECT password_hash FROM mail_accounts")
        .fetch_all(&database)
        .await?;
    assert_eq!(hashes, [if first { "first" } else { "second" }]);

    let other_instance = InstanceId::from_u128(2);
    assert!(
        databases
            .provision_mail_account(
                other_instance,
                None,
                &address,
                "other",
                haku_storage::ExistingPassword::Keep
            )
            .await?
            .created
    );
    Ok(())
}

#[tokio::test]
async fn provision_uses_supplied_id_and_replaces_password_only_when_requested()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let instance = InstanceId::from_u128(10);
    let address = "alice@example.test".parse()?;
    let assigned = MailAccountId::generate();

    let first = databases
        .provision_mail_account(
            instance,
            Some(assigned),
            &address,
            "hash-1",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    assert!(first.created);
    assert_eq!(first.id, assigned);

    let retry = databases
        .provision_mail_account(
            instance,
            Some(MailAccountId::generate()),
            &address,
            "hash-2",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    assert!(!retry.created);
    assert_eq!(retry.id, assigned);

    let file = directory.path().join(format!("{instance}.sqlite3"));
    let database = SqlitePool::connect(&format!("sqlite://{}", file.display())).await?;
    let hash = sqlx::query_scalar::<_, String>("SELECT password_hash FROM mail_accounts")
        .fetch_one(&database)
        .await?;
    assert_eq!(hash, "hash-1");

    let replaced = databases
        .provision_mail_account(
            instance,
            Some(MailAccountId::generate()),
            &address,
            "hash-3",
            haku_storage::ExistingPassword::Replace,
        )
        .await?;
    assert!(!replaced.created);
    assert_eq!(replaced.id, assigned);
    let hash = sqlx::query_scalar::<_, String>("SELECT password_hash FROM mail_accounts")
        .fetch_one(&database)
        .await?;
    assert_eq!(hash, "hash-3");
    Ok(())
}

#[tokio::test]
async fn a_repeated_removal_keeps_a_new_mail_account_at_the_same_address()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let instance = InstanceId::from_u128(12);
    let address = "alice@example.test".parse()?;
    let old = databases
        .provision_mail_account(
            instance,
            None,
            &address,
            "hash-1",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    assert!(databases.remove_mail_account(instance, old.id).await?);
    let new = databases
        .provision_mail_account(
            instance,
            None,
            &address,
            "hash-2",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    assert_ne!(new.id, old.id);

    assert!(!databases.remove_mail_account(instance, old.id).await?);
    assert!(databases.mail_account_exists(instance, &address).await?);
    Ok(())
}

#[tokio::test]
async fn batch_storage_usage_reads_existing_mail_accounts_in_one_call()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let instance = InstanceId::from_u128(11);
    let alice = "alice@example.test".parse()?;
    let bob = "bob@example.test".parse()?;
    let missing = "missing@example.test".parse()?;

    assert!(
        databases
            .mail_accounts_storage_usage(instance, &[])
            .await?
            .is_empty()
    );
    databases
        .provision_mail_account(
            instance,
            None,
            &alice,
            "h1",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    databases
        .provision_mail_account(
            instance,
            None,
            &bob,
            "h2",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;

    let file = directory.path().join(format!("{instance}.sqlite3"));
    let database = SqlitePool::connect(&format!("sqlite://{}", file.display())).await?;
    sqlx::query("UPDATE mail_accounts SET storage_usage = 1234 WHERE address = ?")
        .bind("alice@example.test")
        .execute(&database)
        .await?;

    let usage = databases
        .mail_accounts_storage_usage(instance, &[alice, bob, missing])
        .await?;
    assert_eq!(
        usage,
        BTreeMap::from([
            ("alice@example.test".to_owned(), 1234),
            ("bob@example.test".to_owned(), 0),
        ])
    );
    Ok(())
}

#[tokio::test]
async fn reset_mail_account_password_updates_only_password_hash()
-> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let instance = InstanceId::from_u128(12);
    let address = "alice@example.test".parse()?;
    let removed = databases
        .provision_mail_account(
            instance,
            None,
            &address,
            "hash-0",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    assert!(databases.remove_mail_account(instance, removed.id).await?);
    let created = databases
        .provision_mail_account(
            instance,
            None,
            &address,
            "hash-1",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    assert!(created.created);

    let file = directory.path().join(format!("{instance}.sqlite3"));
    let database = SqlitePool::connect(&format!("sqlite://{}", file.display())).await?;
    sqlx::query("UPDATE mail_accounts SET storage_usage = 512 WHERE address = ?")
        .bind("alice@example.test")
        .execute(&database)
        .await?;

    assert!(
        databases
            .reset_mail_account_password(instance, created.id, "hash-2")
            .await?
    );
    // A late reset of the removed mail account leaves the one now at its address alone.
    assert!(
        !databases
            .reset_mail_account_password(instance, removed.id, "hash-late")
            .await?
    );

    let (id, hash, usage) = sqlx::query_as::<_, (String, String, i64)>(
        "SELECT id, password_hash, storage_usage FROM mail_accounts WHERE address = ?",
    )
    .bind("alice@example.test")
    .fetch_one(&database)
    .await?;
    assert_eq!(id, created.id.to_string());
    assert_eq!(hash, "hash-2");
    assert_eq!(usage, 512);

    let mailbox_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM mailboxes WHERE mail_account_id = ?")
            .bind(created.id.to_string())
            .fetch_one(&database)
            .await?;
    assert_eq!(mailbox_count, 1);

    let account_count = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM mail_accounts")
        .fetch_one(&database)
        .await?;
    assert_eq!(account_count, 1);
    Ok(())
}
