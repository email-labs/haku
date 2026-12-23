//! Act on the Mailbox tree in one protocol and check it in the other, against real SQLite files.

use haku_core::{
    email_address::EmailAddress,
    imap::{AppendOutcome, MailboxContents, MailboxMutationOutcome, TransferOutcome},
    message::{ImapMetadata, Uid},
    storage_quota::StorageLimits,
};
use haku_id::{InstanceId, MailAccountId, MailboxId, MessageId};
use haku_storage::{
    AppendMessage, CreateMailboxInput, ExistingPassword, InstanceDatabases, MailboxSetRequest,
    NewMessage,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const NOW: i64 = 1_800_000_000;
const ARCHIVE: u128 = 10;
const WORK: u128 = 11;
const ARCHIVE_SUB: u128 = 12;
const WORK_SUB: u128 = 13;

/// One Mail Account whose Mailboxes are nested over JMAP and read over IMAP.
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

    async fn jmap_create(&self, id: u128, name: &str, parent: Option<MailboxId>) -> TestResult {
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
                        is_subscribed: false,
                    }],
                    updates: Vec::new(),
                    destroys: Vec::new(),
                    on_destroy_remove_emails: false,
                },
            )
            .await?;
        assert_eq!(result.not_created, []);
        Ok(())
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
                from,
                to,
                &[first_uid()],
                &[MessageId::from_u128(900)],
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
                from,
                to,
                &[first_uid()],
                &[MessageId::from_u128(901)],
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
        fixture.rename("Old/Sub", "Elsewhere").await?,
        MailboxMutationOutcome::NotFound,
        "renaming a Mailbox nested over JMAP waits for #382"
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
    let delete = async |path: &'static str| {
        fixture
            .databases
            .delete_mailbox(instance(), &fixture.account, path)
            .await
    };
    assert_eq!(delete("Sub").await?, MailboxMutationOutcome::NotFound);
    assert_eq!(delete("Work/Sub").await?, MailboxMutationOutcome::Ok);
    assert_eq!(
        fixture.paths().await?,
        ["INBOX", "Archive", "Archive/Sub", "Work"]
    );
    Ok(())
}
