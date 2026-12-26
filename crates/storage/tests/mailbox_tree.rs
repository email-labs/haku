//! Act on the Mailbox tree in one protocol and check it in the other, against real SQLite files.

use haku_core::{
    email_address::EmailAddress,
    imap::{
        AppendOutcome, MailboxContents, MailboxMutationOutcome, SubscribedMailbox, TransferOutcome,
    },
    message::{ImapMetadata, Uid},
    storage_quota::StorageLimits,
};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId};
use haku_storage::{
    AppendMessage, CreateMailboxInput, DataType, ExistingPassword, InstanceDatabases,
    MailboxSetFailure, MailboxSetRequest, MessageTransfer, NewMessage, UpdateMailboxInput,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const NOW: i64 = 1_800_000_000;
const ARCHIVE: u128 = 10;
const WORK: u128 = 11;
const ARCHIVE_SUB: u128 = 12;
const WORK_SUB: u128 = 13;

/// One Mail Account that both protocols act on.
struct Fixture {
    _directory: tempfile::TempDir,
    databases: InstanceDatabases,
    account: MailAccountId,
    inbox: MailboxId,
}

fn instance() -> InstanceId {
    InstanceId::from_u128(1)
}

impl Fixture {
    async fn new() -> Result<Self, Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let databases = InstanceDatabases::new(directory.path().to_owned());
        let address: EmailAddress = "mail@example.test".parse()?;
        let account = databases
            .provision_mail_account(instance(), None, &address, "hash", ExistingPassword::Keep)
            .await?
            .id;
        let inbox = databases.mailboxes(instance(), &account).await?.mailboxes[0].id;
        Ok(Self {
            _directory: directory,
            databases,
            account,
            inbox,
        })
    }

    /// `Sub` under both `Archive` and `Work`, all created over JMAP.
    async fn with_two_subs() -> Result<Self, Box<dyn std::error::Error>> {
        let fixture = Self::new().await?;
        fixture.jmap_create(ARCHIVE, "Archive", None).await?;
        fixture.jmap_create(WORK, "Work", None).await?;
        fixture
            .jmap_create(WORK_SUB, "Sub", Some(MailboxId::from_u128(WORK)))
            .await?;
        fixture
            .jmap_create(ARCHIVE_SUB, "Sub", Some(MailboxId::from_u128(ARCHIVE)))
            .await?;
        Ok(fixture)
    }

    /// Creates a Mailbox over JMAP without saying whether it is subscribed.
    async fn jmap_create(&self, id: u128, name: &str, parent: Option<MailboxId>) -> TestResult {
        self.jmap_create_subscribed(id, name, parent, None).await?;
        Ok(())
    }

    /// Creates a Mailbox over JMAP and returns whether the answer says it is subscribed.
    async fn jmap_create_subscribed(
        &self,
        id: u128,
        name: &str,
        parent: Option<MailboxId>,
        is_subscribed: Option<bool>,
    ) -> Result<bool, Box<dyn std::error::Error>> {
        let result = self
            .databases
            .set_mailboxes(
                instance(),
                &self.account,
                &MailboxSetRequest {
                    if_in_state: None,
                    creates: vec![CreateMailboxInput {
                        creation_id: "new".into(),
                        assigned_id: MailboxId::from_u128(id),
                        name: name.into(),
                        parent_id: parent.map(|id| id.to_string()),
                        role: None,
                        sort_order: 0,
                        is_subscribed,
                    }],
                    updates: Vec::new(),
                    destroys: Vec::new(),
                    on_destroy_remove_emails: false,
                },
            )
            .await?;
        assert_eq!(result.not_created, []);
        Ok(result.created[0].1.is_subscribed)
    }

    async fn paths(&self) -> Result<Vec<String>, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .mailbox_names(instance(), &self.account)
            .await?)
    }

    async fn select(
        &self,
        path: &str,
    ) -> Result<Option<MailboxContents>, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .mailbox_contents(instance(), &self.account, path)
            .await?)
    }

    /// The ID of the Mailbox `SELECT` opens at this path.
    async fn opened(&self, path: &str) -> Result<Option<MailboxId>, Box<dyn std::error::Error>> {
        Ok(self.select(path).await?.map(|contents| contents.id))
    }

    async fn message_count(&self, path: &str) -> Result<usize, Box<dyn std::error::Error>> {
        Ok(self
            .select(path)
            .await?
            .ok_or("Mailbox exists")?
            .messages
            .len())
    }

    async fn create(
        &self,
        path: &str,
    ) -> Result<MailboxMutationOutcome, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .create_mailbox(instance(), &self.account, path)
            .await?)
    }

    async fn rename(
        &self,
        from: &str,
        to: &str,
    ) -> Result<MailboxMutationOutcome, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .rename_mailbox(instance(), &self.account, from, to)
            .await?)
    }

    async fn delete(
        &self,
        path: &str,
    ) -> Result<MailboxMutationOutcome, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .delete_mailbox(instance(), &self.account, path)
            .await?)
    }

    async fn append(
        &self,
        path: &str,
        id: u128,
    ) -> Result<AppendOutcome, Box<dyn std::error::Error>> {
        let message = AppendMessage {
            message: NewMessage {
                id: MessageId::from_u128(id),
                message_object: format!("{id:064x}").parse()?,
                imap_metadata: ImapMetadata::default(),
                size: 100,
                received_at: NOW,
                subject: None,
                header_message_id: None,
                references: Vec::new(),
                headers: Vec::new(),
                sent_date: None,
            },
            deleted: false,
            keywords: Vec::new(),
        };
        Ok(self
            .databases
            .append_message(
                instance(),
                &self.account,
                path,
                &message,
                StorageLimits::default(),
                NOW,
            )
            .await?)
    }

    async fn copy(
        &self,
        from: MailboxId,
        to: &str,
    ) -> Result<TransferOutcome, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .copy_messages(
                instance(),
                &self.account,
                MessageTransfer {
                    source_mailbox_id: from,
                    destination_name: to,
                    uids: &[first_uid()],
                    fallback_message_ids: &[MessageId::from_u128(900)],
                },
                StorageLimits::default(),
                NOW,
            )
            .await?)
    }

    async fn move_first(
        &self,
        from: MailboxId,
        to: &str,
    ) -> Result<TransferOutcome, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .move_messages(
                instance(),
                &self.account,
                MessageTransfer {
                    source_mailbox_id: from,
                    destination_name: to,
                    uids: &[first_uid()],
                    fallback_message_ids: &[MessageId::from_u128(901)],
                },
            )
            .await?)
    }
}

