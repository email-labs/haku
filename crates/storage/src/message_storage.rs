//! Content-addressed Message Objects on the filesystem or an S3-compatible service.

mod s3;

use std::{
    ffi::OsString,
    fmt,
    io::ErrorKind,
    path::{Path, PathBuf},
    str::FromStr,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::SystemTime,
};

use bytes::Bytes;
use reqwest::Url;
use sha2::{Digest, Sha256};
use tokio::{
    fs,
    io::{AsyncRead, AsyncWriteExt},
};

use s3::S3;
pub use s3::S3ConfigError;

use crate::InstanceId;

/// Length of a hex-encoded SHA-256 digest.
const KEY_LENGTH: usize = 64;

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

    fn of(bytes: &[u8]) -> Self {
        Self(hex(Sha256::digest(bytes).as_slice()))
    }
}

fn hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    bytes
        .iter()
        .flat_map(|byte| [HEX[usize::from(byte >> 4)], HEX[usize::from(byte & 0xf)]])
        .map(char::from)
        .collect()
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

/// Message storage, scoped to an Instance on every operation.
#[derive(Clone, Debug)]
pub struct MessageStorage(Backend);

#[derive(Clone, Debug)]
enum Backend {
    Filesystem(Arc<Filesystem>),
    S3(S3),
}

#[derive(Debug)]
struct Filesystem {
    directory: PathBuf,
    next_partial: AtomicU64,
}

