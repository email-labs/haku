//! Reads one stored Message for IMAP `FETCH` and saves one for `APPEND`.

use base64::{Engine as _, engine::general_purpose::STANDARD};
use haku_contract::{
    APPEND_MESSAGE_PATH, APPEND_REQUEST_HEADER, AppendMessageRequest, MailAccountAccess,
    READ_MESSAGE_PATH, ReadMessageRequest,
};
use haku_core::{imap::AppendOutcome, message::Uid};
use haku_id::MailboxId;
use haku_protocol::imap::AppendRequest;
use tokio::time::timeout;

use super::{
    CALL_EVENTS, Compute,
    call::{CallFailure, FailureEvents},
    stream::{ANSWER_PART_TIMEOUT, StreamAnswer, StreamCall, StreamUpload},
};

/// Size of the parts an `APPEND` is sent in. Compute has a limit for each part, so they are small
/// enough for a slow connection that keeps moving to stay well within it.
const APPEND_PART_SIZE: usize = 64 * 1024;

/// Event names of a Message whose content stopped arriving after Compute started to send it.
const CONTENT_EVENTS: FailureEvents = FailureEvents {
    failed: "message.read_failed",
    invalid_answer: "message.read_failed",
};

impl Compute {
    /// Reads a stored message; `None` when it is gone or Compute could not answer.
    pub(crate) async fn read_message(
        &self,
        access: &MailAccountAccess,
        mailbox_id: MailboxId,
        uid: Uid,
    ) -> Option<Vec<u8>> {
        let request = ReadMessageRequest {
            mail_account: *access,
            mailbox_id,
            uid,
        };
        let request = self
            .client
            .post(self.endpoint(READ_MESSAGE_PATH))
            .json(&request);
        let mut call = self.start_stream(READ_MESSAGE_PATH, request);
        let answer = start_of_message(&mut call)
            .await
            .map_err(|failure| call.log_failure(&failure, CALL_EVENTS))
            .ok()?;
        answer
            .bytes()
            .await
            .map_err(|failure| call.log_failure(&failure, CONTENT_EVENTS))
            .ok()
    }

    /// Appends a message to a mailbox; `None` when Compute could not answer.
    ///
    /// Compute may still have saved the message then, so the append is never sent again.
    pub(crate) async fn append_message(
        &self,
        access: &MailAccountAccess,
        request: AppendRequest,
    ) -> Option<AppendOutcome> {
        let metadata = AppendMessageRequest {
            mail_account: *access,
            mailbox_name: request.mailbox_name,
            received_at: request.received_at,
            deleted: request.deleted,
            keywords: request.keywords,
        };
        let Ok(metadata) = serde_json::to_vec(&metadata) else {
            tracing::warn!(
                event = "append.encode_failed",
                "cannot encode append metadata"
            );
            return None;
        };
        let append = self
            .client
            .post(self.endpoint(APPEND_MESSAGE_PATH))
            .header(APPEND_REQUEST_HEADER, STANDARD.encode(metadata));
        let mut upload = self.start_upload(APPEND_MESSAGE_PATH, append);
        send_append(&mut upload, &request.message)
            .await
            .map_err(|failure| upload.call.log_failure(&failure, CALL_EVENTS))
            .ok()
    }
}

/// Waits for Compute to start sending a Message.
///
/// Compute has no body to store before it answers, so the silence before the first byte has the
/// same limit as any later one, not the longer one for a reply to a whole Message.
async fn start_of_message(call: &mut StreamCall) -> Result<StreamAnswer, CallFailure> {
    timeout(ANSWER_PART_TIMEOUT, call.answer())
        .await
        .map_err(|_elapsed| CallFailure::AnswerTimedOut)??
        .successful()
}

async fn send_append(
    upload: &mut StreamUpload,
    message: &[u8],
) -> Result<AppendOutcome, CallFailure> {
    for part in message.chunks(APPEND_PART_SIZE) {
        upload.send(part.to_vec()).await?;
    }
    upload.finish().await?.successful()?.json().await
}

#[cfg(test)]
mod tests;
