//! Streams one inbound Message to Compute.

use std::net::IpAddr;

use haku_contract::{
    CLIENT_IP_HEADER, DELIVER_MESSAGE_PATH, DeliveryRecipient, HELO_HEADER,
    INSTANCE_STORAGE_QUOTA_SCOPE, MAIL_FROM_HEADER, RECEIVED_BY_HEADER, RECEIVED_WITH_HEADER,
    RECIPIENTS_HEADER, STORAGE_QUOTA_SCOPE_HEADER, format_recipients,
};
use haku_protocol::smtp::TransmissionProtocol;
use reqwest::StatusCode;

use super::{
    Compute,
    call::{CallFailure, FailureEvents},
    stream::{StreamAnswer, StreamUpload},
};

const DELIVERY_EVENTS: FailureEvents = FailureEvents {
    failed: "message.delivery_failed",
    invalid_answer: "message.delivery_failed",
};

/// The SMTP details sent with a message, for trace headers and SPF, DKIM and DMARC checks.
#[derive(Debug)]
pub(crate) struct Envelope<'a> {
    pub(crate) client_ip: IpAddr,
    pub(crate) received_by: &'a str,
    pub(crate) protocol: TransmissionProtocol,
    pub(crate) helo: &'a str,
    pub(crate) mail_from: &'a str,
    pub(crate) recipients: &'a [DeliveryRecipient],
}

/// A message being streamed to Compute, which discards what it received if this is dropped.
pub(crate) struct DeliveryUpload(StreamUpload);

/// Result of an inbound SMTP delivery to Compute.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum DeliveryOutcome {
    Stored,
    MailAccountOverStorageQuota,
    InstanceOverStorageQuota,
    /// Compute could not answer. It may still have stored the message, which it recognises by its
    /// Delivery Fingerprint when the sender retries.
    Unavailable,
}

impl Compute {
    /// Starts streaming a message with its SMTP details to Compute.
    pub(crate) fn deliver_message(&self, envelope: &Envelope<'_>) -> DeliveryUpload {
        let request = self
            .client
            .post(self.endpoint(DELIVER_MESSAGE_PATH))
            .header(RECIPIENTS_HEADER, format_recipients(envelope.recipients))
            .header(CLIENT_IP_HEADER, envelope.client_ip.to_string())
            .header(RECEIVED_BY_HEADER, envelope.received_by)
            .header(RECEIVED_WITH_HEADER, envelope.protocol.as_str())
            .header(HELO_HEADER, envelope.helo)
            .header(MAIL_FROM_HEADER, envelope.mail_from);
        DeliveryUpload(self.start_upload(DELIVER_MESSAGE_PATH, request))
    }
}

impl DeliveryUpload {
    /// Sends the next part of the message; `Err` means Compute stalled and the delivery is over.
    pub(crate) async fn send(&self, part: Vec<u8>) -> Result<(), ()> {
        self.0
            .send(part)
            .await
            .map_err(|failure| self.log_failure(&failure))
    }

    /// Ends the message and returns Compute's delivery outcome.
    pub(crate) async fn finish(mut self) -> DeliveryOutcome {
        self.0
            .finish()
            .await
            .and_then(outcome)
            .unwrap_or_else(|failure| {
                self.log_failure(&failure);
                DeliveryOutcome::Unavailable
            })
    }

    fn log_failure(&self, failure: &CallFailure) {
        self.0.call.log_failure(failure, DELIVERY_EVENTS);
    }
}

fn outcome(answer: StreamAnswer) -> Result<DeliveryOutcome, CallFailure> {
    if answer.status() != StatusCode::INSUFFICIENT_STORAGE {
        return answer.successful().map(|_stored| DeliveryOutcome::Stored);
    }
    let instance_is_full = answer
        .headers()
        .get(STORAGE_QUOTA_SCOPE_HEADER)
        .is_some_and(|scope| scope == INSTANCE_STORAGE_QUOTA_SCOPE);
    Ok(if instance_is_full {
        DeliveryOutcome::InstanceOverStorageQuota
    } else {
        DeliveryOutcome::MailAccountOverStorageQuota
    })
}

#[cfg(test)]
mod tests;
