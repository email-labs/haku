//! Deleting an Instance's data, and refusing to create it again.
//!
//! Edge can still name a deleted Instance, from an open IMAP connection or a cached route, and
//! both the Instance Database and Message Storage create what they are missing. A marker file
//! named after the Instance outlives its data so such a request cannot bring any of it back.
//! Instance IDs are never used again.
//!
//! Deletion writes the marker before it removes anything. Writers look for it after they create
//! a file, and remove that file when they find it, so either side always sees the other.

use std::{
    io::{Error, ErrorKind, Result},
    path::{Path, PathBuf},
};

use haku_id::InstanceId;
use tokio::fs;

/// Marks the Instance as deleted in this directory, durably.
pub(crate) async fn mark(directory: &Path, instance_id: InstanceId) -> Result<()> {
    fs::create_dir_all(directory).await?;
    fs::File::create(marker(directory, instance_id))
        .await?
        .sync_all()
        .await?;
    sync_directory(directory).await
}

/// Whether the Instance was deleted from this directory.
pub(crate) async fn is_marked(directory: &Path, instance_id: InstanceId) -> Result<bool> {
    fs::try_exists(marker(directory, instance_id)).await
}

/// The failure of an operation on a deleted Instance.
pub(crate) fn deleted_error() -> Error {
    Error::new(ErrorKind::NotFound, "the Instance was deleted")
}

/// Flushes a directory so a rename, new entry or removal in it survives a crash.
pub(crate) async fn sync_directory(directory: &Path) -> Result<()> {
    fs::File::open(directory).await?.sync_all().await
}

/// Accepts the absence of the file or directory an operation names.
pub(crate) fn missing_is_ok(result: Result<()>) -> Result<()> {
    match result {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn marker(directory: &Path, instance_id: InstanceId) -> PathBuf {
    directory.join(format!("{instance_id}.deleted"))
}
