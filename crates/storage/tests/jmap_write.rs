//! Exercise JMAP Mailbox/set, Email/set, Email/import and uploads against real SQLite files.

mod support;

use haku_core::email_address::EmailAddress;
use haku_core::storage_quota::StorageLimits;
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId, ThreadId};
use haku_storage::{
    CreateMailboxInput, CreatedMailbox, DataType, DeliveryFingerprint, EmailPatchInput,
    EmailSetFailure, EmailSetRequest, ImportEmailInput, InstanceDatabases, MailboxSetFailure,
    MailboxSetRequest, MessageDelivery, MessageObjectKey, NewMessage, NewUpload,
    UPLOAD_RETENTION_SECONDS, UpdateEmailInput, UpdateMailboxInput,
};
use support::make_every_change_counter_guard_lose;

const NOW: i64 = 1_800_000_000;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn instance(id: u128) -> InstanceId {
    InstanceId::from_u128(id)
}

fn address(local: &str) -> EmailAddress {
    format!("{local}@example.test")
        .parse()
        .expect("test address is valid")
}

fn mailbox_id(value: u128) -> MailboxId {
    MailboxId::from_u128(value)
}

fn msg_id(value: u128) -> MessageId {
    MessageId::from_u128(value)
}

fn key(value: u128) -> MessageObjectKey {
    format!("{value:064x}").parse().expect("valid key")
}

struct Seeded {
    _directory: tempfile::TempDir,
    databases: InstanceDatabases,
    account: MailAccountId,
    inbox_id: String,
}

async fn seeded() -> Result<Seeded, Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let addr = address("user");
    databases
        .provision_mail_account(
            instance(1),
            None,
            &addr,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let account = databases
        .mail_account_credential(instance(1), &addr)
        .await?
        .ok_or("account exists")?
        .id;
    let mailboxes = databases.mailboxes(instance(1), &account).await?;
    let inbox_id = mailboxes.mailboxes[0].id.to_string();
    Ok(Seeded {
        _directory: directory,
        databases,
        account,
        inbox_id,
    })
}

fn sample_message(id: u128, subject: &str, header_id: &str, refs: &[&str]) -> MessageDelivery {
    MessageDelivery {
        message: NewMessage {
            id: msg_id(id),
            message_object: key(id),
            imap_metadata: haku_core::message::ImapMetadata::default(),
            size: 128,
            received_at: 1_700_000_000 + i64::try_from(id).expect("small id"),
            subject: Some(subject.to_owned()),
            header_message_id: Some(header_id.to_owned()),
            references: refs.iter().map(|s| (*s).to_owned()).collect(),
            headers: Vec::new(),
            sent_date: None,
        },
        fingerprint: DeliveryFingerprint::of(header_id.as_bytes()),
    }
}

fn create_mailbox_input(
    creation_id: &str,
    assigned_id: MailboxId,
    name: &str,
    parent_id: Option<&str>,
    role: Option<&str>,
) -> CreateMailboxInput {
    CreateMailboxInput {
        creation_id: creation_id.into(),
        assigned_id,
        name: name.into(),
        parent_id: parent_id.map(str::to_owned),
        role: role.map(str::to_owned),
        sort_order: 0,
        is_subscribed: Some(false),
    }
}

fn mailbox_set(
    if_in_state: Option<u64>,
    creates: Vec<CreateMailboxInput>,
    updates: Vec<UpdateMailboxInput>,
    destroys: Vec<String>,
    on_destroy_remove_emails: bool,
) -> MailboxSetRequest {
    MailboxSetRequest {
        if_in_state,
        creates,
        updates,
        destroys,
        on_destroy_remove_emails,
    }
}

