//! Bounded per-Instance cache of WAL-mode local SQLite connection pools.

use std::{
    collections::HashMap,
    fmt,
    io::ErrorKind,
    num::NonZeroUsize,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError, Weak},
    time::{Duration, Instant},
};

use haku_id::InstanceId;
use sqlx::{
    Connection, Sqlite, SqliteConnection, SqlitePool,
    pool::PoolConnection,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};

use crate::{MIGRATIONS, instance_deletion};

/// Maximum number of Instance Database pools kept warm in a Compute process by default.
///
/// Paired with [`MAX_CONNECTIONS_PER_INSTANCE`] (4 connections, up to 3 file descriptors each for
/// the database, WAL and shared-memory files), 64 cached Instances stay at or below 768 open
/// descriptors in the worst case, safely under a default 1024 soft `RLIMIT_NOFILE` limit.
pub(crate) const DEFAULT_MAX_CACHED_INSTANCES: NonZeroUsize =
    NonZeroUsize::new(64).expect("default cached Instance limit is non-zero");

/// Maximum concurrent SQLite connections held in one Instance's pool.
///
/// Four connections allow concurrent WAL readers alongside a single writer while bounding both
/// file descriptor usage and write-lock contention on Change Counter retries.
const MAX_CONNECTIONS_PER_INSTANCE: u32 = 4;

/// How long an unused Instance pool remains cached before idle eviction closes it.
///
/// Five minutes keeps active Instances warm across bursts without retaining open descriptors
/// indefinitely for quiet Instances.
pub(crate) const DEFAULT_IDLE_EVICTION_TIMEOUT: Duration = Duration::from_mins(5);

/// How long SQLite waits on a locked Instance Database before returning `SQLITE_BUSY`.
///
/// Ten seconds absorbs transient multi-writer `BEGIN IMMEDIATE` contention on the same Instance
/// during Change Counter retries without masking wedged locks indefinitely.
const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(10);

/// How long an operation waits for a connection slot from an Instance's pool under burst load.
///
/// Thirty seconds exceeds [`SQLITE_BUSY_TIMEOUT`] so queued tasks wait for active transactions to
/// commit and release their pooled connections rather than failing prematurely.
const POOL_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(30);

/// Number of per-Instance initialization lock entries held before dead weak references are pruned.
///
/// Internal tuning bound matching `infra/compute`'s per-account lock maps so the lock table stays
/// bounded without rescanning on every cache miss.
const LOCK_PRUNE_THRESHOLD: usize = 1024;

/// Suffixes of the main SQLite file, any leftover rollback journal, and WAL sidecars removed
/// when deleting an Instance.
const SQLITE_FILE_SUFFIXES: [&str; 4] =
    ["sqlite3", "sqlite3-journal", "sqlite3-wal", "sqlite3-shm"];

/// Clock source injected by the caller so idle eviction does not read the global clock directly.
pub(crate) type Clock = Arc<dyn Fn() -> Instant + Send + Sync>;

/// Identifies the on-disk database file so external deletion or replacement invalidates a cached pool.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct FileIdentity {
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
}

impl FileIdentity {
    #[cfg(unix)]
    fn from_metadata(metadata: &std::fs::Metadata) -> Self {
        use std::os::unix::fs::MetadataExt;
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }

    #[cfg(not(unix))]
    fn from_metadata(_metadata: &std::fs::Metadata) -> Self {
        Self {}
    }
}

#[derive(Debug)]
struct CachedPool {
    pool: SqlitePool,
    file_id: FileIdentity,
}

#[derive(Debug)]
struct CacheEntry {
    cached: Arc<CachedPool>,
    last_used: Instant,
    last_access: u64,
}

struct DrainingPool {
    instance_id: InstanceId,
    drain_id: u64,
    pool: SqlitePool,
}

#[derive(Debug, Default)]
struct CacheState {
    entries: HashMap<InstanceId, CacheEntry>,
    draining: HashMap<InstanceId, Vec<(u64, SqlitePool)>>,
    instance_locks: HashMap<InstanceId, Weak<tokio::sync::Mutex<()>>>,
    access_counter: u64,
    drain_counter: u64,
}