fn first_uid() -> Uid {
    Uid::new(1).expect("one is a valid UID")
}

#[tokio::test]
async fn mailboxes_nested_over_jmap_list_by_path_with_inbox_first() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture
        .jmap_create(20, "Receipts", Some(fixture.inbox))
        .await?;
    assert_eq!(
        fixture.paths().await?,
        [
            "INBOX",
            "Archive",
            "Archive/Sub",
            "INBOX/Receipts",
            "Work",
            "Work/Sub"
        ]
    );
    Ok(())
}

#[tokio::test]
async fn a_path_opens_its_own_mailbox_and_a_leaf_name_only_a_top_level_one() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    assert_eq!(
        fixture.opened("Archive/Sub").await?,
        Some(MailboxId::from_u128(ARCHIVE_SUB))
    );
    assert_eq!(
        fixture.opened("Work/Sub").await?,
        Some(MailboxId::from_u128(WORK_SUB))
    );
    assert_eq!(fixture.opened("Sub").await?, None);
    fixture.jmap_create(20, "Sub", None).await?;
    assert_eq!(fixture.opened("Sub").await?, Some(MailboxId::from_u128(20)));
    Ok(())
}

#[tokio::test]
async fn append_copy_and_move_file_into_the_mailbox_at_the_path() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    assert_eq!(
        fixture.append("Sub", 1).await?,
        AppendOutcome::MailboxNotFound
    );
    assert!(matches!(
        fixture.append("Work/Sub", 2).await?,
        AppendOutcome::Appended { .. }
    ));
    assert_eq!(fixture.message_count("Work/Sub").await?, 1);
    assert_eq!(fixture.message_count("Archive/Sub").await?, 0);

    let work_sub = MailboxId::from_u128(WORK_SUB);
    assert_eq!(
        fixture.copy(work_sub, "Sub").await?,
        TransferOutcome::DestinationNotFound
    );
    fixture.copy(work_sub, "Archive/Sub").await?;
    assert_eq!(fixture.message_count("Work/Sub").await?, 1);
    assert_eq!(fixture.message_count("Archive/Sub").await?, 1);

    let archive_sub = MailboxId::from_u128(ARCHIVE_SUB);
    assert_eq!(
        fixture.move_first(archive_sub, "Sub").await?,
        TransferOutcome::DestinationNotFound
    );
    fixture.move_first(archive_sub, "Work").await?;
    assert_eq!(fixture.message_count("Archive/Sub").await?, 0);
    assert_eq!(fixture.message_count("Work").await?, 1);
    fixture.move_first(work_sub, "Archive/Sub").await?;
    assert_eq!(fixture.message_count("Work/Sub").await?, 0);
    assert_eq!(fixture.message_count("Archive/Sub").await?, 1);
    Ok(())
}

#[tokio::test]
async fn create_refuses_a_path_jmap_made_and_reuses_its_ancestors() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    assert_eq!(
        fixture.create("Archive/Sub").await?,
        MailboxMutationOutcome::AlreadyExists
    );
    assert_eq!(
        fixture.create("Archive/Sub/2026/May").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.create("Sub").await?,
        MailboxMutationOutcome::Ok,
        "a top-level Mailbox may share a nested one's name"
    );
    assert_eq!(
        fixture.paths().await?,
        [
            "INBOX",
            "Archive",
            "Archive/Sub",
            "Archive/Sub/2026",
            "Archive/Sub/2026/May",
            "Sub",
            "Work",
            "Work/Sub"
        ]
    );
    Ok(())
}

