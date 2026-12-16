//! Exercises JMAP message parsing and subject normalization in WebAssembly.

use haku_core::thread::base_subject;
use haku_protocol::jmap::email::{EmailGetArguments, EmailRecord};

fn main() {
    let message =
        b"From: sender@example.test\r\nSubject: Re: Quarterly plan\r\n\r\nSmoke test.\r\n";
    let arguments: EmailGetArguments =
        serde_json::from_str(r#"{"accountId":"smoke","properties":["subject"]}"#)
            .expect("the fixture is a valid Email/get argument object");
    let projection = arguments
        .projection()
        .expect("Email/get supports the subject property");
    let record = EmailRecord {
        id: "email",
        blob_id: "blob",
        thread_id: "thread",
        mailbox_ids: &[],
        keywords: &[],
        size: message.len() as u64,
        received_at: 0,
    };
    let email = projection.email(&record, Some(message));
    let subject = email["subject"]
        .as_str()
        .expect("the fixture has a valid Subject header");

    assert_eq!(subject, "Re: Quarterly plan");
    assert_eq!(base_subject(subject), "quarterly plan");
}
