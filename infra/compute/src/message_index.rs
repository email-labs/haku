//! Metadata indexed when a Message is added to a Mail Account.

use haku_id::MessageId;
use haku_storage::{MessageObjectKey, NewMessage};
use mail_parser::{Message, MessageParser};

/// Parses the stored bytes once for both the search index and IMAP metadata.
pub(crate) fn index_message(id: MessageId, bytes: &[u8], received_at: i64) -> NewMessage {
    let parsed = MessageParser::new().parse(bytes);
    let headers = parsed
        .as_ref()
        .map_or_else(MessageHeaders::default, MessageHeaders::from_parsed);
    NewMessage {
        id,
        message_object: MessageObjectKey::of(bytes),
        size: u64::try_from(bytes.len()).unwrap_or(u64::MAX),
        received_at,
        subject: headers.subject,
        header_message_id: headers.message_id,
        references: headers.references,
        headers: headers.headers,
        sent_date: headers.sent_date,
        imap_metadata: haku_protocol::imap::parsed_message_metadata(parsed.as_ref()),
    }
}

/// The headers and metadata extracted from a stored RFC 5322 message.
#[derive(Debug, Default, Eq, PartialEq)]
pub(crate) struct MessageHeaders {
    pub(crate) subject: Option<String>,
    pub(crate) message_id: Option<String>,
    references: Vec<String>,
    headers: Vec<(String, String)>,
    sent_date: Option<String>,
}

impl MessageHeaders {
    pub(crate) fn parse(message: &[u8]) -> Self {
        MessageParser::new()
            .parse_headers(message)
            .as_ref()
            .map_or_else(Self::default, Self::from_parsed)
    }

    fn from_parsed(parsed: &Message<'_>) -> Self {
        let mut references: Vec<String> = Vec::new();
        for id in parsed
            .in_reply_to()
            .iter()
            .flat_map(mail_parser::TextList::iter)
            .chain(
                parsed
                    .references()
                    .iter()
                    .flat_map(mail_parser::TextList::iter),
            )
        {
            if !references.iter().any(|known| known == id) {
                references.push(id.to_owned());
            }
        }
        let headers = parsed
            .headers()
            .iter()
            .map(|header| {
                let name = header.name().as_str().to_ascii_lowercase();
                let value = header
                    .parse_as(mail_parser::HeaderForm::Text)
                    .value()
                    .as_text()
                    .unwrap_or_default()
                    .to_owned();
                (name, value)
            })
            .collect();
        let sent_date = parsed
            .date()
            .filter(mail_parser::DateTime::is_valid)
            .map(|date| format!("{:04}-{:02}-{:02}", date.year, date.month, date.day));
        Self {
            subject: parsed.subject().map(str::to_owned),
            message_id: parsed.message_id().map(str::to_owned),
            references,
            headers,
            sent_date,
        }
    }
}

#[cfg(test)]
mod tests {
    use haku_id::MessageId;

    use super::index_message;

    #[test]
    fn indexes_decoded_headers_date_and_unique_threading_keys() {
        let message = index_message(
            MessageId::from_u128(0),
            b"Subject: =?utf-8?q?Re:_caf=C3=A9?=\r\nMessage-ID: <3@example.test>\r\n\
              In-Reply-To: <2@example.test>\r\n\
              References: <1@example.test> <2@example.test>\r\n\
              Date: Fri, 4 Dec 2026 23:59:59 -0700\r\n\r\nbody\r\n",
            1,
        );
        assert_eq!(message.subject.as_deref(), Some("Re: café"));
        assert_eq!(message.header_message_id.as_deref(), Some("3@example.test"));
        assert_eq!(message.references, ["2@example.test", "1@example.test"]);
        assert_eq!(message.sent_date.as_deref(), Some("2026-12-04"));
        assert!(
            message
                .headers
                .contains(&("subject".to_owned(), "Re: café".to_owned()))
        );
    }

    #[test]
    fn a_message_without_headers_has_no_threading_keys() {
        let message = index_message(MessageId::from_u128(0), b"", 1);
        assert!(message.subject.is_none());
        assert!(message.header_message_id.is_none());
        assert_eq!(message.references, Vec::<String>::new());
    }
}
