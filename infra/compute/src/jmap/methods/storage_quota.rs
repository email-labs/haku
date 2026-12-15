//! JMAP Storage Quota reporting for the signed-in Mail Account.

use haku_core::email_address::EmailAddress;
use haku_protocol::jmap::{
    changes::ChangesArguments,
    query::GetArguments,
    request::{Arguments, MethodError, MethodErrorKind},
    set::resolve_creation_id,
    state::State,
};
use haku_storage::{InstanceDatabases, InstanceId, MailAccountId};
use serde_json::{Map, Value, json};

use super::{Reader, get_response, properties, select, server_fail_caused_by};

/// The largest JMAP `UnsignedInt` (RFC 8620 section 1.4).
/// RFC 9425 requires a numeric `hardLimit`, so unlimited uses this ceiling.
const MAX_UNSIGNED_INT: u64 = (1 << 53) - 1;

const PROPERTIES: [&str; 10] = [
    "id",
    "resourceType",
    "used",
    "hardLimit",
    "scope",
    "name",
    "types",
    "warnLimit",
    "softLimit",
    "description",
];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct StorageQuota {
    counter: State,
    used: u64,
    hard_limit: u64,
}

impl StorageQuota {
    async fn read(
        databases: &InstanceDatabases,
        registry: Option<&sqlx::PgPool>,
        instance_id: InstanceId,
        mail_account_id: &MailAccountId,
    ) -> Result<Self, sqlx::Error> {
        let snapshot = databases
            .mail_account_storage_snapshot(instance_id, mail_account_id)
            .await?;
        let limit = match registry {
            Some(registry) => {
                mail_account_storage_limit(registry, instance_id, &snapshot.address).await?
            }
            None => None,
        };
        Ok(Self {
            counter: State::new(snapshot.change_counter),
            used: snapshot.used.min(MAX_UNSIGNED_INT),
            hard_limit: limit.unwrap_or(MAX_UNSIGNED_INT).min(MAX_UNSIGNED_INT),
        })
    }

    fn state(self) -> String {
        // Registry limit changes do not advance the Instance Database's Change Counter.
        format!("{}-{}-{}", self.counter, self.used, self.hard_limit)
    }

    fn from_state(state: &str) -> Option<Self> {
        let (counter, properties) = state.split_once('-')?;
        let (used, hard_limit) = properties.split_once('-')?;
        let used = used.parse::<State>().ok()?.change_counter();
        let hard_limit = hard_limit.parse::<State>().ok()?.change_counter();
        (used <= MAX_UNSIGNED_INT && hard_limit <= MAX_UNSIGNED_INT).then_some(Self {
            counter: counter.parse().ok()?,
            used,
            hard_limit,
        })
    }

    fn object(self, id: &str) -> Value {
        json!({
            "id": id, "resourceType": "octets", "used": self.used, "hardLimit": self.hard_limit,
            "scope": "account", "name": "Mail storage", "types": ["Email"],
            "warnLimit": null, "softLimit": null, "description": null,
        })
    }
}

async fn mail_account_storage_limit(
    registry: &sqlx::PgPool,
    instance_id: InstanceId,
    address: &EmailAddress,
) -> Result<Option<u64>, sqlx::Error> {
    let bytes = sqlx::query_scalar::<_, i64>(
        "SELECT bytes FROM mail_account_storage_limits WHERE instance_id = $1 AND address = $2",
    )
    .bind(uuid::Uuid::from(instance_id))
    .bind(address.as_str())
    .fetch_optional(registry)
    .await?;
    bytes
        .map(u64::try_from)
        .transpose()
        .map_err(|cause| sqlx::Error::Decode(Box::new(cause)))
}

impl Reader<'_> {
    async fn read_storage_quota(&self) -> Result<StorageQuota, MethodError> {
        StorageQuota::read(
            self.databases,
            self.registry,
            self.instance_id,
            self.mail_account_id,
        )
        .await
        .map_err(|cause| server_fail_caused_by("cannot read Mail Account storage quota", cause))
    }

    /// Returns the account Storage Quota with the requested properties.
    pub(super) async fn storage_quota_get(
        &self,
        arguments: GetArguments,
        using_mail: bool,
        created_ids: &Map<String, Value>,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_get_size(arguments.ids.as_ref())?;
        let properties = properties(arguments.properties, &PROPERTIES)?;
        let quota = self.read_storage_quota().await?;
        let id = self.mail_account_id.as_str();
        // RFC 9425 section 4.1 hides objects whose types the client did not request.
        let (found, not_found) = match arguments.ids {
            None => (using_mail, Vec::new()),
            Some(ids) => {
                let (found, missing): (Vec<_>, Vec<_>) = ids
                    .into_iter()
                    .partition(|raw| using_mail && resolve_creation_id(raw, created_ids) == id);
                (!found.is_empty(), missing)
            }
        };
        let list = found
            .then(|| select(&quota.object(id), &properties))
            .into_iter()
            .collect();
        Ok(get_response(
            &arguments.account_id,
            quota.state(),
            list,
            not_found,
        ))
    }

    /// Reports updates to the one Storage Quota object visible to the client.
    pub(super) async fn storage_quota_changes(
        &self,
        arguments: ChangesArguments,
        using_mail: bool,
    ) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        if arguments.max_changes == Some(0) {
            return Err(MethodError::invalid_arguments(
                "maxChanges must be positive",
            ));
        }
        let since = StorageQuota::from_state(&arguments.since_state).ok_or_else(|| {
            MethodError::described(MethodErrorKind::CannotCalculateChanges, "unknown state")
        })?;
        let current = self.read_storage_quota().await?;
        if since.counter > current.counter {
            return Err(MethodError::described(
                MethodErrorKind::CannotCalculateChanges,
                "the state is newer than the server's",
            ));
        }
        let used_changed = since.used != current.used;
        let limit_changed = since.hard_limit != current.hard_limit;
        let updated = if using_mail && (used_changed || limit_changed) {
            json!([self.mail_account_id.as_str()])
        } else {
            json!([])
        };
        let updated_properties = (using_mail && used_changed && !limit_changed).then_some(["used"]);
        Ok(Map::from_iter([
            ("accountId".into(), arguments.account_id.into()),
            ("oldState".into(), arguments.since_state.into()),
            ("newState".into(), current.state().into()),
            ("hasMoreChanges".into(), false.into()),
            ("created".into(), json!([])),
            ("updated".into(), updated),
            ("destroyed".into(), json!([])),
            ("updatedProperties".into(), json!(updated_properties)),
        ]))
    }
}