#[tokio::test]
async fn a_path_nested_under_inbox_works_in_any_letter_case_of_inbox() -> TestResult {
    let fixture = Fixture::new().await?;
    fixture
        .jmap_create(20, "Receipts", Some(fixture.inbox))
        .await?;
    assert_eq!(
        fixture.create("inbox/Receipts").await?,
        MailboxMutationOutcome::AlreadyExists
    );
    assert_eq!(
        fixture.create("inbox/Receipts/2026").await?,
        MailboxMutationOutcome::Ok
    );
    fixture.append("Inbox/Receipts", 1).await?;
    assert_eq!(fixture.message_count("INBOX/Receipts").await?, 1);
    assert_eq!(
        fixture.paths().await?,
        ["INBOX", "INBOX/Receipts", "INBOX/Receipts/2026"]
    );
    Ok(())
}

#[tokio::test]
async fn the_255_octet_limit_applies_to_each_name_in_a_path() -> TestResult {
    let fixture = Fixture::new().await?;
    let name = "n".repeat(255);
    let parent = MailboxId::from_u128(20);
    fixture.jmap_create(20, &name, None).await?;
    fixture.jmap_create(21, &name, Some(parent)).await?;

    let nested = format!("{name}/{name}");
    assert_eq!(
        fixture.opened(&nested).await?,
        Some(MailboxId::from_u128(21))
    );
    let deeper = format!("{nested}/{name}");
    assert_eq!(fixture.create(&deeper).await?, MailboxMutationOutcome::Ok);
    fixture.append(&deeper, 1).await?;
    assert_eq!(fixture.message_count(&deeper).await?, 1);
    assert_eq!(
        fixture.create(&format!("{nested}/{name}n")).await?,
        MailboxMutationOutcome::InvalidName
    );
    Ok(())
}

#[tokio::test]
async fn imap_rename_of_a_top_level_mailbox_keeps_its_jmap_children_below_it() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.create("Archive/Sub/2026").await?;
    assert_eq!(
        fixture.rename("Archive", "Old").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.paths().await?,
        [
            "INBOX",
            "Old",
            "Old/Sub",
            "Old/Sub/2026",
            "Work",
            "Work/Sub"
        ]
    );
    assert_eq!(
        fixture.opened("Old/Sub").await?,
        Some(MailboxId::from_u128(ARCHIVE_SUB))
    );
    assert_eq!(
        fixture.rename("Sub", "Elsewhere").await?,
        MailboxMutationOutcome::NotFound
    );
    Ok(())
}

#[tokio::test]
async fn delete_removes_only_the_mailbox_at_the_path() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    assert_eq!(
        fixture.delete("Sub").await?,
        MailboxMutationOutcome::NotFound
    );
    assert_eq!(
        fixture.delete("Work/Sub").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.paths().await?,
        ["INBOX", "Archive", "Archive/Sub", "Work"]
    );
    Ok(())
}

/// An update that changes nothing until a test fills it in.
fn unchanged(id: u128) -> UpdateMailboxInput {
    UpdateMailboxInput {
        id: MailboxId::from_u128(id).to_string(),
        name: None,
        parent_id: None,
        role: None,
        sort_order: None,
        is_subscribed: None,
    }
}

fn renamed(id: u128, name: &str) -> UpdateMailboxInput {
    UpdateMailboxInput {
        name: Some(name.into()),
        ..unchanged(id)
    }
}

fn moved(id: u128, parent: Option<u128>) -> UpdateMailboxInput {
    UpdateMailboxInput {
        parent_id: Some(parent.map(|parent| MailboxId::from_u128(parent).to_string())),
        ..unchanged(id)
    }
}

fn subscribed(id: u128, is_subscribed: bool) -> UpdateMailboxInput {
    UpdateMailboxInput {
        is_subscribed: Some(is_subscribed),
        ..unchanged(id)
    }
}

impl Fixture {
    async fn jmap_set(
        &self,
        updates: Vec<UpdateMailboxInput>,
        destroys: &[u128],
    ) -> Result<(), Box<dyn std::error::Error>> {
        let result = self
            .databases
            .set_mailboxes(
                instance(),
                &self.account,
                &MailboxSetRequest {
                    if_in_state: None,
                    creates: Vec::new(),
                    updates,
                    destroys: destroys
                        .iter()
                        .map(|id| MailboxId::from_u128(*id).to_string())
                        .collect(),
                    on_destroy_remove_emails: false,
                },
            )
            .await?;
        assert_eq!(result.not_updated, []);
        assert_eq!(result.not_destroyed, []);
        Ok(())
    }

    async fn subscribe(&self, path: &str, subscribed: bool) -> TestResult {
        let (outcome, changed) = self
            .databases
            .set_subscription(instance(), &self.account, path, subscribed)
            .await?;
        assert_eq!((outcome, changed), (MailboxMutationOutcome::Ok, true));
        Ok(())
    }

