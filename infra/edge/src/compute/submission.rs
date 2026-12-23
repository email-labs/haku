//! Streams one SMTP Submission over Edge's authenticated Compute connection.

use haku_contract::{
    RECEIVED_WITH_HEADER, SUBMISSION_ENVELOPE_HEADER, SUBMIT_MESSAGE_PATH, SmtpSubmission,
};
use haku_core::submission::{SubmissionOutcome, SubmissionRejection};
use haku_id::SubmissionId;
use haku_protocol::smtp::TransmissionProtocol;
use reqwest::header::HeaderValue;

use super::{CALL_EVENTS, Compute, call::CallFailure, stream::StreamUpload};

/// One streamed DATA transaction and its final reply.
///
/// Dropping it before [`Self::finish`] fails the upload, so Compute cannot accept part of a
/// Message.
pub(crate) struct SubmissionUpload {
    submission_id: SubmissionId,
    upload: StreamUpload,
}

impl Compute {
    pub(crate) fn submit_message(
        &self,
        envelope: &SmtpSubmission,
        protocol: TransmissionProtocol,
    ) -> Result<SubmissionUpload, SubmissionRejection> {
        let metadata =
            serde_json::to_string(envelope).map_err(|_cause| SubmissionRejection::Unavailable)?;
        let mut metadata =
            HeaderValue::try_from(metadata).map_err(|_cause| SubmissionRejection::Unavailable)?;
        metadata.set_sensitive(true);
        let request = self
            .client
            .post(self.endpoint(SUBMIT_MESSAGE_PATH))
            .header(SUBMISSION_ENVELOPE_HEADER, metadata)
            .header(RECEIVED_WITH_HEADER, protocol.as_str());
        Ok(SubmissionUpload {
            submission_id: envelope.submission_id,
            upload: self.start_upload(SUBMIT_MESSAGE_PATH, request),
        })
    }
}

impl SubmissionUpload {
    pub(crate) async fn send(&self, bytes: Vec<u8>) -> Result<(), SubmissionRejection> {
        self.upload.send(bytes).await.map_err(|failure| {
            self.log_failure(&failure);
            SubmissionRejection::Unavailable
        })
    }

    pub(crate) async fn finish(mut self) -> SubmissionOutcome {
        let outcome = match self.reply().await {
            Ok(outcome) => outcome,
            Err(failure) => {
                self.log_failure(&failure);
                return if failure.precedes_end_of_body() {
                    SubmissionOutcome::Rejected(SubmissionRejection::Unavailable)
                } else {
                    SubmissionOutcome::Unknown
                };
            }
        };
        match outcome {
            SubmissionOutcome::Accepted(id) if id != self.submission_id => {
                self.log_unknown("Compute accepted another Submission", false);
                SubmissionOutcome::Unknown
            }
            SubmissionOutcome::Unknown => {
                self.log_unknown("Compute does not know the outcome", false);
                SubmissionOutcome::Unknown
            }
            SubmissionOutcome::Accepted(_) | SubmissionOutcome::Rejected(_) => outcome,
        }
    }

    /// Reads the final reply, all of which must arrive within the limit other streams have for
    /// starting to answer, because RFC 5321 §4.5.3.2.6 lets the client stop waiting then.
    async fn reply(&mut self) -> Result<SubmissionOutcome, CallFailure> {
        let answer = self.upload.finish().await?.successful()?;
        answer.json_before(self.upload.call.answer_deadline()).await
    }

    fn log_failure(&self, failure: &CallFailure) {
        if matches!(failure, CallFailure::BodyStalled) {
            tracing::warn!(
                event = "submission.upload_timed_out",
                request_id = %self.upload.call.request_id(),
                submission_id = %self.submission_id,
                timed_out = true,
                "Timed out sending Submission to Compute"
            );
        } else if failure.precedes_end_of_body() {
            self.upload.call.log_failure(failure, CALL_EVENTS);
        } else {
            self.log_unknown(failure, failure.is_timeout());
        }
    }

    fn log_unknown(&self, error: impl std::fmt::Display, timed_out: bool) {
        tracing::warn!(
            event = "submission.commit_unknown",
            request_id = %self.upload.call.request_id(),
            submission_id = %self.submission_id,
            timed_out,
            %error,
            "Submission commit could not be determined"
        );
    }

    pub(crate) fn reject_oversized(self, mail_account: &haku_contract::MailAccountAccess) {
        tracing::info!(
            event = "submission.rejected",
            request_id = %self.upload.call.request_id(),
            instance_id = %mail_account.instance_id,
            mail_account_id = %mail_account.mail_account_id,
            submission_id = %self.submission_id,
            reason = SubmissionRejection::TooLarge.as_str(),
            "Submission exceeded the size limit"
        );
    }
}

#[cfg(test)]
mod tests;