#[tokio::test]
async fn mailbox_set_creates_hierarchy_and_detects_cycles() -> TestResult {
    let s = seeded().await?;
    let parent = mailbox_id(10);
    let child = mailbox_id(11);

    let result = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                Some(0),
                vec![
                    create_mailbox_input("child", child, "Archive", Some("#parent"), None),
                    create_mailbox_input("parent", parent, "Work", None, Some("archive")),
                    create_mailbox_input("ca", mailbox_id(12), "CycleA", Some("#cb"), None),
                    create_mailbox_input("cb", mailbox_id(13), "CycleB", Some("#ca"), None),
                ],
                Vec::new(),
                Vec::new(),
                false,
            ),
        )
        .await?;

    assert_eq!((result.old_state, result.new_state), (0, 1));
    assert_eq!(
        result.created,
        [("parent", parent), ("child", child)].map(|(creation_id, id)| {
            let is_subscribed = false;
            (creation_id.into(), CreatedMailbox { id, is_subscribed })
        })
    );
    assert_eq!(result.not_created.len(), 2);

    let cycle_attempt = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                Some(1),
                Vec::new(),
                vec![
                    UpdateMailboxInput {
                        id: parent.to_string(),
                        name: None,
                        parent_id: Some(Some(child.to_string())),
                        role: None,
                        sort_order: None,
                        is_subscribed: None,
                    },
                    UpdateMailboxInput {
                        id: s.inbox_id.clone(),
                        name: Some("NotInbox".into()),
                        parent_id: None,
                        role: None,
                        sort_order: None,
                        is_subscribed: None,
                    },
                ],
                Vec::new(),
                false,
            ),
        )
        .await?;
    assert_eq!((cycle_attempt.old_state, cycle_attempt.new_state), (1, 1));
    assert!(matches!(
        cycle_attempt.not_updated[0].1,
        MailboxSetFailure::InvalidParent(_)
    ));
    assert!(matches!(
        cycle_attempt.not_updated[1].1,
        MailboxSetFailure::Forbidden(_)
    ));
    Ok(())
}

#[tokio::test]
async fn mailbox_set_destroys_parent_and_child_bottom_up() -> TestResult {
    let s = seeded().await?;
    let parent = mailbox_id(10);
    let child = mailbox_id(11);
    s.databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                None,
                vec![
                    create_mailbox_input("parent", parent, "Work", None, None),
                    create_mailbox_input("child", child, "Archive", Some("#parent"), None),
                ],
                Vec::new(),
                Vec::new(),
                false,
            ),
        )
        .await?;

    let has_child = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                None,
                Vec::new(),
                Vec::new(),
                vec![parent.to_string()],
                false,
            ),
        )
        .await?;
    assert_eq!(
        has_child.not_destroyed,
        [(parent.to_string(), MailboxSetFailure::MailboxHasChild)]
    );

    let destroyed = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                Some(1),
                Vec::new(),
                Vec::new(),
                vec![parent.to_string(), child.to_string()],
                false,
            ),
        )
        .await?;
    assert_eq!((destroyed.old_state, destroyed.new_state), (1, 2));
    assert_eq!(destroyed.destroyed, [child.to_string(), parent.to_string()]);
    Ok(())
}

fn update_mailbox_name_or_parent(
    id: &str,
    name: Option<&str>,
    clear_parent: bool,
    is_subscribed: Option<bool>,
) -> UpdateMailboxInput {
    UpdateMailboxInput {
        id: id.into(),
        name: name.map(str::to_owned),
        parent_id: clear_parent.then_some(None),
        role: None,
        sort_order: None,
        is_subscribed,
    }
}

