//! Message objects on the local filesystem.

use std::{
    collections::{HashMap, VecDeque},
    fmt,
    io::ErrorKind,
    path::{Path, PathBuf},
    str::FromStr,
    sync::{
        Arc, PoisonError, RwLock,
        atomic::{AtomicU64, Ordering},
    },
    time::SystemTime,
};

use aws_lc_rs::digest::{SHA256, digest};
use haku_id::InstanceId;
use tokio::{fs, io::AsyncWriteExt};

use crate::instance_deletion::{self, missing_is_ok, sync_directory};

/// Length of a hex-encoded SHA-256 digest.
const KEY_LENGTH: usize = 64;

/// Maximum number of Instance directories remembered as already synced, an internal
/// tuning bound to cap memory growth in long-lived processes.
const MAX_SYNCED_INSTANCES: usize = 4_096;

/// The name of a message object in its instance's message storage: the SHA-256 of its bytes.
///
/// Identical bytes received by several mail accounts of one instance share one object.
#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct MessageObjectKey(String);

/// The text is not a lowercase hex SHA-256 digest.
#[derive(Debug, thiserror::Error)]
#[error("invalid message object key")]
pub struct InvalidMessageObjectKey;

impl MessageObjectKey {
    /// Returns the key for storage in the instance database.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Computes the key without writing an object.
    #[must_use]
    pub fn of(bytes: &[u8]) -> Self {
        const HEX: &[u8; 16] = b"0123456789abcdef";
        Self(
            digest(&SHA256, bytes)
                .as_ref()
                .iter()
                .flat_map(|byte| [HEX[usize::from(byte >> 4)], HEX[usize::from(byte & 0xf)]])
                .map(char::from)
                .collect(),
        )
    }
}

impl FromStr for MessageObjectKey {
    type Err = InvalidMessageObjectKey;

    fn from_str(key: &str) -> Result<Self, Self::Err> {
        if key.len() == KEY_LENGTH
            && key
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        {
            Ok(Self(key.to_owned()))
        } else {
            Err(InvalidMessageObjectKey)
        }
    }
}

impl fmt::Display for MessageObjectKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

/// Message storage on a local filesystem, one directory per instance.
#[derive(Clone, Debug)]
pub struct MessageStorage {
    directory: PathBuf,
    state: Arc<StorageState>,
}

#[derive(Debug)]
struct StorageState {
    next_partial: AtomicU64,
    synced_directories: RwLock<SyncedDirectories>,
}

/// Identifies an on-disk directory so external deletion and recreation invalidates cached sync state.
///
/// Includes filesystem birth time (`created`) when supported so recreation with a reused inode is
/// also detected, while Unix `(device, inode)` alone still enables caching on filesystems such as
/// `tmpfs` or overlayfs that lack birth time. Non-Unix platforms return `None` and conservatively
/// re-sync ancestor directories.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct DirectoryIdentity {
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
    #[cfg(unix)]
    created: Option<SystemTime>,
}

impl DirectoryIdentity {
    #[cfg(unix)]
    #[expect(
        clippy::unnecessary_wraps,
        reason = "non-Unix targets return None when directory identity is unavailable"
    )]
    fn from_metadata(metadata: &std::fs::Metadata) -> Option<Self> {
        use std::os::unix::fs::MetadataExt;
        Some(Self {
            device: metadata.dev(),
            inode: metadata.ino(),
            created: metadata.created().ok(),
        })
    }

    #[cfg(not(unix))]
    fn from_metadata(_metadata: &std::fs::Metadata) -> Option<Self> {
        None
    }
}

#[derive(Clone, Copy, Debug)]
struct AncestorSyncState {
    instance_synced: bool,
    root_synced: bool,
    root_generation: u64,
    generation: u64,
}

#[derive(Debug)]
struct SyncedDirectories {
    root_identity: Option<DirectoryIdentity>,
    root_generation: u64,
    generation: u64,
    max_instances: usize,
    instances: HashMap<InstanceId, DirectoryIdentity>,
    order: VecDeque<InstanceId>,
}