impl CacheState {
    fn next_access(&mut self) -> u64 {
        self.access_counter = self.access_counter.wrapping_add(1);
        self.access_counter
    }

    fn track_draining(&mut self, instance_id: InstanceId, pool: SqlitePool) -> DrainingPool {
        self.drain_counter = self.drain_counter.wrapping_add(1);
        let drain_id = self.drain_counter;
        self.draining
            .entry(instance_id)
            .or_default()
            .push((drain_id, pool.clone()));
        DrainingPool {
            instance_id,
            drain_id,
            pool,
        }
    }

    fn finish_draining(&mut self, instance_id: InstanceId, drain_id: u64) {
        if let Some(list) = self.draining.get_mut(&instance_id) {
            list.retain(|(id, _)| *id != drain_id);
            if list.is_empty() {
                self.draining.remove(&instance_id);
            }
        }
    }

    fn draining_pools(&self, instance_id: InstanceId) -> Vec<SqlitePool> {
        self.draining
            .get(&instance_id)
            .map_or_default(|entries| entries.iter().map(|(_, pool)| pool.clone()).collect())
    }

    fn instance_lock(&mut self, instance_id: InstanceId) -> Arc<tokio::sync::Mutex<()>> {
        if let Some(lock) = self
            .instance_locks
            .get(&instance_id)
            .and_then(Weak::upgrade)
        {
            return lock;
        }
        if self.instance_locks.len() >= LOCK_PRUNE_THRESHOLD {
            self.instance_locks
                .retain(|_, lock| lock.strong_count() > 0);
        }
        let lock = Arc::new(tokio::sync::Mutex::new(()));
        self.instance_locks
            .insert(instance_id, Arc::downgrade(&lock));
        lock
    }

    fn lookup(
        &mut self,
        instance_id: InstanceId,
        now: Instant,
        idle_timeout: Duration,
    ) -> LookupOutcome {
        let is_expired = self
            .entries
            .get(&instance_id)
            .is_some_and(|entry| now.saturating_duration_since(entry.last_used) >= idle_timeout);
        if is_expired {
            return match self.entries.remove(&instance_id) {
                Some(entry) => {
                    let draining = self.track_draining(instance_id, entry.cached.pool.clone());
                    LookupOutcome::Expired(draining)
                }
                None => LookupOutcome::Miss,
            };
        }
        let access = self.next_access();
        match self.entries.get_mut(&instance_id) {
            Some(entry) => {
                entry.last_used = now;
                entry.last_access = access;
                LookupOutcome::Hit(Arc::clone(&entry.cached))
            }
            None => LookupOutcome::Miss,
        }
    }

    fn insert(
        &mut self,
        instance_id: InstanceId,
        cached: Arc<CachedPool>,
        now: Instant,
        max_cached_instances: NonZeroUsize,
        idle_timeout: Duration,
    ) -> Vec<DrainingPool> {
        let mut evicted = Vec::new();
        let access = self.next_access();
        if let Some(previous) = self.entries.insert(
            instance_id,
            CacheEntry {
                cached,
                last_used: now,
                last_access: access,
            },
        ) {
            evicted.push(self.track_draining(instance_id, previous.cached.pool.clone()));
        }
        evicted.extend(self.take_idle_except(Some(instance_id), now, idle_timeout));
        while self.entries.len() > max_cached_instances.get() {
            let Some(victim) = self
                .entries
                .iter()
                .filter(|&(&key, _)| key != instance_id)
                .min_by_key(|(_, entry)| entry.last_access)
                .map(|(&key, _)| key)
            else {
                break;
            };
            if let Some(removed) = self.entries.remove(&victim) {
                evicted.push(self.track_draining(victim, removed.cached.pool.clone()));
            }
        }
        evicted
    }

