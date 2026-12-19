//! Deleting an Instance's data from the Instance Databases and Message Storage.

use haku_id::InstanceId;
use haku_storage::{InstanceDatabases, MessageStorage};

type TestResult = Result<(), Box<dyn std::error::Error>>;

#[tokio::test]
async fn a_deleted_instance_database_is_not_created_again() -> TestResult {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let instance = InstanceId::from_u128(1);
    let other = InstanceId::from_u128(2);
    let address = "mail@example.test".parse()?;
    for id in [instance, other] {
        databases
            .provision_mail_account(
                id,
                None,
                &address,
                "hash",
                haku_storage::ExistingPassword::Keep,
            )
            .await?;
    }
    let account = databases
        .mail_account_credential(instance, &address)
        .await?
        .ok_or("mail account exists")?
        .id;
    let journal = directory.path().join(format!("{instance}.sqlite3-journal"));
    std::fs::write(&journal, "left by a crash")?;

    databases.delete_instance(instance).await?;
    databases.delete_instance(instance).await?;

    assert!(!journal.exists());
    // An open IMAP connection or a create that started earlier can still name the Instance.
    assert!(
        databases
            .mail_account_exists(instance, &address)
            .await
            .is_err()
    );
    assert!(
        databases
            .provision_mail_account(
                instance,
                None,
                &address,
                "hash",
                haku_storage::ExistingPassword::Keep
            )
            .await
            .is_err()
    );
    // Its mail account is gone too, so removing that succeeds without creating the database.
    assert!(!databases.remove_mail_account(instance, account).await?);
    assert_eq!(databases.instance_ids().await?, [other]);
    assert!(databases.mail_account_exists(other, &address).await?);
    Ok(())
}

#[tokio::test]
async fn a_deleted_instance_stores_no_more_message_objects() -> TestResult {
    let directory = tempfile::tempdir()?;
    let storage = MessageStorage::new(directory.path().join("messages"));
    let instance = InstanceId::from_u128(1);
    let other = InstanceId::from_u128(2);
    let key = storage.put(instance, b"message").await?;
    storage.put(other, b"message").await?;

    storage.delete_instance(instance).await?;
    storage.delete_instance(instance).await?;

    assert!(storage.get(instance, &key).await.is_err());
    assert!(storage.put(instance, b"late delivery").await.is_err());
    let objects = directory.path().join("messages").join(instance.to_string());
    assert!(!objects.exists());
    assert_eq!(storage.get(other, &key).await?, b"message");
    Ok(())
}

#[tokio::test]
async fn an_instance_without_data_can_be_deleted() -> TestResult {
    let directory = tempfile::tempdir()?;
    let instance = InstanceId::from_u128(1);

    InstanceDatabases::new(directory.path().to_owned())
        .delete_instance(instance)
        .await?;
    MessageStorage::new(directory.path().join("messages"))
        .delete_instance(instance)
        .await?;
    Ok(())
}