    /// What `LSUB` lists besides INBOX, with `(gone)` after a path that has no Mailbox.
    async fn lsub(&self) -> Result<Vec<String>, Box<dyn std::error::Error>> {
        let listed = self
            .databases
            .subscribed_mailboxes(instance(), &self.account)
            .await?;
        Ok(listed
            .into_iter()
            .filter(|entry| entry.name != "INBOX")
            .map(|entry| {
                if entry.selectable {
                    entry.name
                } else {
                    format!("{} (gone)", entry.name)
                }
            })
            .collect())
    }

    async fn is_subscribed(&self, id: u128) -> Result<bool, Box<dyn std::error::Error>> {
        let id = MailboxId::from_u128(id);
        let snapshot = self.databases.mailboxes(instance(), &self.account).await?;
        let mailbox = snapshot.mailboxes.iter().find(|mailbox| mailbox.id == id);
        Ok(mailbox.ok_or("Mailbox exists")?.is_subscribed)
    }

    async fn change_counter(&self) -> Result<u64, Box<dyn std::error::Error>> {
        Ok(self
            .databases
            .mailboxes(instance(), &self.account)
            .await?
            .change_counter)
    }

    /// The Mailboxes that `Mailbox/changes` reports since `since`.
    async fn changed_since(&self, since: u64) -> Result<Vec<String>, Box<dyn std::error::Error>> {
        let changes = self
            .databases
            .changes(instance(), &self.account, DataType::Mailbox, since)
            .await?;
        Ok(changes
            .entries
            .into_iter()
            .map(|entry| entry.entity_id)
            .collect())
    }
}

#[tokio::test]
async fn subscribing_to_a_nested_path_in_one_protocol_shows_in_the_other() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Archive/Sub", true).await?;
    assert_eq!(fixture.lsub().await?, ["Archive/Sub"]);
    assert!(fixture.is_subscribed(ARCHIVE_SUB).await?);
    assert!(
        !fixture.is_subscribed(WORK_SUB).await?,
        "a Mailbox with the same name elsewhere has its own subscription"
    );

    fixture
        .jmap_set(
            vec![subscribed(WORK_SUB, true), subscribed(ARCHIVE_SUB, false)],
            &[],
        )
        .await?;
    assert_eq!(fixture.lsub().await?, ["Work/Sub"]);

    fixture.subscribe("Work/Sub", false).await?;
    assert_eq!(fixture.lsub().await?, [""; 0]);
    assert!(!fixture.is_subscribed(WORK_SUB).await?);
    Ok(())
}

#[tokio::test]
async fn a_jmap_rename_or_move_carries_the_subscriptions_of_the_whole_branch() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    let sub = MailboxId::from_u128(ARCHIVE_SUB);
    fixture.jmap_create(20, "2026", Some(sub)).await?;
    for path in ["Archive", "Archive/Sub/2026", "Work/Sub"] {
        fixture.subscribe(path, true).await?;
    }

    let before = fixture.change_counter().await?;
    fixture.jmap_set(vec![renamed(ARCHIVE, "Old")], &[]).await?;
    assert_eq!(
        fixture.lsub().await?,
        ["Old", "Old/Sub/2026", "Work/Sub"],
        "no old path is left behind"
    );
    assert_eq!(
        fixture.changed_since(before).await?,
        [MailboxId::from_u128(ARCHIVE).to_string()],
        "the Mailboxes below keep their own state"
    );

    fixture
        .jmap_set(vec![moved(ARCHIVE, Some(WORK))], &[])
        .await?;
    assert_eq!(
        fixture.lsub().await?,
        ["Work/Old", "Work/Old/Sub/2026", "Work/Sub"]
    );
    fixture
        .jmap_set(vec![moved(ARCHIVE_SUB, None)], &[])
        .await?;
    assert_eq!(fixture.lsub().await?, ["Sub/2026", "Work/Old", "Work/Sub"]);
    assert!(!fixture.is_subscribed(ARCHIVE_SUB).await?);
    assert!(fixture.is_subscribed(20).await?);
    Ok(())
}

#[tokio::test]
async fn a_path_taken_over_in_the_same_set_does_not_inherit_the_subscription() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Archive", true).await?;
    fixture.subscribe("Archive/Sub", true).await?;
    fixture
        .jmap_set(vec![renamed(ARCHIVE, "Old"), renamed(WORK, "Archive")], &[])
        .await?;
    assert_eq!(fixture.lsub().await?, ["Old", "Old/Sub"]);
    assert!(!fixture.is_subscribed(WORK).await?);
    assert!(!fixture.is_subscribed(WORK_SUB).await?);
    Ok(())
}