#[tokio::test]
async fn mailbox_set_refuses_names_imap_cannot_reach() -> TestResult {
    let s = seeded().await?;
    let (work, nested_inbox, child_of_inbox) = (mailbox_id(20), mailbox_id(21), mailbox_id(22));

    let refused_only = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                Some(0),
                vec![
                    create_mailbox_input("slash", mailbox_id(23), "Work/Sub", None, None),
                    create_mailbox_input("lower", mailbox_id(24), "inbox", None, None),
                    create_mailbox_input("mixed", mailbox_id(25), "Inbox", None, None),
                    create_mailbox_input("upper", mailbox_id(26), "INBOX", None, None),
                ],
                Vec::new(),
                Vec::new(),
                false,
            ),
        )
        .await?;
    assert_eq!((refused_only.old_state, refused_only.new_state), (0, 0));
    assert_eq!(refused_only.created, []);
    assert_eq!(refused_only.not_created.len(), 4);
    assert!(
        refused_only
            .not_created
            .iter()
            .all(|(_, failure)| matches!(failure, MailboxSetFailure::InvalidName(_)))
    );

    let created = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                Some(0),
                vec![
                    create_mailbox_input("work", work, "Work", None, None),
                    create_mailbox_input("nested", nested_inbox, "inbox", Some("#work"), None),
                    create_mailbox_input("sub", child_of_inbox, "Sub", Some(&s.inbox_id), None),
                ],
                Vec::new(),
                Vec::new(),
                false,
            ),
        )
        .await?;
    assert_eq!((created.old_state, created.new_state), (0, 1));
    assert_eq!(created.created.len(), 3);

    let updates = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                Some(1),
                Vec::new(),
                vec![
                    update_mailbox_name_or_parent(
                        &work.to_string(),
                        Some("Work/Child"),
                        false,
                        None,
                    ),
                    update_mailbox_name_or_parent(&nested_inbox.to_string(), None, true, None),
                    update_mailbox_name_or_parent(&s.inbox_id, Some("INBOX"), false, Some(true)),
                ],
                Vec::new(),
                false,
            ),
        )
        .await?;
    assert_eq!((updates.old_state, updates.new_state), (1, 2));
    assert_eq!(updates.updated, [s.inbox_id.as_str()]);
    assert_eq!(updates.not_updated.len(), 2);
    assert!(
        updates
            .not_updated
            .iter()
            .all(|(_, failure)| matches!(failure, MailboxSetFailure::InvalidName(_)))
    );
    Ok(())
}

async fn seed_archive_and_two_messages(s: &Seeded, archive_id: MailboxId) -> TestResult {
    s.databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                None,
                vec![create_mailbox_input(
                    "arch",
                    archive_id,
                    "Archive",
                    None,
                    Some("archive"),
                )],
                Vec::new(),
                Vec::new(),
                false,
            ),
        )
        .await?;
    for (id, subj, hdr, refs) in [
        (1, "Plans", "1@x", &[][..]),
        (2, "Re: Plans", "2@x", &["1@x"][..]),
    ] {
        s.databases
            .deliver_message(
                instance(1),
                &address("user"),
                &sample_message(id, subj, hdr, refs),
                StorageLimits::default(),
            )
            .await?;
    }
    Ok(())
}

