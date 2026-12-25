//! Filesystem Message Storage behavior across round trips, concurrency, isolation, removal and recovery.

use std::{fmt::Debug, path::Path};

use haku_id::InstanceId;
use haku_storage::{MessageObjectKey, MessageStorage};
use tempfile::TempDir;
use tokio::task::JoinSet;

type TestResult = Result<(), Box<dyn std::error::Error>>;

const MESSAGE: &[u8] = b"Subject: hello\r\n\r\nhello\r\n";

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn message_storage() -> std::io::Result<(TempDir, MessageStorage)> {
    let directory = TempDir::new()?;
    let storage = MessageStorage::new(directory.path().join("messages"));
    Ok((directory, storage))
}

async fn directory_file_names(directory: &Path) -> Result<Vec<String>, std::io::Error> {
    let mut entries = tokio::fs::read_dir(directory).await?;
    let mut names = Vec::new();
    while let Some(entry) = entries.next_entry().await? {
        names.push(entry.file_name().to_string_lossy().into_owned());
    }
    names.sort();
    Ok(names)
}

fn assert_storage_traits<T: Clone + Send + Sync + Debug>() {}

#[tokio::test]
async fn removes_only_the_named_message_object() -> TestResult {
    let (_directory, storage) = message_storage()?;
    let instance_one = instance(1);
    let other_instance = instance(2);
    let key = storage.put(instance_one, MESSAGE).await?;
    storage.put(other_instance, MESSAGE).await?;
    let other_key = storage.put(instance_one, b"another message").await?;

    storage.remove(instance_one, &key).await?;

    assert!(storage.get(instance_one, &key).await.is_err());
    assert_eq!(
        storage.get(instance_one, &other_key).await?,
        b"another message"
    );
    assert_eq!(storage.get(other_instance, &key).await?, MESSAGE);
    Ok(())
}

#[tokio::test]
async fn removing_a_message_object_twice_succeeds() -> TestResult {
    let (_directory, storage) = message_storage()?;
    let instance_one = instance(1);
    let key = storage.put(instance_one, MESSAGE).await?;

    storage.remove(instance_one, &key).await?;
    storage.remove(instance_one, &key).await?;

    assert!(storage.get(instance_one, &key).await.is_err());
    Ok(())
}

#[tokio::test]
async fn removing_from_an_instance_without_message_objects_succeeds() -> TestResult {
    let (_directory, storage) = message_storage()?;
    let instance_one = instance(1);

    storage
        .remove(instance_one, &MessageObjectKey::of(MESSAGE))
        .await?;
    Ok(())
}

#[tokio::test]
async fn round_trip_and_deduplication_store_one_object_per_content() -> TestResult {
    assert_storage_traits::<MessageStorage>();

    let directory = tempfile::tempdir()?;
    let root = directory.path().join("messages");
    let storage = MessageStorage::new(root.clone());
    let first_bytes = b"Subject: First\r\n\r\nFirst body\r\n";
    let second_bytes = b"Subject: Second\r\n\r\nSecond body\r\n";

    let first = storage.put(instance(1), first_bytes).await?;
    let duplicate = storage.put(instance(1), first_bytes).await?;
    let second = storage.put(instance(1), second_bytes).await?;

    assert_eq!(first, duplicate);
    assert_ne!(first, second);
    assert_eq!(storage.get(instance(1), &first).await?, first_bytes);
    assert_eq!(storage.get(instance(1), &second).await?, second_bytes);

    let mut expected_files = vec![first.to_string(), second.to_string()];
    expected_files.sort();
    let files = directory_file_names(&root.join(instance(1).to_string())).await?;
    assert_eq!(files, expected_files);
    Ok(())
}

#[tokio::test]
async fn instances_are_isolated_for_identical_message_objects() -> TestResult {
    let directory = tempfile::tempdir()?;
    let storage = MessageStorage::new(directory.path().join("messages"));
    let shared_bytes = b"Subject: Same\r\n\r\nIdentical payload\r\n";
    let private_bytes = b"Subject: Private\r\n\r\nOnly in instance one\r\n";

    let key_one = storage.put(instance(1), shared_bytes).await?;
    let key_two = storage.put(instance(2), shared_bytes).await?;
    let private_key = storage.put(instance(1), private_bytes).await?;

    assert_eq!(key_one, key_two);
    assert_ne!(
        storage.object_path(instance(1), &key_one),
        storage.object_path(instance(2), &key_two),
    );
    assert_eq!(storage.get(instance(1), &key_one).await?, shared_bytes);
    assert_eq!(storage.get(instance(2), &key_two).await?, shared_bytes);
    assert!(storage.get(instance(2), &private_key).await.is_err());
    Ok(())
}