    fn take_idle_except(
        &mut self,
        keep: Option<InstanceId>,
        now: Instant,
        idle_timeout: Duration,
    ) -> Vec<DrainingPool> {
        let expired: Vec<InstanceId> = self
            .entries
            .iter()
            .filter(|&(&key, entry)| {
                Some(key) != keep && now.saturating_duration_since(entry.last_used) >= idle_timeout
            })
            .map(|(&key, _)| key)
            .collect();
        let mut drained = Vec::with_capacity(expired.len());
        for key in expired {
            if let Some(entry) = self.entries.remove(&key) {
                drained.push(self.track_draining(key, entry.cached.pool.clone()));
            }
        }
        drained
    }

    fn remove_if_same(
        &mut self,
        instance_id: InstanceId,
        stale: &Arc<CachedPool>,
    ) -> Option<DrainingPool> {
        let same = self
            .entries
            .get(&instance_id)
            .is_some_and(|entry| Arc::ptr_eq(&entry.cached, stale));
        if same {
            self.entries
                .remove(&instance_id)
                .map(|entry| self.track_draining(instance_id, entry.cached.pool.clone()))
        } else {
            None
        }
    }
}

enum LookupOutcome {
    Hit(Arc<CachedPool>),
    Expired(DrainingPool),
    Miss,
}

/// Bounded per-Instance cache of local SQLite connection pools.
pub(crate) struct PoolCache {
    directory: PathBuf,
    max_cached_instances: NonZeroUsize,
    idle_timeout: Duration,
    clock: Clock,
    state: Arc<Mutex<CacheState>>,
}

impl fmt::Debug for PoolCache {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PoolCache")
            .field("directory", &self.directory)
            .field("max_cached_instances", &self.max_cached_instances)
            .field("idle_timeout", &self.idle_timeout)
            .field("cached_instances", &self.cached_instance_count())
            .finish_non_exhaustive()
    }
}

impl PoolCache {
    pub(crate) fn new(
        directory: PathBuf,
        max_cached_instances: NonZeroUsize,
        idle_timeout: Duration,
        clock: Clock,
    ) -> Self {
        Self {
            directory,
            max_cached_instances,
            idle_timeout,
            clock,
            state: Arc::new(Mutex::default()),
        }
    }

    pub(crate) fn cached_instance_count(&self) -> usize {
        self.lock_state().entries.len()
    }

    pub(crate) async fn acquire(
        &self,
        instance_id: InstanceId,
        create_if_missing: bool,
    ) -> Result<PoolConnection<Sqlite>, sqlx::Error> {
        let path = self.database_path(instance_id);
        if let Some(connection) = self.try_acquire_cached(instance_id, &path).await? {
            return Ok(connection);
        }
        self.open_and_cache(instance_id, &path, create_if_missing)
            .await
    }

    pub(crate) async fn delete_instance(&self, instance_id: InstanceId) -> std::io::Result<()> {
        let instance_lock = self.lock_state().instance_lock(instance_id);
        let _guard = instance_lock.lock().await;
        // Write the durable deletion marker before closing pools or removing files so
        // concurrent openers always observe the deletion.
        instance_deletion::mark(&self.directory, instance_id).await?;
        let (removed, draining) = {
            let mut state = self.lock_state();
            let removed = state
                .entries
                .remove(&instance_id)
                .map(|entry| state.track_draining(instance_id, entry.cached.pool.clone()));
            let draining = state.draining_pools(instance_id);
            (removed, draining)
        };
        if let Some(removed) = removed {
            self.close_draining(vec![removed]).await;
        }
        for pool in draining {
            pool.close().await;
        }
        remove_database_files(&self.directory, instance_id).await?;
        instance_deletion::sync_directory(&self.directory).await?;
        Ok(())
    }

    pub(crate) async fn evict_idle(&self) -> usize {
        let now = (self.clock)();
        let evicted = self
            .lock_state()
            .take_idle_except(None, now, self.idle_timeout);
        let count = evicted.len();
        self.close_draining(evicted).await;
        count
    }

