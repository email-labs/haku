//! Setup shared by the storage integration tests.

use std::path::Path;

use haku_storage::InstanceId;
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

/// Opens an instance's database directly, bypassing `InstanceDatabases`.
pub async fn open_instance_database(
    directory: &Path,
    id: InstanceId,
) -> Result<SqliteConnection, sqlx::Error> {
    let options = SqliteConnectOptions::new().filename(directory.join(format!("{id}.sqlite3")));
    SqliteConnection::connect_with(&options).await
}

/// Makes every Change Counter guard in the instance's database lose, as if another write to the
/// Mail Account always committed first.
///
/// Every update of a Change Counter then affects no row.
pub async fn make_every_change_counter_guard_lose(
    directory: &Path,
    id: InstanceId,
) -> Result<(), sqlx::Error> {
    let mut connection = open_instance_database(directory, id).await?;
    sqlx::query(
        "CREATE TRIGGER every_change_counter_guard_loses
         BEFORE UPDATE OF change_counter ON mail_accounts
         BEGIN SELECT RAISE(IGNORE); END",
    )
    .execute(&mut connection)
    .await?;
    Ok(())
}
