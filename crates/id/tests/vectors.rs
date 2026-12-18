//! The shared cases in `vectors.json`, which `@haku/id` runs too.

use haku_id::{
    ApiKeyId, AttemptId, CredentialId, DomainId, InstanceId, InvitationId, JobId, MailAccountId,
    MailboxId, MembershipId, MessageId, OrganizationId, REGISTRY, RequestId, SessionId,
    SubmissionId, TestSendId, ThreadId, UserId, VerificationId, WorkerId, typeid,
};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
struct Vectors {
    valid: Vec<Valid>,
    invalid: Vec<Invalid>,
    typed: Vec<Typed>,
}

#[derive(Deserialize)]
struct Valid {
    name: String,
    typeid: String,
    prefix: String,
    uuid: Uuid,
}

#[derive(Deserialize)]
struct Invalid {
    name: String,
    typeid: String,
}

#[derive(Deserialize)]
struct Typed {
    name: String,
    #[serde(rename = "type")]
    id_type: String,
    id: String,
    valid: bool,
}

fn vectors() -> Vectors {
    serde_json::from_str(include_str!("vectors.json")).expect("vectors.json matches its shape")
}

#[test]
fn valid_typeids_decode_and_encode_both_ways() {
    for case in vectors().valid {
        let decoded = typeid::decode(&case.typeid).map(|(prefix, uuid)| (prefix.to_owned(), uuid));
        assert_eq!(
            decoded,
            Ok((case.prefix.clone(), case.uuid)),
            "{}",
            case.name
        );
        assert_eq!(
            typeid::encode(&case.prefix, case.uuid),
            Some(case.typeid),
            "{}",
            case.name
        );
    }
}

#[test]
fn invalid_typeids_are_rejected() {
    for case in vectors().invalid {
        assert!(typeid::decode(&case.typeid).is_err(), "{}", case.name);
    }
}

fn parses_as(id_type: &str, id: &str) -> bool {
    match id_type {
        "OrganizationId" => id.parse::<OrganizationId>().is_ok(),
        "UserId" => id.parse::<UserId>().is_ok(),
        "InstanceId" => id.parse::<InstanceId>().is_ok(),
        "DomainId" => id.parse::<DomainId>().is_ok(),
        "MailAccountId" => id.parse::<MailAccountId>().is_ok(),
        "MailboxId" => id.parse::<MailboxId>().is_ok(),
        "MessageId" => id.parse::<MessageId>().is_ok(),
        "ThreadId" => id.parse::<ThreadId>().is_ok(),
        "SubmissionId" => id.parse::<SubmissionId>().is_ok(),
        "JobId" => id.parse::<JobId>().is_ok(),
        "AttemptId" => id.parse::<AttemptId>().is_ok(),
        "TestSendId" => id.parse::<TestSendId>().is_ok(),
        "WorkerId" => id.parse::<WorkerId>().is_ok(),
        "RequestId" => id.parse::<RequestId>().is_ok(),
        "SessionId" => id.parse::<SessionId>().is_ok(),
        "CredentialId" => id.parse::<CredentialId>().is_ok(),
        "MembershipId" => id.parse::<MembershipId>().is_ok(),
        "InvitationId" => id.parse::<InvitationId>().is_ok(),
        "ApiKeyId" => id.parse::<ApiKeyId>().is_ok(),
        "VerificationId" => id.parse::<VerificationId>().is_ok(),
        other => panic!("vectors.json names {other}, which this test does not map"),
    }
}

#[test]
fn typed_ids_accept_only_their_own_prefix() {
    let typed = vectors().typed;
    for id_type in REGISTRY {
        assert!(
            typed
                .iter()
                .any(|case| case.valid && case.id_type == id_type.name),
            "vectors.json has no valid case for {}",
            id_type.name
        );
    }
    for case in typed {
        assert_eq!(
            parses_as(&case.id_type, &case.id),
            case.valid,
            "{}",
            case.name
        );
    }
}

#[test]
fn a_parsed_id_prints_as_it_was_read() {
    let text = "msg_01h455vb4pex5vsknk084sn02q";
    let id: MessageId = text.parse().expect("a valid message ID");
    assert_eq!(id.to_string(), text);
    assert_eq!(format!("{id:?}"), format!("MessageId({text})"));
}

#[test]
fn reading_another_types_id_reports_the_wrong_type() {
    let error = "thr_01h455vb4pex5vsknk084sn02q"
        .parse::<MessageId>()
        .expect_err("a thread ID is not a message ID");
    assert!(error.is_wrong_type());
    assert!(
        !"msg_x"
            .parse::<MessageId>()
            .expect_err("too short")
            .is_wrong_type()
    );
}

#[test]
fn ids_round_trip_through_json_as_strings() {
    let id: SubmissionId = "sub_01h455vb4pex5vsknk084sn02q"
        .parse()
        .expect("a valid ID");
    let json = serde_json::to_string(&id).expect("an ID serializes");
    assert_eq!(json, "\"sub_01h455vb4pex5vsknk084sn02q\"");
    assert_eq!(
        serde_json::from_str::<SubmissionId>(&json).expect("it reads back"),
        id
    );
    assert!(serde_json::from_str::<SubmissionId>("\"job_01h455vb4pex5vsknk084sn02q\"").is_err());
}

#[test]
fn derived_ids_keep_the_source_bits_under_their_own_prefix() {
    let message: MessageId = "msg_01h455vb4pex5vsknk084sn02q"
        .parse()
        .expect("a valid ID");
    let submission: SubmissionId = "sub_01h455vb4pex5vsknk084sn02q"
        .parse()
        .expect("a valid ID");
    assert_eq!(
        ThreadId::for_first_message(message).to_string(),
        "thr_01h455vb4pex5vsknk084sn02q"
    );
    assert_eq!(
        JobId::for_submission(submission).to_string(),
        "job_01h455vb4pex5vsknk084sn02q"
    );
}

#[test]
fn ids_from_parts_are_uuidv7_and_sort_by_millisecond() {
    let earlier = MessageId::from_parts(1_700_000_000_000, [0xff; 10]);
    let later = MessageId::from_parts(1_700_000_000_001, [0; 10]);
    assert!(earlier < later);
    assert!(earlier.to_string() < later.to_string());
    for id in [earlier, later] {
        let text = id.to_string();
        assert_eq!(text.parse::<MessageId>(), Ok(id));
        let (_, uuid) = typeid::decode(&text).expect("a valid TypeID");
        let bytes = uuid.as_bytes();
        assert_eq!(bytes[6] >> 4, 7, "version 7");
        assert_eq!(bytes[8] >> 6, 0b10, "RFC 9562 variant");
    }
}

#[test]
fn ids_from_one_millisecond_differ_by_their_random_bits() {
    let first = MessageId::from_parts(1_700_000_000_000, [1; 10]);
    let second = MessageId::from_parts(1_700_000_000_000, [2; 10]);
    assert_ne!(first, second);
    assert_eq!(second.to_string().parse::<MessageId>(), Ok(second));
}

#[test]
fn text_without_a_prefix_is_not_reported_as_another_type() {
    let error = "01h455vb4pex5vsknk084sn02q"
        .parse::<MessageId>()
        .expect_err("a typed ID needs its prefix");
    assert!(!error.is_wrong_type());
    assert_eq!(
        error.to_string(),
        "invalid MessageId: it has no type prefix"
    );
}

#[cfg(feature = "generate")]
#[test]
fn generated_ids_are_valid_ids_of_their_type() {
    let id = MessageId::generate();
    assert_eq!(id.to_string().parse::<MessageId>(), Ok(id));
}