    fn lock_state(&self) -> std::sync::MutexGuard<'_, CacheState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn database_path(&self, instance_id: InstanceId) -> PathBuf {
        self.directory.join(format!("{instance_id}.sqlite3"))
    }

    async fn try_acquire_cached(
        &self,
        instance_id: InstanceId,
        path: &Path,
    ) -> Result<Option<PoolConnection<Sqlite>>, sqlx::Error> {
        let now = (self.clock)();
        let outcome = self
            .lock_state()
            .lookup(instance_id, now, self.idle_timeout);
        let cached = match outcome {
            LookupOutcome::Hit(cached) => cached,
            LookupOutcome::Expired(expired) => {
                self.close_draining(vec![expired]).await;
                return Ok(None);
            }
            LookupOutcome::Miss => return Ok(None),
        };
        if instance_deletion::is_marked(&self.directory, instance_id).await? {
            self.evict_stale(instance_id, &cached).await;
            remove_database_files(&self.directory, instance_id).await?;
            return Err(instance_deletion::deleted_error().into());
        }
        let current_identity = match read_file_identity(path).await {
            Ok(identity) => identity,
            Err(error) => {
                self.evict_stale(instance_id, &cached).await;
                return Err(sqlx::Error::Io(error));
            }
        };
        if current_identity != Some(cached.file_id) {
            self.evict_stale(instance_id, &cached).await;
            return Ok(None);
        }
        match cached.pool.acquire().await {
            Ok(connection) => Ok(Some(connection)),
            Err(sqlx::Error::PoolClosed) => Ok(None),
            Err(error) => Err(error),
        }
    }

    async fn evict_stale(&self, instance_id: InstanceId, stale: &Arc<CachedPool>) {
        let removed = self.lock_state().remove_if_same(instance_id, stale);
        if let Some(removed) = removed {
            self.close_draining(vec![removed]).await;
        }
    }

    async fn open_and_cache(
        &self,
        instance_id: InstanceId,
        path: &Path,
        create_if_missing: bool,
    ) -> Result<PoolConnection<Sqlite>, sqlx::Error> {
        let instance_lock = self.lock_state().instance_lock(instance_id);
        let guard = instance_lock.lock().await;
        if let Some(connection) = self.try_acquire_cached(instance_id, path).await? {
            return Ok(connection);
        }
        if instance_deletion::is_marked(&self.directory, instance_id).await? {
            return Err(instance_deletion::deleted_error().into());
        }
        let (pool, connection, file_id) = open_migrated_pool(
            &self.directory,
            instance_id,
            path,
            create_if_missing,
            self.idle_timeout,
        )
        .await?;
        let now = (self.clock)();
        let evicted = self.lock_state().insert(
            instance_id,
            Arc::new(CachedPool { pool, file_id }),
            now,
            self.max_cached_instances,
            self.idle_timeout,
        );
        drop(guard);
        self.close_draining(evicted).await;
        Ok(connection)
    }

    async fn close_draining(&self, victims: Vec<DrainingPool>) {
        // Spawn one task per evicted pool so cancelling the caller's future never
        // leaves an unclosed pool or a leaked entry in `state.draining`.
        let handles: Vec<_> = victims
            .into_iter()
            .map(|victim| {
                let state = Arc::clone(&self.state);
                tokio::spawn(async move {
                    victim.pool.close().await;
                    state
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .finish_draining(victim.instance_id, victim.drain_id);
                })
            })
            .collect();
        for handle in handles {
            match handle.await {
                Err(error) if error.is_panic() => std::panic::resume_unwind(error.into_panic()),
                // Cancellation only happens during Tokio runtime shutdown, when the process is
                // already tearing down and dropping all pooled connections.
                Ok(()) | Err(_) => {}
            }
        }
    }

    #[cfg(test)]
    fn draining_count(&self, instance_id: InstanceId) -> usize {
        self.lock_state()
            .draining
            .get(&instance_id)
            .map_or(0, Vec::len)
    }
}

async fn remove_database_files(directory: &Path, instance_id: InstanceId) -> std::io::Result<()> {
    for suffix in SQLITE_FILE_SUFFIXES {
        let path = directory.join(format!("{instance_id}.{suffix}"));
        instance_deletion::missing_is_ok(tokio::fs::remove_file(path).await)?;
    }
    Ok(())
}