impl SyncedDirectories {
    fn with_capacity(max_instances: usize) -> Self {
        Self {
            root_identity: None,
            root_generation: 0,
            generation: 0,
            max_instances,
            instances: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn has_cached_instance(&self, instance_id: InstanceId) -> bool {
        self.root_identity.is_some() && self.instances.contains_key(&instance_id)
    }

    fn ancestor_sync_state(
        &self,
        instance_id: InstanceId,
        root_identity: DirectoryIdentity,
        instance_identity: DirectoryIdentity,
    ) -> AncestorSyncState {
        let root_synced = self.root_identity == Some(root_identity);
        let instance_synced =
            root_synced && self.instances.get(&instance_id) == Some(&instance_identity);
        AncestorSyncState {
            instance_synced,
            root_synced,
            root_generation: self.root_generation,
            generation: self.generation,
        }
    }

    fn mark_synced(
        &mut self,
        instance_id: InstanceId,
        root_identity: DirectoryIdentity,
        instance_identity: DirectoryIdentity,
        observed: AncestorSyncState,
    ) {
        if self.root_generation == observed.root_generation
            && self.root_identity != Some(root_identity)
        {
            self.instances.clear();
            self.order.clear();
            self.root_identity = Some(root_identity);
        }
        if self.generation != observed.generation
            || self.root_identity != Some(root_identity)
            || self.max_instances == 0
        {
            return;
        }
        let is_new = self
            .instances
            .insert(instance_id, instance_identity)
            .is_none();
        if is_new {
            if self.order.len() >= self.max_instances
                && let Some(oldest) = self.order.pop_front()
            {
                self.instances.remove(&oldest);
            }
            self.order.push_back(instance_id);
        }
    }

    fn invalidate_instance(&mut self, instance_id: InstanceId) {
        self.generation = self.generation.wrapping_add(1);
        if self.instances.remove(&instance_id).is_some() {
            self.order.retain(|id| *id != instance_id);
        }
    }

    fn invalidate_all(&mut self) {
        self.root_identity = None;
        self.root_generation = self.root_generation.wrapping_add(1);
        self.generation = self.generation.wrapping_add(1);
        self.instances.clear();
        self.order.clear();
    }
}

/// A message object could not be written, read or removed.
#[derive(Debug, thiserror::Error)]
#[error("message storage failed")]
pub struct MessageStorageError(#[from] std::io::Error);

impl MessageStorage {
    /// Uses a directory writable by Compute, created on first write.
    #[must_use]
    pub fn new(directory: PathBuf) -> Self {
        Self::with_synced_capacity(directory, MAX_SYNCED_INSTANCES)
    }

    fn with_synced_capacity(directory: PathBuf, max_synced_instances: usize) -> Self {
        Self {
            directory,
            state: Arc::new(StorageState {
                next_partial: AtomicU64::new(0),
                synced_directories: RwLock::new(SyncedDirectories::with_capacity(
                    max_synced_instances,
                )),
            }),
        }
    }

    /// Stores the bytes durably and returns their key.
    ///
    /// The object and its directory entry are flushed to disk before this
    /// returns, so the key can be committed to the instance database.
    ///
    /// # Errors
    ///
    /// Returns an error if the object cannot be written or flushed, or the Instance was deleted.
    pub async fn put(
        &self,
        instance_id: InstanceId,
        bytes: &[u8],
    ) -> Result<MessageObjectKey, MessageStorageError> {
        self.put_with_syncer(instance_id, bytes, &FsDirectorySyncer)
            .await
    }

    async fn put_with_syncer(
        &self,
        instance_id: InstanceId,
        bytes: &[u8],
        syncer: &impl DirectorySyncer,
    ) -> Result<MessageObjectKey, MessageStorageError> {
        let key = MessageObjectKey::of(bytes);
        let directory = self.instance_directory(instance_id);
        let path = directory.join(key.as_str());
        match fs::File::open(&path).await {
            Ok(file) => file.sync_all().await?,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                self.write_object(instance_id, &directory, &path, &key, bytes)
                    .await?;
            }
            Err(error) => return Err(error.into()),
        }
        if instance_deletion::is_marked(&self.directory, instance_id).await? {
            self.invalidate_instance(instance_id);
            missing_is_ok(fs::remove_dir_all(&directory).await)?;
            return Err(instance_deletion::deleted_error().into());
        }
        // A visible object may belong to a writer that has not synced its containing directory yet.
        syncer.sync_directory(&directory).await?;
        self.sync_unsynced_ancestors(instance_id, &directory, syncer)
            .await?;
        Ok(key)
    }

    async fn sync_unsynced_ancestors(
        &self,
        instance_id: InstanceId,
        directory: &Path,
        syncer: &impl DirectorySyncer,
    ) -> std::io::Result<()> {
        let root_identity = read_directory_identity(&self.directory).await?;
        let instance_identity = read_directory_identity(directory).await?;
        let state = match (root_identity, instance_identity) {
            (Some(root_id), Some(instance_id_fs)) => {
                let state = self.ancestor_sync_state(instance_id, root_id, instance_id_fs);
                if state.instance_synced {
                    return Ok(());
                }
                Some((root_id, instance_id_fs, state))
            }
            _ => None,
        };
        syncer.sync_directory(&self.directory).await?;
        let root_already_synced = state.is_some_and(|(_, _, observed)| observed.root_synced);
        if !root_already_synced && let Some(parent) = self.directory.parent() {
            let path = if parent.as_os_str().is_empty() {
                Path::new(".")
            } else {
                parent
            };
            syncer.sync_directory(path).await?;
        }
        if let Some((root_id, instance_id_fs, observed)) = state {
            self.mark_ancestors_synced(instance_id, root_id, instance_id_fs, observed);
        }
        Ok(())
    }

    async fn write_object(
        &self,
        instance_id: InstanceId,
        directory: &Path,
        path: &Path,
        key: &MessageObjectKey,
        bytes: &[u8],
    ) -> std::io::Result<()> {
        let partial = directory.join(format!(
            "{key}.{}.{}.partial",
            std::process::id(),
            self.state.next_partial.fetch_add(1, Ordering::Relaxed)
        ));
        let mut file = self
            .create_partial_file(instance_id, directory, &partial)
            .await?;
        file.write_all(bytes).await?;
        file.sync_all().await?;
        drop(file);
        match fs::hard_link(&partial, path).await {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                fs::File::open(path).await?.sync_all().await?;
            }
            Err(error) => return Err(error),
        }
        fs::remove_file(partial).await
    }

    async fn create_partial_file(
        &self,
        instance_id: InstanceId,
        directory: &Path,
        partial: &Path,
    ) -> std::io::Result<fs::File> {
        if self.has_cached_instance(instance_id) {
            match fs::File::create_new(partial).await {
                Ok(file) => return Ok(file),
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        self.ensure_directory_exists(instance_id, directory).await?;
        fs::File::create_new(partial).await
    }

    async fn ensure_directory_exists(
        &self,
        instance_id: InstanceId,
        directory: &Path,
    ) -> std::io::Result<()> {
        // Invalidate before creating so a concurrent writer that observes the
        // new directory also syncs its parent before returning.
        self.invalidate_instance(instance_id);
        match fs::create_dir(directory).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => {
                self.invalidate_all();
                fs::create_dir_all(directory).await
            }
            Err(error) => Err(error),
        }
    }

    fn has_cached_instance(&self, instance_id: InstanceId) -> bool {
        self.state
            .synced_directories
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .has_cached_instance(instance_id)
    }

    fn ancestor_sync_state(
        &self,
        instance_id: InstanceId,
        root_identity: DirectoryIdentity,
        instance_identity: DirectoryIdentity,
    ) -> AncestorSyncState {
        self.state
            .synced_directories
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .ancestor_sync_state(instance_id, root_identity, instance_identity)
    }

    fn mark_ancestors_synced(
        &self,
        instance_id: InstanceId,
        root_identity: DirectoryIdentity,
        instance_identity: DirectoryIdentity,
        observed: AncestorSyncState,
    ) {
        self.state
            .synced_directories
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .mark_synced(instance_id, root_identity, instance_identity, observed);
    }

    fn invalidate_instance(&self, instance_id: InstanceId) {
        self.state
            .synced_directories
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .invalidate_instance(instance_id);
    }

    fn invalidate_all(&self) {
        self.state
            .synced_directories
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .invalidate_all();
    }

    /// Reads a message object of the instance.
    ///
    /// # Errors
    ///
    /// Returns an error if the instance has no such object or it cannot be read.
    pub async fn get(
        &self,
        instance_id: InstanceId,
        key: &MessageObjectKey,
    ) -> Result<Vec<u8>, MessageStorageError> {
        Ok(fs::read(self.object_path(instance_id, key)).await?)
    }

    /// Removes a Message Object of the Instance durably.
    ///
    /// An object that is already missing counts as removed. The caller ensures
    /// that nothing refers to the object any more.
    ///
    /// # Errors
    ///
    /// Returns an error if the object cannot be removed or its removal cannot be flushed.
    pub async fn remove(
        &self,
        instance_id: InstanceId,
        key: &MessageObjectKey,
    ) -> Result<(), MessageStorageError> {
        missing_is_ok(fs::remove_file(self.object_path(instance_id, key)).await)?;
        // A missing object may have been unlinked by a removal that has not been flushed yet.
        missing_is_ok(sync_directory(&self.instance_directory(instance_id)).await)?;
        Ok(())
    }

    /// Removes every Message Object of the Instance durably, and refuses to store more.
    ///
    /// Repeating it succeeds, so an interrupted removal can be finished.
    ///
    /// # Errors
    ///
    /// Returns an error if an object cannot be removed or the removal cannot be flushed.
    pub async fn delete_instance(
        &self,
        instance_id: InstanceId,
    ) -> Result<(), MessageStorageError> {
        self.invalidate_instance(instance_id);
        instance_deletion::mark(&self.directory, instance_id).await?;
        missing_is_ok(fs::remove_dir_all(self.instance_directory(instance_id)).await)?;
        sync_directory(&self.directory).await?;
        Ok(())
    }

    /// Locates a validated Message Object within the given Instance's storage.
    #[must_use]
    pub fn object_path(&self, instance_id: InstanceId, key: &MessageObjectKey) -> PathBuf {
        self.instance_directory(instance_id).join(key.as_str())
    }

    fn instance_directory(&self, instance_id: InstanceId) -> PathBuf {
        self.directory.join(instance_id.to_string())
    }
}

trait DirectorySyncer {
    async fn sync_directory(&self, directory: &Path) -> std::io::Result<()>;
}

struct FsDirectorySyncer;

impl DirectorySyncer for FsDirectorySyncer {
    async fn sync_directory(&self, directory: &Path) -> std::io::Result<()> {
        sync_directory(directory).await
    }
}

/// Reads the verifiable on-disk identity of an existing directory, if the platform supports one.
async fn read_directory_identity(directory: &Path) -> std::io::Result<Option<DirectoryIdentity>> {
    let metadata = fs::metadata(directory).await?;
    Ok(DirectoryIdentity::from_metadata(&metadata))
}

#[cfg(test)]
mod tests {
    use std::{
        io,
        path::{Path, PathBuf},
        sync::{
            Mutex, PoisonError,
            atomic::{AtomicBool, Ordering},
        },
    };

    use haku_id::InstanceId;

    use super::{DirectorySyncer, MessageStorage};
    use crate::instance_deletion::sync_directory;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    fn instance(id: u128) -> InstanceId {
        InstanceId::from_u128(id)
    }

    struct RecordingSyncer {
        synced: Mutex<Vec<PathBuf>>,
    }

    impl RecordingSyncer {
        fn new() -> Self {
            Self {
                synced: Mutex::new(Vec::new()),
            }
        }

        fn take(&self) -> Vec<PathBuf> {
            std::mem::take(&mut self.synced.lock().unwrap_or_else(PoisonError::into_inner))
        }
    }

    impl DirectorySyncer for RecordingSyncer {
        async fn sync_directory(&self, directory: &Path) -> io::Result<()> {
            sync_directory(directory).await?;
            self.synced
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(directory.to_path_buf());
            Ok(())
        }
    }

    struct FailOnceOnPathSyncer {
        fail_path: PathBuf,
        should_fail: AtomicBool,
        recorder: RecordingSyncer,
    }

    impl FailOnceOnPathSyncer {
        fn new(fail_path: PathBuf) -> Self {
            Self {
                fail_path,
                should_fail: AtomicBool::new(true),
                recorder: RecordingSyncer::new(),
            }
        }

        fn take(&self) -> Vec<PathBuf> {
            self.recorder.take()
        }
    }

    impl DirectorySyncer for FailOnceOnPathSyncer {
        async fn sync_directory(&self, directory: &Path) -> io::Result<()> {
            if directory == self.fail_path && self.should_fail.swap(false, Ordering::AcqRel) {
                return Err(io::Error::other("simulated ancestor sync failure"));
            }
            self.recorder.sync_directory(directory).await
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn externally_recreated_instance_directory_resyncs_storage_root() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let syncer = RecordingSyncer::new();
        let instance_id = instance(1);
        let instance_dir = root.join(instance_id.to_string());

        storage
            .put_with_syncer(instance_id, b"Subject: Before\r\n\r\n1\r\n", &syncer)
            .await?;
        let _initial = syncer.take();

        // Simulate another process removing and recreating the Instance directory
        // between writes, producing a new directory inode whose root entry is unsynced.
        let replaced_dir = root.join("replaced-by-another-process");
        tokio::fs::create_dir(&replaced_dir).await?;
        tokio::fs::remove_dir_all(&instance_dir).await?;
        tokio::fs::rename(&replaced_dir, &instance_dir).await?;

        storage
            .put_with_syncer(instance_id, b"Subject: After\r\n\r\n2\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir.clone(), root]);

        storage
            .put_with_syncer(instance_id, b"Subject: Steady\r\n\r\n3\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir]);
        Ok(())
    }

    #[tokio::test]
    async fn repeated_writes_and_deduplication_hits_skip_ancestor_directory_syncs() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let syncer = RecordingSyncer::new();
        let instance_id = instance(1);
        let instance_dir = root.join(instance_id.to_string());

        storage
            .put_with_syncer(instance_id, b"Subject: A\r\n\r\nfirst\r\n", &syncer)
            .await?;
        assert_eq!(
            syncer.take(),
            vec![
                instance_dir.clone(),
                root.clone(),
                parent.path().to_path_buf()
            ]
        );

        storage
            .put_with_syncer(instance_id, b"Subject: B\r\n\r\nsecond\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir.clone()]);

        storage
            .put_with_syncer(instance_id, b"Subject: A\r\n\r\nfirst\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir]);
        Ok(())
    }

    #[tokio::test]
    async fn second_instance_syncs_storage_root_once_without_resyncing_its_parent() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let syncer = RecordingSyncer::new();

        let first_dir = root.join(instance(1).to_string());
        let second_dir = root.join(instance(2).to_string());

        storage
            .put_with_syncer(instance(1), b"Subject: One\r\n\r\n1\r\n", &syncer)
            .await?;
        assert_eq!(
            syncer.take(),
            vec![first_dir, root.clone(), parent.path().to_path_buf()]
        );

        storage
            .put_with_syncer(instance(2), b"Subject: Two\r\n\r\n2\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![second_dir.clone(), root]);

        storage
            .put_with_syncer(instance(2), b"Subject: Three\r\n\r\n3\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![second_dir]);
        Ok(())
    }

    #[tokio::test]
    async fn deleted_instance_directory_resyncs_storage_root_on_recreation() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let syncer = RecordingSyncer::new();
        let instance_id = instance(1);
        let instance_dir = root.join(instance_id.to_string());

        storage
            .put_with_syncer(instance_id, b"Subject: Initial\r\n\r\n1\r\n", &syncer)
            .await?;
        let _initial = syncer.take();

        tokio::fs::remove_dir_all(&instance_dir).await?;

        storage
            .put_with_syncer(instance_id, b"Subject: Recreated\r\n\r\n2\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir.clone(), root]);

        storage
            .put_with_syncer(instance_id, b"Subject: Steady\r\n\r\n3\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir]);
        Ok(())
    }

    #[tokio::test]
    async fn deleted_root_directory_resyncs_root_and_parent_on_recreation() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let syncer = RecordingSyncer::new();
        let first_dir = root.join(instance(1).to_string());
        let second_dir = root.join(instance(2).to_string());

        storage
            .put_with_syncer(instance(1), b"Subject: One\r\n\r\n1\r\n", &syncer)
            .await?;
        storage
            .put_with_syncer(instance(2), b"Subject: Two\r\n\r\n2\r\n", &syncer)
            .await?;
        let _initial = syncer.take();

        tokio::fs::remove_dir_all(&root).await?;

        storage
            .put_with_syncer(instance(1), b"Subject: One again\r\n\r\n1b\r\n", &syncer)
            .await?;
        assert_eq!(
            syncer.take(),
            vec![first_dir, root.clone(), parent.path().to_path_buf()]
        );

        storage
            .put_with_syncer(instance(2), b"Subject: Two again\r\n\r\n2b\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![second_dir, root]);
        Ok(())
    }

    #[tokio::test]
    async fn cloned_storage_shares_synced_directory_record() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let cloned = storage.clone();
        let syncer = RecordingSyncer::new();
        let instance_id = instance(1);
        let instance_dir = root.join(instance_id.to_string());

        storage
            .put_with_syncer(instance_id, b"Subject: First\r\n\r\n1\r\n", &syncer)
            .await?;
        let _initial = syncer.take();

        cloned
            .put_with_syncer(instance_id, b"Subject: Second\r\n\r\n2\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir]);
        Ok(())
    }

    #[tokio::test]
    async fn failed_ancestor_sync_does_not_mark_instance_as_synced() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::new(root.clone());
        let syncer = FailOnceOnPathSyncer::new(root.clone());
        let instance_id = instance(1);
        let instance_dir = root.join(instance_id.to_string());

        let error = storage
            .put_with_syncer(instance_id, b"Subject: Retry\r\n\r\nbody\r\n", &syncer)
            .await;
        assert!(error.is_err());
        let _failed = syncer.take();

        storage
            .put_with_syncer(instance_id, b"Subject: Retry\r\n\r\nbody\r\n", &syncer)
            .await?;
        assert_eq!(
            syncer.take(),
            vec![instance_dir.clone(), root, parent.path().to_path_buf()]
        );

        storage
            .put_with_syncer(instance_id, b"Subject: Retry\r\n\r\nbody\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![instance_dir]);
        Ok(())
    }

    #[tokio::test]
    async fn bounded_cache_evicts_oldest_instance_and_resyncs_safely() -> TestResult {
        let parent = tempfile::tempdir()?;
        let root = parent.path().join("messages");
        let storage = MessageStorage::with_synced_capacity(root.clone(), 2);
        let syncer = RecordingSyncer::new();

        let dir_one = root.join(instance(1).to_string());
        let dir_two = root.join(instance(2).to_string());

        storage
            .put_with_syncer(instance(1), b"Subject: 1\r\n\r\n1\r\n", &syncer)
            .await?;
        storage
            .put_with_syncer(instance(2), b"Subject: 2\r\n\r\n2\r\n", &syncer)
            .await?;
        storage
            .put_with_syncer(instance(3), b"Subject: 3\r\n\r\n3\r\n", &syncer)
            .await?;
        let _initial = syncer.take();

        storage
            .put_with_syncer(instance(2), b"Subject: 2b\r\n\r\n2b\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![dir_two]);

        storage
            .put_with_syncer(instance(1), b"Subject: 1b\r\n\r\n1b\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![dir_one.clone(), root]);

        storage
            .put_with_syncer(instance(1), b"Subject: 1c\r\n\r\n1c\r\n", &syncer)
            .await?;
        assert_eq!(syncer.take(), vec![dir_one]);
        Ok(())
    }

    #[test]
    fn known_sha256_vectors_match_standard_digests() {
        use std::str::FromStr;

        // FIPS 180-4 / RFC 6234 test vectors.
        assert_eq!(
            super::MessageObjectKey::of(b"").as_str(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            super::MessageObjectKey::of(b"abc").as_str(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            super::MessageObjectKey::of(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )
            .as_str(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
        // RFC 5322-style message bytes.
        let rfc5322 =
            b"From: alice@example.com\r\nTo: bob@example.com\r\nSubject: Test\r\n\r\nHello\r\n";
        let key = super::MessageObjectKey::of(rfc5322);
        assert_eq!(
            key.as_str(),
            "bde3ce4da92302a66bac23a56d1b452c209a5ab9282a8c23f04672f17ff647ac"
        );
        assert_eq!(
            super::MessageObjectKey::from_str(key.as_str())
                .expect("computed message object key is valid lowercase SHA-256 hex"),
            key
        );
    }
}