#[tokio::test]
async fn email_set_keywords_and_mailboxes_update_unread_counts() -> TestResult {
    let s = seeded().await?;
    let archive_id = mailbox_id(20);
    seed_archive_and_two_messages(&s, archive_id).await?;

    let updated = s
        .databases
        .set_emails(
            instance(1),
            &s.account,
            &EmailSetRequest {
                creates: Vec::new(),
                if_in_state: Some(3),
                updates: vec![
                    UpdateEmailInput {
                        id: msg_id(1).to_string(),
                        patch: EmailPatchInput {
                            set_keywords: vec!["$seen".into(), "$flagged".into()],
                            ..EmailPatchInput::default()
                        },
                    },
                    UpdateEmailInput {
                        id: msg_id(2).to_string(),
                        patch: EmailPatchInput {
                            add_mailboxes: vec![archive_id.to_string()],
                            remove_mailboxes: vec![s.inbox_id.clone()],
                            ..EmailPatchInput::default()
                        },
                    },
                ],
                destroys: Vec::new(),
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;
    assert_eq!((updated.old_state, updated.new_state), (3, 4));

    let after = s.databases.mailboxes(instance(1), &s.account).await?;
    let inbox = after
        .mailboxes
        .iter()
        .find(|m| m.id.to_string() == s.inbox_id)
        .ok_or("inbox")?;
    let archive = after
        .mailboxes
        .iter()
        .find(|m| m.id == archive_id)
        .ok_or("archive")?;
    assert_eq!((inbox.total_emails, inbox.unread_emails), (1, 0));
    assert_eq!((inbox.total_threads, inbox.unread_threads), (1, 0));
    assert_eq!((archive.total_emails, archive.unread_emails), (1, 1));

    let emails = s
        .databases
        .emails(instance(1), &s.account, &[msg_id(1), msg_id(2)])
        .await?;
    assert_eq!(emails.emails[0].keywords, ["$flagged", "$seen"]);
    assert_eq!(
        emails.emails[1].mailbox_ids,
        std::slice::from_ref(&archive_id)
    );

    let empty_err = s
        .databases
        .set_emails(
            instance(1),
            &s.account,
            &EmailSetRequest {
                creates: Vec::new(),
                if_in_state: None,
                updates: vec![UpdateEmailInput {
                    id: msg_id(1).to_string(),
                    patch: EmailPatchInput {
                        remove_mailboxes: vec![s.inbox_id.clone()],
                        ..EmailPatchInput::default()
                    },
                }],
                destroys: Vec::new(),
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;
    assert_eq!(
        empty_err.not_updated,
        [(msg_id(1).to_string(), EmailSetFailure::EmptyMailboxes)]
    );
    Ok(())
}

#[tokio::test]
async fn destroy_mailbox_and_email_emit_thread_and_email_tombstones() -> TestResult {
    let s = seeded().await?;
    let archive_id = mailbox_id(20);
    seed_archive_and_two_messages(&s, archive_id).await?;
    s.databases
        .set_emails(
            instance(1),
            &s.account,
            &EmailSetRequest {
                creates: Vec::new(),
                if_in_state: None,
                updates: vec![UpdateEmailInput {
                    id: msg_id(2).to_string(),
                    patch: EmailPatchInput {
                        replace_mailboxes: Some(vec![archive_id.to_string()]),
                        ..EmailPatchInput::default()
                    },
                }],
                destroys: Vec::new(),
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;

    let destroy_arch = s
        .databases
        .set_mailboxes(
            instance(1),
            &s.account,
            &mailbox_set(
                None,
                Vec::new(),
                Vec::new(),
                vec![archive_id.to_string()],
                true,
            ),
        )
        .await?;
    assert_eq!(destroy_arch.destroyed, [archive_id.to_string()]);

    let email_changes = s
        .databases
        .changes(instance(1), &s.account, DataType::Email, 4)
        .await?;
    assert!(
        email_changes
            .entries
            .iter()
            .any(|e| e.entity_id == msg_id(2).to_string() && e.destroyed)
    );
    let thread_changes = s
        .databases
        .changes(instance(1), &s.account, DataType::Thread, 4)
        .await?;
    assert!(thread_changes.entries.iter().any(|e| e.entity_id
        == ThreadId::for_first_message(msg_id(1)).to_string()
        && !e.destroyed));

    s.databases
        .set_emails(
            instance(1),
            &s.account,
            &EmailSetRequest {
                creates: Vec::new(),
                if_in_state: None,
                updates: Vec::new(),
                destroys: vec![msg_id(1).to_string()],
            },
            StorageLimits::default(),
            NOW,
        )
        .await?;
    let thread_changes = s
        .databases
        .changes(instance(1), &s.account, DataType::Thread, 5)
        .await?;
    assert!(
        thread_changes.entries.iter().any(|e| e.entity_id
            == ThreadId::for_first_message(msg_id(1)).to_string()
            && e.destroyed)
    );
    Ok(())
}

#[tokio::test]
async fn uploads_expire_after_24_hours_and_email_import_threads() -> TestResult {
    let s = seeded().await?;
    let blob = key(99);
    let uploaded_at = 1_700_000_000;
    s.databases
        .record_upload(
            instance(1),
            &s.account,
            NewUpload {
                blob_id: &blob,
                size: 512,
                media_type: "message/rfc822",
                uploaded_at,
            },
            StorageLimits::default(),
        )
        .await?;

    assert!(
        s.databases
            .mail_account_has_blob(instance(1), &s.account, &blob, uploaded_at + 10)
            .await?
    );
    assert!(
        !s.databases
            .mail_account_has_blob(
                instance(1),
                &s.account,
                &blob,
                uploaded_at + UPLOAD_RETENTION_SECONDS,
            )
            .await?
    );

    let import = s
        .databases
        .import_emails(
            instance(1),
            &s.account,
            Some(0),
            &[
                ImportEmailInput {
                    message: NewMessage {
                        imap_metadata: haku_core::message::ImapMetadata::default(),
                        id: msg_id(101),
                        message_object: blob.clone(),
                        size: 512,
                        received_at: uploaded_at,
                        subject: Some("Imported".into()),
                        header_message_id: Some("101@import".into()),
                        references: Vec::new(),
                        headers: Vec::new(),
                        sent_date: None,
                    },
                    creation_id: "e1".into(),
                    mailbox_ids: vec![s.inbox_id.clone()],
                    keywords: vec!["$seen".into()],
                },
                ImportEmailInput {
                    message: NewMessage {
                        imap_metadata: haku_core::message::ImapMetadata::default(),
                        id: msg_id(102),
                        message_object: blob.clone(),
                        size: 512,
                        received_at: uploaded_at + 1,
                        subject: Some("Re: Imported".into()),
                        header_message_id: Some("102@import".into()),
                        references: vec!["101@import".into()],
                        headers: Vec::new(),
                        sent_date: None,
                    },
                    creation_id: "e2".into(),
                    mailbox_ids: vec![s.inbox_id.clone()],
                    keywords: Vec::new(),
                },
            ],
            StorageLimits::default(),
            NOW,
        )
        .await?;

    assert_eq!((import.old_state, import.new_state), (0, 1));
    assert_eq!(import.created.len(), 2);
    assert_eq!(import.created[0].1.thread_id, import.created[1].1.thread_id);

    // State mismatch is rejected cleanly.
    let mismatch = s
        .databases
        .import_emails(
            instance(1),
            &s.account,
            Some(0),
            &[],
            StorageLimits::default(),
            NOW,
        )
        .await;
    assert!(mismatch.is_err_and(|err| err.is_state_mismatch()));
    Ok(())
}

#[tokio::test]
async fn jmap_write_that_keeps_losing_to_other_writes_reports_a_conflict() -> TestResult {
    let directory = tempfile::tempdir()?;
    let databases = InstanceDatabases::new(directory.path().to_owned());
    let addr = address("user");
    databases
        .provision_mail_account(
            instance(1),
            None,
            &addr,
            "hash",
            haku_storage::ExistingPassword::Keep,
        )
        .await?;
    let mail_account_id = databases
        .mail_account_credential(instance(1), &addr)
        .await?
        .ok_or("mail account exists")?
        .id;
    make_every_change_counter_guard_lose(directory.path(), instance(1)).await?;

    let error = databases
        .set_mailboxes(
            instance(1),
            &mail_account_id,
            &mailbox_set(
                None,
                vec![create_mailbox_input(
                    "w",
                    mailbox_id(10),
                    "Work",
                    None,
                    None,
                )],
                Vec::new(),
                Vec::new(),
                false,
            ),
        )
        .await
        .err()
        .ok_or("the write cannot win the change counter")?;

    assert!(error.is_conflict(), "{error}");
    assert!(!error.is_state_mismatch(), "{error}");
    let mailboxes = databases.mailboxes(instance(1), &mail_account_id).await?;
    assert_eq!(mailboxes.mailboxes.len(), 1);
    Ok(())
}

#[tokio::test]
async fn live_upload_holds_a_message_object_until_it_expires() -> TestResult {
    let s = seeded().await?;
    let instance = instance(1);
    let blob = key(99);
    let now = NOW;
    s.databases
        .record_upload(
            instance,
            &s.account,
            NewUpload {
                blob_id: &blob,
                size: 512,
                media_type: "message/rfc822",
                uploaded_at: now,
            },
            StorageLimits::default(),
        )
        .await?;
    assert_eq!(
        s.databases.instance_storage_usage(instance, NOW).await?,
        512
    );
    assert_eq!(
        s.databases
            .mail_account_storage_usage(instance, &address("user"))
            .await?,
        Some(0)
    );
    s.databases
        .record_upload(
            instance,
            &s.account,
            NewUpload {
                blob_id: &blob,
                size: 512,
                media_type: "message/rfc822",
                uploaded_at: now - UPLOAD_RETENTION_SECONDS,
            },
            StorageLimits::default(),
        )
        .await?;
    assert_eq!(s.databases.instance_storage_usage(instance, NOW).await?, 0);
    Ok(())
}

#[tokio::test]
async fn uploads_deduplicate_and_expiry_makes_room_for_new_uploads() -> TestResult {
    use haku_core::storage_quota::StorageQuotaScope;

    let s = seeded().await?;
    let instance = instance(1);
    let now = NOW;
    let limits = StorageLimits {
        mail_account: Some(0),
        instance: Some(512),
    };
    let first = key(99);
    for _ in 0..2 {
        s.databases
            .record_upload(
                instance,
                &s.account,
                NewUpload {
                    blob_id: &first,
                    size: 512,
                    media_type: "message/rfc822",
                    uploaded_at: now,
                },
                limits,
            )
            .await?;
    }
    let second = key(100);
    let refusal = s
        .databases
        .record_upload(
            instance,
            &s.account,
            NewUpload {
                blob_id: &second,
                size: 512,
                media_type: "message/rfc822",
                uploaded_at: now,
            },
            limits,
        )
        .await
        .expect_err("a second distinct blob exceeds the Instance limit");
    assert_eq!(
        refusal.storage_quota_scope(),
        Some(StorageQuotaScope::Instance)
    );
    assert!(
        !s.databases
            .mail_account_has_blob(instance, &s.account, &second, now)
            .await?
    );
    assert_eq!(
        s.databases.instance_storage_usage(instance, NOW).await?,
        512
    );
    assert_eq!(
        s.databases
            .mail_account_storage_usage(instance, &address("user"))
            .await?,
        Some(0)
    );

    s.databases
        .record_upload(
            instance,
            &s.account,
            NewUpload {
                blob_id: &first,
                size: 512,
                media_type: "message/rfc822",
                uploaded_at: now - UPLOAD_RETENTION_SECONDS,
            },
            StorageLimits::default(),
        )
        .await?;
    s.databases
        .record_upload(
            instance,
            &s.account,
            NewUpload {
                blob_id: &second,
                size: 512,
                media_type: "message/rfc822",
                uploaded_at: now,
            },
            limits,
        )
        .await?;
    assert_eq!(
        s.databases.instance_storage_usage(instance, NOW).await?,
        512
    );
    assert!(
        !s.databases
            .mail_account_has_blob(instance, &s.account, &first, now)
            .await?
    );
    Ok(())
}

#[tokio::test]
async fn email_creates_charge_per_message_and_per_distinct_object() -> TestResult {
    use haku_core::storage_quota::StorageQuotaScope;
    use haku_storage::EmailImportFailure;

    let s = seeded().await?;
    let instance = instance(1);
    let item = |id, blob| ImportEmailInput {
        message: NewMessage {
            imap_metadata: haku_core::message::ImapMetadata::default(),
            id: msg_id(id),
            message_object: key(blob),
            size: 512,
            received_at: 1_700_000_000,
            subject: None,
            header_message_id: None,
            references: Vec::new(),
            headers: Vec::new(),
            sent_date: None,
        },
        creation_id: format!("e{id}"),
        mailbox_ids: vec![s.inbox_id.clone()],
        keywords: Vec::new(),
    };
    let limits = StorageLimits {
        mail_account: Some(1024),
        instance: Some(512),
    };
    let imported = s
        .databases
        .import_emails(
            instance,
            &s.account,
            Some(0),
            &[item(101, 99), item(102, 100), item(103, 99)],
            limits,
            NOW,
        )
        .await?;
    assert_eq!(
        imported
            .created
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>(),
        ["e101", "e103"]
    );
    assert_eq!(
        imported.not_created,
        [(
            "e102".into(),
            EmailImportFailure::OverStorageQuota(StorageQuotaScope::Instance)
        )],
    );

    let edited = s
        .databases
        .set_emails(
            instance,
            &s.account,
            &EmailSetRequest {
                if_in_state: Some(imported.new_state),
                creates: vec![item(104, 99)],
                updates: Vec::new(),
                destroys: Vec::new(),
            },
            limits,
            NOW,
        )
        .await?;
    assert_eq!(edited.old_state, edited.new_state);
    assert_eq!(
        edited.not_created,
        [(
            "e104".into(),
            EmailImportFailure::OverStorageQuota(StorageQuotaScope::MailAccount)
        )],
    );
    assert_eq!(
        s.databases.instance_storage_usage(instance, NOW).await?,
        512
    );
    assert_eq!(
        s.databases
            .mail_account_storage_usage(instance, &address("user"))
            .await?,
        Some(1024)
    );
    Ok(())
}