async fn open_migrated_pool(
    directory: &Path,
    instance_id: InstanceId,
    path: &Path,
    create_if_missing: bool,
    idle_timeout: Duration,
) -> Result<(SqlitePool, PoolConnection<Sqlite>, FileIdentity), sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(create_if_missing)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .busy_timeout(SQLITE_BUSY_TIMEOUT)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(MAX_CONNECTIONS_PER_INSTANCE)
        .min_connections(0)
        .idle_timeout(Some(idle_timeout))
        .acquire_timeout(POOL_ACQUIRE_TIMEOUT)
        .connect_with(options)
        .await?;
    // Re-check after opening/creating the file so a concurrent deletion in another
    // process is always observed and any newly created files are cleaned up.
    if instance_deletion::is_marked(directory, instance_id).await? {
        pool.close().await;
        remove_database_files(directory, instance_id).await?;
        return Err(instance_deletion::deleted_error().into());
    }
    let mut connection = match pool.acquire().await {
        Ok(connection) => connection,
        Err(error) => {
            pool.close().await;
            return Err(error);
        }
    };
    if let Err(error) = migrate(&mut connection).await {
        drop(connection);
        pool.close().await;
        return Err(error);
    }
    let file_id = match read_file_identity(path).await {
        Ok(Some(file_id)) => file_id,
        Ok(None) => {
            drop(connection);
            pool.close().await;
            return Err(sqlx::Error::Io(std::io::Error::new(
                ErrorKind::NotFound,
                "Instance Database disappeared after opening",
            )));
        }
        Err(error) => {
            drop(connection);
            pool.close().await;
            return Err(sqlx::Error::Io(error));
        }
    };
    Ok((pool, connection, file_id))
}

async fn migrate(connection: &mut SqliteConnection) -> Result<(), sqlx::Error> {
    let version = sqlx::query_scalar::<_, i32>("PRAGMA user_version")
        .fetch_one(&mut *connection)
        .await?;
    if usize::try_from(version).is_ok_and(|version| version == MIGRATIONS.len()) {
        return Ok(());
    }
    // Reserve the write lock before reading the version again so two
    // Compute processes cannot both apply the same migration.
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    let version = sqlx::query_scalar::<_, i32>("PRAGMA user_version")
        .fetch_one(&mut *transaction)
        .await?;
    let pending = usize::try_from(version)
        .ok()
        .and_then(|version| MIGRATIONS.get(version..))
        .ok_or_else(|| sqlx::Error::Protocol("unsupported instance schema version".into()))?;
    for migration in pending {
        sqlx::raw_sql(*migration).execute(&mut *transaction).await?;
    }
    if !pending.is_empty() {
        sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
            "PRAGMA user_version = {}",
            MIGRATIONS.len()
        )))
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