#[tokio::test]
async fn a_subscription_without_a_mailbox_waits_for_one_at_its_path() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Archive/Sub", true).await?;
    fixture
        .databases
        .delete_mailbox(instance(), &fixture.account, "Archive/Sub")
        .await?;
    fixture.subscribe("Work/Later/2026", true).await?;
    assert_eq!(
        fixture.lsub().await?,
        ["Archive/Sub (gone)", "Work/Later/2026 (gone)"]
    );

    fixture.create("Archive/Sub").await?;
    assert_eq!(
        fixture.lsub().await?,
        ["Archive/Sub", "Work/Later/2026 (gone)"]
    );

    fixture
        .jmap_create(20, "2026", Some(MailboxId::from_u128(WORK_SUB)))
        .await?;
    let before = fixture.change_counter().await?;
    fixture
        .jmap_set(vec![renamed(WORK_SUB, "Later")], &[])
        .await?;
    assert_eq!(fixture.lsub().await?, ["Archive/Sub", "Work/Later/2026"]);
    assert!(fixture.is_subscribed(20).await?);
    assert!(
        fixture
            .changed_since(before)
            .await?
            .contains(&MailboxId::from_u128(20).to_string()),
        "a JMAP client learns that the Mailbox became subscribed"
    );
    Ok(())
}

#[tokio::test]
async fn recreating_a_path_over_jmap_restores_the_subscription_imap_delete_left() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Archive/Sub", true).await?;
    assert_eq!(
        fixture.delete("Archive/Sub").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(fixture.lsub().await?, ["Archive/Sub (gone)"]);

    let archive = Some(MailboxId::from_u128(ARCHIVE));
    assert!(
        fixture
            .jmap_create_subscribed(20, "Sub", archive, None)
            .await?
    );
    assert_eq!(fixture.lsub().await?, ["Archive/Sub"]);
    assert!(fixture.is_subscribed(20).await?);

    assert!(
        !fixture
            .jmap_create_subscribed(21, "New", archive, None)
            .await?
    );
    assert_eq!(fixture.lsub().await?, ["Archive/Sub"]);
    assert!(!fixture.is_subscribed(21).await?);
    Ok(())
}

#[tokio::test]
async fn a_jmap_create_can_refuse_the_subscription_imap_delete_left() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Archive/Sub", true).await?;
    assert_eq!(
        fixture.delete("Archive/Sub").await?,
        MailboxMutationOutcome::Ok
    );
    let archive = Some(MailboxId::from_u128(ARCHIVE));
    assert!(
        !fixture
            .jmap_create_subscribed(20, "Sub", archive, Some(false))
            .await?
    );
    assert_eq!(fixture.lsub().await?, [""; 0]);
    assert!(!fixture.is_subscribed(20).await?);
    Ok(())
}

#[tokio::test]
async fn jmap_can_refuse_the_subscription_waiting_at_a_path() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Work/Later", true).await?;
    let update = UpdateMailboxInput {
        is_subscribed: Some(false),
        ..renamed(WORK_SUB, "Later")
    };
    fixture.jmap_set(vec![update], &[]).await?;
    assert_eq!(fixture.lsub().await?, [""; 0]);
    assert!(!fixture.is_subscribed(WORK_SUB).await?);
    Ok(())
}

#[tokio::test]
async fn destroying_a_nested_mailbox_over_jmap_removes_its_subscription() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.subscribe("Archive/Sub", true).await?;
    fixture.subscribe("Work/Sub", true).await?;
    fixture.jmap_set(Vec::new(), &[ARCHIVE_SUB]).await?;
    assert_eq!(fixture.lsub().await?, ["Work/Sub"]);
    Ok(())
}

#[tokio::test]
async fn imap_rename_carries_the_subscriptions_of_the_whole_branch() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.create("Archive/Plans/May").await?;
    for path in ["Archive", "Archive/Plans/May", "Archive/Sub"] {
        fixture.subscribe(path, true).await?;
    }
    fixture.subscribe("Old/Plans", true).await?;
    assert_eq!(
        fixture.rename("Archive", "Old").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.lsub().await?,
        ["Old", "Old/Plans", "Old/Plans/May", "Old/Sub"]
    );
    assert!(fixture.is_subscribed(ARCHIVE_SUB).await?);
    Ok(())
}

#[tokio::test]
async fn delete_refuses_a_parent_with_children_from_either_protocol_and_changes_nothing()
-> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    assert_eq!(
        fixture.create("Projects/2026").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.create("Projects2").await?,
        MailboxMutationOutcome::Ok
    );
    fixture.append("Archive", 1).await?;
    fixture.append("Archive/Sub", 2).await?;
    fixture.append("Projects", 3).await?;
    fixture.append("Projects/2026", 4).await?;
    fixture.subscribe("Archive", true).await?;
    fixture.subscribe("Projects", true).await?;

    let paths_before = fixture.paths().await?;
    let jmap_before = fixture
        .databases
        .mailboxes(instance(), &fixture.account)
        .await?;
    let subs_before = fixture
        .databases
        .subscribed_mailboxes(instance(), &fixture.account)
        .await?;

    assert_eq!(
        fixture.delete("Archive").await?,
        MailboxMutationOutcome::HasChildren,
        "parent whose child was created over JMAP must not be deleted"
    );
    assert_eq!(
        fixture.delete("Projects").await?,
        MailboxMutationOutcome::HasChildren,
        "parent whose child was created over IMAP must not be deleted"
    );

    assert_eq!(fixture.paths().await?, paths_before);
    let jmap_after = fixture
        .databases
        .mailboxes(instance(), &fixture.account)
        .await?;
    assert_eq!(jmap_after.change_counter, jmap_before.change_counter);
    assert_eq!(jmap_after.mailboxes, jmap_before.mailboxes);
    assert_eq!(
        fixture
            .databases
            .subscribed_mailboxes(instance(), &fixture.account)
            .await?,
        subs_before
    );
    assert_eq!(fixture.message_count("Archive").await?, 1);
    assert_eq!(fixture.message_count("Archive/Sub").await?, 1);
    assert_eq!(fixture.message_count("Projects").await?, 1);
    assert_eq!(fixture.message_count("Projects/2026").await?, 1);

    // Deleting the child unblocks the parent even while a sibling shares its name prefix.
    assert_eq!(
        fixture.delete("Projects/2026").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.delete("Projects").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.paths().await?,
        [
            "INBOX",
            "Archive",
            "Archive/Sub",
            "Projects2",
            "Work",
            "Work/Sub"
        ]
    );
    Ok(())
}

