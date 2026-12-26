//! JMAP Thread methods.

use haku_id::ThreadId;
use haku_protocol::jmap::{
    query::GetArguments,
    request::{Arguments, MethodError, MethodErrorKind, decode_arguments},
    state::State,
};
use haku_storage::DataType;
use serde_json::json;

use super::{Reader, get_response, parse_ids, properties, select, server_fail_caused_by};

/// The Thread properties (RFC 8621 section 3).
const THREAD_PROPERTIES: [&str; 2] = ["id", "emailIds"];

impl Reader<'_> {
    pub(super) async fn thread_call(
        &self,
        name: &str,
        arguments: Arguments,
    ) -> Result<Arguments, MethodError> {
        match name {
            "Thread/get" => self.thread_get(decode_arguments(arguments)?).await,
            "Thread/changes" => {
                self.changes(&decode_arguments(arguments)?, DataType::Thread, None)
                    .await
            }
            _ => Err(MethodError::new(MethodErrorKind::UnknownMethod)),
        }
    }

    async fn thread_get(&self, arguments: GetArguments) -> Result<Arguments, MethodError> {
        self.check_account(&arguments.account_id)?;
        self.check_get_size(arguments.ids.as_ref())?;
        let properties = properties(arguments.properties, &THREAD_PROPERTIES)?;
        let ids = match arguments.ids {
            Some(ids) => ids,
            None => self.all_email_ids(true).await?,
        };
        self.check_get_size(Some(&ids))?;
        let (thread_ids, mut not_found) = parse_ids::<ThreadId>(&ids);
        let snapshot = self
            .databases
            .threads(self.instance_id, self.mail_account_id, &thread_ids)
            .await
            .map_err(|cause| server_fail_caused_by("cannot read threads", cause))?;
        let found: Vec<String> = snapshot
            .threads
            .iter()
            .map(|(id, _)| id.to_string())
            .collect();
        not_found.extend(
            thread_ids
                .iter()
                .map(ToString::to_string)
                .filter(|id| !found.contains(id)),
        );
        let list = snapshot
            .threads
            .iter()
            .map(|(id, emails)| {
                let thread = json!({
                    "id": id.to_string(),
                    "emailIds": emails.iter().map(ToString::to_string).collect::<Vec<_>>(),
                });
                select(&thread, &properties)
            })
            .collect();
        Ok(get_response(
            &arguments.account_id,
            State::new(snapshot.change_counter),
            list,
            not_found,
        ))
    }
}