/// A message object operation failed.
#[derive(Debug, thiserror::Error)]
#[error("Message Storage failed ({:?}).", .0.kind())]
pub struct MessageStorageError(#[from] std::io::Error);

impl MessageStorageError {
    /// Reports whether the Message Object was missing.
    #[must_use]
    pub fn is_not_found(&self) -> bool {
        self.0.kind() == ErrorKind::NotFound
    }

    /// Reports whether the backend denied access.
    #[must_use]
    pub fn is_permission_denied(&self) -> bool {
        self.0.kind() == ErrorKind::PermissionDenied
    }

    /// Reports whether the backend returned invalid or oversized bytes.
    #[must_use]
    pub fn is_invalid_data(&self) -> bool {
        self.0.kind() == ErrorKind::InvalidData
    }

    /// Reports whether the operation failed with a retryable I/O condition.
    #[must_use]
    pub fn is_transient(&self) -> bool {
        matches!(
            self.0.kind(),
            ErrorKind::TimedOut
                | ErrorKind::WouldBlock
                | ErrorKind::Interrupted
                | ErrorKind::ConnectionAborted
                | ErrorKind::ConnectionReset
                | ErrorKind::ConnectionRefused
        )
    }
}

/// Parses an HTTP(S) origin without credentials, a path, a query or a fragment.
#[must_use]
pub fn parse_http_origin(value: &str) -> Option<Url> {
    Url::parse(value).ok().filter(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

impl MessageStorage {
    /// Uses a directory writable by Compute, created on first write.
    #[must_use]
    pub fn new(directory: PathBuf) -> Self {
        Self(Backend::Filesystem(Arc::new(Filesystem {
            directory,
            next_partial: AtomicU64::new(0),
        })))
    }

    /// Configures S3 Message Storage when `HAKU_S3_BUCKET` is set.
    ///
    /// The caller owns setting reads and the clock. The byte limit applies to
    /// the complete stored Message Object, including any prepared headers.
    ///
    /// # Errors
    ///
    /// Returns an error if settings cannot be read or S3 configuration is invalid.
    pub fn s3_from_settings(
        settings: impl IntoIterator<Item = (OsString, OsString)>,
        now: fn() -> SystemTime,
        max_message_size: u64,
    ) -> Result<Option<Self>, S3ConfigError> {
        Ok(S3::from_settings(settings, now, max_message_size)?
            .map(|store| Self(Backend::S3(store))))
    }

    /// Uses a separate namespace for Test Send objects.
    #[must_use]
    pub fn test_sends(&self) -> Self {
        let namespace = haku_contract::TEST_SEND_DIRECTORY;
        match &self.0 {
            Backend::Filesystem(store) => Self::new(store.directory.join(namespace)),
            Backend::S3(store) => Self(Backend::S3(store.test_sends())),
        }
    }

    /// Stores the bytes durably and returns their key.
    ///
    /// # Errors
    ///
    /// Returns an error if the backend cannot store the bytes durably.
    pub async fn put(
        &self,
        instance_id: InstanceId,
        bytes: &[u8],
    ) -> Result<MessageObjectKey, MessageStorageError> {
        let key = MessageObjectKey::of(bytes);
        match &self.0 {
            Backend::Filesystem(store) => store.put(instance_id, &key, bytes).await?,
            Backend::S3(store) => {
                store
                    .put(instance_id, &key, Bytes::copy_from_slice(bytes))
                    .await?;
            }
        }
        Ok(key)
    }

    /// Stores owned bytes durably without copying the bytes for an S3 upload.
    ///
    /// # Errors
    ///
    /// Returns an error if the backend cannot store the bytes durably.
    pub async fn put_owned(
        &self,
        instance_id: InstanceId,
        bytes: Bytes,
    ) -> Result<MessageObjectKey, MessageStorageError> {
        match &self.0 {
            Backend::Filesystem(_) => self.put(instance_id, &bytes).await,
            Backend::S3(store) => {
                let key = MessageObjectKey::of(&bytes);
                store.put(instance_id, &key, bytes).await?;
                Ok(key)
            }
        }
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
        Ok(match &self.0 {
            Backend::Filesystem(store) => fs::read(store.object_path(instance_id, key)).await?,
            Backend::S3(store) => store.get(instance_id, key).await?,
        })
    }

    /// Opens a message for delivery, verifying remote bytes before SMTP can read them.
    ///
    /// # Errors
    ///
    /// Returns an error if the object is missing, unreadable or has invalid remote bytes.
    pub async fn open(
        &self,
        instance_id: InstanceId,
        key: &MessageObjectKey,
    ) -> Result<Box<dyn AsyncRead + Send + Unpin>, MessageStorageError> {
        Ok(match &self.0 {
            Backend::Filesystem(store) => {
                Box::new(fs::File::open(store.object_path(instance_id, key)).await?)
            }
            Backend::S3(store) => {
                Box::new(std::io::Cursor::new(store.get(instance_id, key).await?))
            }
        })
    }

    /// Removes an object after the caller has determined that it is no longer referenced.
    ///
    /// # Errors
    ///
    /// Returns an error if the backend cannot complete the removal.
    pub async fn remove(
        &self,
        instance_id: InstanceId,
        key: &MessageObjectKey,
    ) -> Result<(), MessageStorageError> {
        match &self.0 {
            Backend::Filesystem(store) => store.remove(instance_id, key).await?,
            Backend::S3(store) => store.remove(instance_id, key).await?,
        }
        Ok(())
    }
}

impl Filesystem {
    async fn put(
        &self,
        instance_id: InstanceId,
        key: &MessageObjectKey,
        bytes: &[u8],
    ) -> std::io::Result<()> {
        let directory = self.instance_directory(instance_id);
        let path = directory.join(key.as_str());
        match fs::File::open(&path).await {
            Ok(file) => file.sync_all().await?,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                self.write_object(&directory, &path, key, bytes).await?;
            }
            Err(error) => return Err(error),
        }
        // A visible object or directory may belong to a writer that has not synced it yet.
        sync_directory(&directory).await?;
        sync_directory(&self.directory).await?;
        if let Some(parent) = self.directory.parent() {
            let path = if parent.as_os_str().is_empty() {
                Path::new(".")
            } else {
                parent
            };
            sync_directory(path).await?;
        }
        Ok(())
    }

    async fn write_object(
        &self,
        directory: &Path,
        path: &Path,
        key: &MessageObjectKey,
        bytes: &[u8],
    ) -> std::io::Result<()> {
        fs::create_dir_all(directory).await?;
        let partial = directory.join(format!(
            "{key}.{}.{}.partial",
            std::process::id(),
            self.next_partial.fetch_add(1, Ordering::Relaxed)
        ));
        let mut file = fs::File::create_new(&partial).await?;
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

    async fn remove(&self, instance_id: InstanceId, key: &MessageObjectKey) -> std::io::Result<()> {
        match fs::remove_file(self.object_path(instance_id, key)).await {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        match sync_directory(&self.instance_directory(instance_id)).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    }

    fn object_path(&self, instance_id: InstanceId, key: &MessageObjectKey) -> PathBuf {
        self.instance_directory(instance_id).join(key.as_str())
    }

    fn instance_directory(&self, instance_id: InstanceId) -> PathBuf {
        self.directory.join(instance_id.to_string())
    }
}

/// Flushes a directory so a rename or new entry in it survives a crash.
async fn sync_directory(directory: &Path) -> std::io::Result<()> {
    fs::File::open(directory).await?.sync_all().await
}