async fn read_file_identity(path: &Path) -> std::io::Result<Option<FileIdentity>> {
    match tokio::fs::metadata(path).await {
        Ok(metadata) => Ok(Some(FileIdentity::from_metadata(&metadata))),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use std::{
        num::NonZeroUsize,
        sync::Arc,
        time::{Duration, Instant},
    };

    use haku_id::InstanceId;

    use super::{PoolCache, SQLITE_BUSY_TIMEOUT};

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    fn instance(id: u128) -> InstanceId {
        InstanceId::from_u128(id)
    }

    #[tokio::test]
    async fn pooled_connection_configures_wal_full_sync_busy_timeout_and_foreign_keys() -> TestResult
    {
        let directory = tempfile::tempdir()?;
        let cache = PoolCache::new(
            directory.path().to_owned(),
            NonZeroUsize::new(4).expect("test cache capacity 4 is non-zero"),
            Duration::from_mins(1),
            Arc::new(Instant::now),
        );
        let mut connection = cache.acquire(instance(1), true).await?;

        let journal_mode: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&mut *connection)
            .await?;
        let synchronous: i64 = sqlx::query_scalar("PRAGMA synchronous")
            .fetch_one(&mut *connection)
            .await?;
        let busy_timeout: i64 = sqlx::query_scalar("PRAGMA busy_timeout")
            .fetch_one(&mut *connection)
            .await?;
        let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(&mut *connection)
            .await?;

        assert_eq!(journal_mode.to_ascii_lowercase(), "wal");
        assert_eq!(synchronous, 2, "FULL synchronous mode is 2 in SQLite");
        assert_eq!(
            busy_timeout,
            i64::try_from(SQLITE_BUSY_TIMEOUT.as_millis())?
        );
        assert_eq!(foreign_keys, 1, "foreign_keys must remain enabled");
        Ok(())
    }

    #[tokio::test]
    async fn delete_instance_waits_for_evicted_draining_pool_before_unlinking_files() -> TestResult
    {
        let directory = tempfile::tempdir()?;
        let cache = Arc::new(PoolCache::new(
            directory.path().to_owned(),
            NonZeroUsize::new(1).expect("test cache capacity 1 is non-zero"),
            Duration::from_mins(1),
            Arc::new(Instant::now),
        ));
        let first = instance(1);
        let second = instance(2);
        let first_db = directory.path().join(format!("{first}.sqlite3"));

        // Hold an active connection on `first` so its pool cannot close until released.
        let held = cache.acquire(first, true).await?;
        assert!(tokio::fs::try_exists(&first_db).await?);

        // Evict `first` via LRU while its connection is still checked out, and wait
        // deterministically until `first` has moved from the live cache into `draining`.
        let evict_cache = Arc::clone(&cache);
        let evict_task = tokio::spawn(async move { evict_cache.acquire(second, true).await });
        tokio::time::timeout(Duration::from_secs(5), async {
            while cache.draining_count(first) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await?;
        assert_eq!(cache.cached_instance_count(), 1);
        assert_eq!(cache.draining_count(first), 1);

        // Start deleting `first` now that it is definitely evicted and draining;
        // it must wait for the draining pool to close before unlinking the files.
        let delete_cache = Arc::clone(&cache);
        let mut delete_task =
            tokio::spawn(async move { delete_cache.delete_instance(first).await });

        tokio::select! {
            _ = &mut delete_task => {
                return Err("delete_instance unlinked files while an evicted pool connection was still open".into());
            }
            () = tokio::time::sleep(Duration::from_millis(50)) => {}
        }
        assert!(
            tokio::fs::try_exists(&first_db).await?,
            "database file must remain on disk until the draining pool finishes closing"
        );

        drop(held);
        let second_conn = evict_task.await??;
        drop(second_conn);
        delete_task.await??;
        assert_eq!(cache.draining_count(first), 0);
        assert!(!tokio::fs::try_exists(&first_db).await?);
        Ok(())
    }

    #[tokio::test]
    async fn cancelling_evicting_caller_still_closes_and_clears_draining_pool() -> TestResult {
        let directory = tempfile::tempdir()?;
        let cache = Arc::new(PoolCache::new(
            directory.path().to_owned(),
            NonZeroUsize::new(1).expect("test cache capacity 1 is non-zero"),
            Duration::from_mins(1),
            Arc::new(Instant::now),
        ));
        let first = instance(1);
        let second = instance(2);

        let held = cache.acquire(first, true).await?;
        let evict_cache = Arc::clone(&cache);
        let evict_task = tokio::spawn(async move { evict_cache.acquire(second, true).await });
        tokio::time::timeout(Duration::from_secs(5), async {
            while cache.draining_count(first) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await?;

        // Abort the evicting caller while the draining pool is still open.
        evict_task.abort();
        let _aborted = evict_task.await;
        drop(held);

        // The spawned drain task must still finish closing and clear `draining`.
        tokio::time::timeout(Duration::from_secs(5), async {
            while cache.draining_count(first) > 0 {
                tokio::task::yield_now().await;
            }
        })
        .await?;
        assert_eq!(cache.draining_count(first), 0);
        Ok(())
    }
}