#[tokio::test]
async fn concurrent_writes_of_identical_and_distinct_objects_succeed() -> TestResult {
    let directory = tempfile::tempdir()?;
    let root = directory.path().join("messages");
    let storage = MessageStorage::new(root.clone());
    let shared_bytes = b"Subject: Concurrent\r\n\r\nSame bytes from many writers\r\n";

    let mut tasks = JoinSet::new();
    for worker in 0..16_u32 {
        let storage = storage.clone();
        tasks.spawn(async move {
            let shared_key = storage.put(instance(1), shared_bytes).await?;
            let unique_bytes = format!("Subject: Unique {worker}\r\n\r\nBody {worker}\r\n");
            let unique_key = storage.put(instance(1), unique_bytes.as_bytes()).await?;
            let other_instance_key = storage.put(instance(2), shared_bytes).await?;
            Ok::<_, Box<dyn std::error::Error + Send + Sync>>((
                shared_key,
                unique_key,
                unique_bytes,
                other_instance_key,
            ))
        });
    }

    let mut expected_shared = None;
    let mut expected_instance_one_files = Vec::new();
    while let Some(joined) = tasks.join_next().await {
        let (shared_key, unique_key, unique_bytes, other_instance_key) =
            joined?.map_err(|error| error.to_string())?;
        if let Some(previous) = &expected_shared {
            assert_eq!(previous, &shared_key);
        } else {
            expected_shared = Some(shared_key.clone());
            expected_instance_one_files.push(shared_key.to_string());
        }
        assert_eq!(shared_key, other_instance_key);
        assert_eq!(
            storage.get(instance(1), &unique_key).await?,
            unique_bytes.as_bytes()
        );
        expected_instance_one_files.push(unique_key.to_string());
    }

    let shared_key = expected_shared.expect("all concurrent writers completed");
    assert_eq!(storage.get(instance(1), &shared_key).await?, shared_bytes);
    assert_eq!(storage.get(instance(2), &shared_key).await?, shared_bytes);

    expected_instance_one_files.sort();
    let files = directory_file_names(&root.join(instance(1).to_string())).await?;
    assert_eq!(files, expected_instance_one_files);
    Ok(())
}

#[tokio::test]
async fn recreating_deleted_instance_and_root_directories_succeeds() -> TestResult {
    let directory = tempfile::tempdir()?;
    let root = directory.path().join("messages");
    let storage = MessageStorage::new(root.clone());

    let first_bytes = b"Subject: Before delete\r\n\r\nFirst\r\n";
    let second_bytes = b"Subject: After instance delete\r\n\r\nSecond\r\n";
    let third_bytes = b"Subject: After root delete\r\n\r\nThird\r\n";
    let sibling_bytes = b"Subject: Sibling\r\n\r\nKept\r\n";

    let first_key = storage.put(instance(1), first_bytes).await?;
    let sibling_key = storage.put(instance(2), sibling_bytes).await?;
    assert_eq!(storage.get(instance(1), &first_key).await?, first_bytes);

    tokio::fs::remove_dir_all(root.join(instance(1).to_string())).await?;
    assert!(storage.get(instance(1), &first_key).await.is_err());

    let recreated_key = storage.put(instance(1), second_bytes).await?;
    assert_eq!(
        storage.get(instance(1), &recreated_key).await?,
        second_bytes
    );
    assert_eq!(storage.get(instance(2), &sibling_key).await?, sibling_bytes);

    tokio::fs::remove_dir_all(&root).await?;
    let after_root_key = storage.put(instance(1), third_bytes).await?;
    let sibling_recreated = storage.put(instance(2), sibling_bytes).await?;
    assert_eq!(
        storage.get(instance(1), &after_root_key).await?,
        third_bytes
    );
    assert_eq!(
        storage.get(instance(2), &sibling_recreated).await?,
        sibling_bytes
    );
    Ok(())
}
