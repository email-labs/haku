//! Removing Message Objects from Message Storage.

use haku_storage::{InstanceId, MessageObjectKey, MessageStorage};
use tempfile::TempDir;
use uuid::Uuid;

const MESSAGE: &[u8] = b"Subject: hello\r\n\r\nhello\r\n";

fn message_storage() -> std::io::Result<(TempDir, MessageStorage)> {
    let directory = TempDir::new()?;
    let storage = MessageStorage::new(directory.path().join("messages"));
    Ok((directory, storage))
}

#[tokio::test]
async fn removes_only_the_named_message_object() -> Result<(), Box<dyn std::error::Error>> {
    let (_directory, storage) = message_storage()?;
    let instance = InstanceId::from(Uuid::from_u128(1));
    let other_instance = InstanceId::from(Uuid::from_u128(2));
    let key = storage.put(instance, MESSAGE).await?;
    storage.put(other_instance, MESSAGE).await?;
    let other_key = storage.put(instance, b"another message").await?;

    storage.remove(instance, &key).await?;

    assert!(storage.get(instance, &key).await.is_err());
    assert_eq!(storage.get(instance, &other_key).await?, b"another message");
    assert_eq!(storage.get(other_instance, &key).await?, MESSAGE);
    Ok(())
}

#[tokio::test]
async fn removing_a_message_object_twice_succeeds() -> Result<(), Box<dyn std::error::Error>> {
    let (_directory, storage) = message_storage()?;
    let instance = InstanceId::from(Uuid::from_u128(1));
    let key = storage.put(instance, MESSAGE).await?;

    storage.remove(instance, &key).await?;
    storage.remove(instance, &key).await?;

    assert!(storage.get(instance, &key).await.is_err());
    Ok(())
}

#[tokio::test]
async fn removing_from_an_instance_without_message_objects_succeeds()
-> Result<(), Box<dyn std::error::Error>> {
    let (_directory, storage) = message_storage()?;
    let instance = InstanceId::from(Uuid::from_u128(1));

    storage
        .remove(instance, &MessageObjectKey::of(MESSAGE))
        .await?;
    Ok(())
}