#[tokio::test]
async fn delete_removes_a_branch_bottom_up_by_path_and_keeps_subscriptions() -> TestResult {
    let fixture = Fixture::new().await?;
    fixture.jmap_create(ARCHIVE, "Archive", None).await?;
    fixture
        .jmap_create(ARCHIVE_SUB, "Sub", Some(MailboxId::from_u128(ARCHIVE)))
        .await?;
    fixture
        .jmap_create(14, "2026", Some(MailboxId::from_u128(ARCHIVE_SUB)))
        .await?;
    fixture
        .jmap_create(20, "Receipts", Some(fixture.inbox))
        .await?;
    fixture
        .jmap_create(21, "May", Some(MailboxId::from_u128(20)))
        .await?;
    assert_eq!(
        fixture.create("Work/2026").await?,
        MailboxMutationOutcome::Ok
    );
    fixture.subscribe("Work", true).await?;
    fixture.subscribe("Work/2026", true).await?;

    assert_eq!(
        fixture.delete("Archive").await?,
        MailboxMutationOutcome::HasChildren
    );
    assert_eq!(
        fixture.delete("Archive/Sub").await?,
        MailboxMutationOutcome::HasChildren
    );
    assert_eq!(
        fixture.delete("inbox/Receipts").await?,
        MailboxMutationOutcome::HasChildren
    );
    assert_eq!(
        fixture.delete("INBOX").await?,
        MailboxMutationOutcome::CannotDeleteInbox
    );

    assert_eq!(
        fixture.delete("Archive/Sub/2026").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.delete("Archive/Sub").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(fixture.delete("Archive").await?, MailboxMutationOutcome::Ok);
    assert_eq!(
        fixture.delete("inbox/Receipts/May").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.delete("INBOX/Receipts").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.delete("Work/2026").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(fixture.delete("Work").await?, MailboxMutationOutcome::Ok);

    assert_eq!(fixture.paths().await?, ["INBOX"]);
    let jmap_mailboxes = fixture
        .databases
        .mailboxes(instance(), &fixture.account)
        .await?
        .mailboxes;
    assert_eq!(jmap_mailboxes.len(), 1);
    assert_eq!(jmap_mailboxes[0].id, fixture.inbox);
    assert_eq!(
        fixture
            .databases
            .subscribed_mailboxes(instance(), &fixture.account)
            .await?,
        [
            SubscribedMailbox {
                name: "INBOX".into(),
                selectable: true,
            },
            SubscribedMailbox {
                name: "Work".into(),
                selectable: false,
            },
            SubscribedMailbox {
                name: "Work/2026".into(),
                selectable: false,
            },
        ]
    );
    Ok(())
}

impl Fixture {
    /// The tree as JMAP shows it: each name with its parent's name, in order.
    async fn jmap_tree(&self) -> Result<Vec<(String, Option<String>)>, Box<dyn std::error::Error>> {
        let mailboxes = self
            .databases
            .mailboxes(instance(), &self.account)
            .await?
            .mailboxes;
        let mut tree: Vec<_> = mailboxes
            .iter()
            .map(|mailbox| {
                let parent = mailboxes
                    .iter()
                    .find(|parent| Some(parent.id) == mailbox.parent_id)
                    .map(|parent| parent.name.clone());
                (mailbox.name.clone(), parent)
            })
            .collect();
        tree.sort();
        Ok(tree)
    }

    /// Everything a refused write must leave alone.
    async fn state(&self) -> Result<impl PartialEq + std::fmt::Debug, Box<dyn std::error::Error>> {
        let snapshot = self.databases.mailboxes(instance(), &self.account).await?;
        Ok((
            snapshot.change_counter,
            snapshot.mailboxes,
            self.paths().await?,
            self.lsub().await?,
        ))
    }
}

fn node(name: &str, parent: Option<&str>) -> (String, Option<String>) {
    (name.into(), parent.map(str::to_owned))
}

#[tokio::test]
async fn a_path_created_over_imap_is_a_tree_over_jmap_made_in_one_write() -> TestResult {
    let fixture = Fixture::new().await?;
    let before = fixture.change_counter().await?;
    assert_eq!(
        fixture.create("Work/Projects/2026").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.jmap_tree().await?,
        [
            node("2026", Some("Projects")),
            node("INBOX", None),
            node("Projects", Some("Work")),
            node("Work", None),
        ]
    );
    assert_eq!(fixture.change_counter().await?, before + 1);
    assert_eq!(fixture.changed_since(before).await?.len(), 3);

    fixture.create("inbox/Receipts").await?;
    assert!(
        fixture
            .jmap_tree()
            .await?
            .contains(&node("Receipts", Some("INBOX")))
    );
    Ok(())
}

#[tokio::test]
async fn jmap_refuses_a_name_imap_made_under_the_same_parent() -> TestResult {
    let fixture = Fixture::new().await?;
    fixture.create("Work/Projects").await?;
    let work = fixture.opened("Work").await?.ok_or("Work exists")?;
    let create =
        |creation_id: &str, id: u128, name: &str, parent_id: Option<String>| CreateMailboxInput {
            creation_id: creation_id.into(),
            assigned_id: MailboxId::from_u128(id),
            name: name.into(),
            parent_id,
            role: None,
            sort_order: 0,
            is_subscribed: Some(false),
        };
    let result = fixture
        .databases
        .set_mailboxes(
            instance(),
            &fixture.account,
            &MailboxSetRequest {
                if_in_state: None,
                creates: vec![
                    create("nested", 30, "Projects", Some(work.to_string())),
                    create("top", 31, "Work", None),
                    create("elsewhere", 32, "Projects", None),
                ],
                updates: Vec::new(),
                destroys: Vec::new(),
                on_destroy_remove_emails: false,
            },
        )
        .await?;
    assert_eq!(
        result.not_created,
        [
            ("nested".into(), MailboxSetFailure::DuplicateName),
            ("top".into(), MailboxSetFailure::DuplicateName),
        ]
    );
    assert_eq!(
        fixture.paths().await?,
        ["INBOX", "Projects", "Work", "Work/Projects"]
    );
    Ok(())
}

#[tokio::test]
async fn imap_rename_moves_a_branch_from_either_protocol_and_keeps_its_contents() -> TestResult {
    for from_jmap in [true, false] {
        let fixture = Fixture::new().await?;
        if from_jmap {
            let sub = MailboxId::from_u128(ARCHIVE_SUB);
            fixture.jmap_create(ARCHIVE, "Archive", None).await?;
            fixture
                .jmap_create(ARCHIVE_SUB, "Sub", Some(MailboxId::from_u128(ARCHIVE)))
                .await?;
            fixture.jmap_create(20, "2026", Some(sub)).await?;
        } else {
            fixture.create("Archive/Sub/2026").await?;
        }
        fixture.append("Archive/Sub", 1).await?;
        fixture.append("Archive/Sub/2026", 2).await?;
        fixture.move_first_out_and_back("Archive/Sub/2026").await?;
        fixture.subscribe("Archive/Sub", true).await?;
        fixture.subscribe("Archive/Sub/2026", true).await?;
        let sub = fixture.select("Archive/Sub").await?.ok_or("Sub exists")?;
        let year = fixture
            .select("Archive/Sub/2026")
            .await?
            .ok_or("2026 exists")?;
        let before = fixture.change_counter().await?;

        assert_eq!(
            fixture.rename("Archive/Sub", "Work/Old/Plans").await?,
            MailboxMutationOutcome::Ok
        );
        assert_eq!(
            fixture.jmap_tree().await?,
            [
                node("2026", Some("Plans")),
                node("Archive", None),
                node("INBOX", None),
                node("Old", Some("Work")),
                node("Plans", Some("Old")),
                node("Work", None),
            ]
        );
        assert_eq!(
            fixture.lsub().await?,
            ["Work/Old/Plans", "Work/Old/Plans/2026"]
        );
        let mut changed = fixture.changed_since(before).await?;
        changed.sort();
        let mut expected = Vec::new();
        for path in ["Work", "Work/Old", "Work/Old/Plans"] {
            let id = fixture.opened(path).await?.ok_or("Mailbox exists")?;
            expected.push(id.to_string());
        }
        expected.sort();
        assert_eq!(changed, expected, "2026 did not change");

        for (path, old) in [("Work/Old/Plans", sub), ("Work/Old/Plans/2026", year)] {
            let new = fixture.select(path).await?.ok_or("Mailbox exists")?;
            assert_eq!(new.id, old.id);
            assert_eq!(new.uid_validity, old.uid_validity);
            assert_eq!(new.uid_next, old.uid_next);
            assert_eq!(new.messages, old.messages);
        }
    }
    Ok(())
}

impl Fixture {
    /// Leaves the Mailbox's one Message with a UID other than one, which renumbering would lose.
    async fn move_first_out_and_back(&self, path: &str) -> TestResult {
        let id = self.opened(path).await?.ok_or("Mailbox exists")?;
        self.move_first(id, "INBOX").await?;
        self.move_first(self.inbox, path).await?;
        Ok(())
    }
}

#[tokio::test]
async fn imap_rename_changes_name_and_parent_at_once() -> TestResult {
    let fixture = Fixture::new().await?;
    for path in ["Archive/A", "Archive/B", "Work/A"] {
        fixture.create(path).await?;
    }
    let moved = fixture.opened("Archive/A").await?;
    // Neither half alone is possible: `Archive/B` and `Work/A` are both taken.
    assert_eq!(
        fixture.rename("Archive/A", "Work/B").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(fixture.opened("Work/B").await?, moved);
    assert_eq!(
        fixture.rename("Work/B", "Top").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(
        fixture.paths().await?,
        ["INBOX", "Archive", "Archive/B", "Top", "Work", "Work/A"]
    );
    Ok(())
}

#[tokio::test]
async fn jmap_changes_name_and_parent_at_once() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture
        .jmap_create(20, "Taken", Some(MailboxId::from_u128(ARCHIVE)))
        .await?;
    let update = UpdateMailboxInput {
        name: Some("Taken".into()),
        ..moved(ARCHIVE_SUB, Some(WORK))
    };
    fixture.jmap_set(vec![update], &[]).await?;
    assert_eq!(
        fixture.opened("Work/Taken").await?,
        Some(MailboxId::from_u128(ARCHIVE_SUB))
    );
    Ok(())
}

#[tokio::test]
async fn a_refused_imap_rename_changes_nothing() -> TestResult {
    let fixture = Fixture::with_two_subs().await?;
    fixture.create("Projects/2026").await?;
    fixture.subscribe("Projects/2026", true).await?;
    let before = fixture.state().await?;
    for (from, to, outcome) in [
        ("Work", "Work/New", MailboxMutationOutcome::InvalidName),
        (
            "Projects",
            "Projects/2026/New/Deep",
            MailboxMutationOutcome::InvalidName,
        ),
        (
            "Projects",
            "Archive/Sub",
            MailboxMutationOutcome::AlreadyExists,
        ),
        (
            "Archive/Sub",
            "Projects/2026",
            MailboxMutationOutcome::AlreadyExists,
        ),
        (
            "Archive/Sub",
            "Archive/Sub",
            MailboxMutationOutcome::AlreadyExists,
        ),
        (
            "Archive/Sub",
            "Inbox",
            MailboxMutationOutcome::CannotRenameToInbox,
        ),
        ("INBOX", "Work/Sub", MailboxMutationOutcome::AlreadyExists),
        (
            "INBOX",
            "inbox",
            MailboxMutationOutcome::CannotRenameToInbox,
        ),
        ("Missing", "New/Parent", MailboxMutationOutcome::NotFound),
    ] {
        assert_eq!(fixture.rename(from, to).await?, outcome, "{from} to {to}");
        assert_eq!(fixture.state().await?, before, "{from} to {to}");
    }
    Ok(())
}

#[tokio::test]
async fn imap_rename_of_inbox_moves_its_messages_and_leaves_its_children() -> TestResult {
    let fixture = Fixture::new().await?;
    fixture
        .jmap_create(20, "Receipts", Some(fixture.inbox))
        .await?;
    fixture.append("INBOX", 1).await?;
    fixture.append("INBOX/Receipts", 2).await?;
    assert_eq!(
        fixture.rename("INBOX", "Old/2026").await?,
        MailboxMutationOutcome::Ok
    );
    assert_eq!(fixture.opened("INBOX").await?, Some(fixture.inbox));
    assert_eq!(
        fixture.jmap_tree().await?,
        [
            node("2026", Some("Old")),
            node("INBOX", None),
            node("Old", None),
            node("Receipts", Some("INBOX")),
        ]
    );
    assert_eq!(fixture.message_count("INBOX").await?, 0);
    assert_eq!(fixture.message_count("INBOX/Receipts").await?, 1);
    assert_eq!(fixture.message_count("Old/2026").await?, 1);
    Ok(())
}

#[tokio::test]
async fn jmap_moves_and_destroys_a_branch_made_over_imap() -> TestResult {
    let fixture = Fixture::new().await?;
    fixture.create("Projects/2026/May").await?;
    fixture.jmap_create(WORK, "Work", None).await?;
    let year = fixture
        .opened("Projects/2026")
        .await?
        .ok_or("2026 exists")?;
    let update = UpdateMailboxInput {
        id: year.to_string(),
        ..moved(0, Some(WORK))
    };
    fixture.jmap_set(vec![update], &[]).await?;
    assert_eq!(
        fixture.paths().await?,
        ["INBOX", "Projects", "Work", "Work/2026", "Work/2026/May"]
    );
    let result = fixture
        .databases
        .set_mailboxes(
            instance(),
            &fixture.account,
            &MailboxSetRequest {
                if_in_state: None,
                creates: Vec::new(),
                updates: Vec::new(),
                destroys: vec![year.to_string()],
                on_destroy_remove_emails: false,
            },
        )
        .await?;
    assert_eq!(
        result.not_destroyed,
        [(year.to_string(), MailboxSetFailure::MailboxHasChild)]
    );
    Ok(())
}
