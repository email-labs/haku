//! Mail Account sign-in: the one place that checks an address and a password.
//!
//! A caller keeps only its protocol's part. It reads the credentials, says who is asking and
//! whether a recent check may be reused, and turns the [`SignIn`] into its own answer.

mod credential_cache;

pub(crate) use credential_cache::{CredentialCache, KEY_LENGTH as CREDENTIAL_CACHE_KEY_LENGTH};

use std::fmt;

use argon2::{Argon2, PasswordHash, PasswordVerifier, password_hash};
use axum::http::StatusCode;
use haku_core::email_address::EmailAddress;
use haku_id::{InstanceId, MailAccountId};
use haku_storage::MailAccountCredential;
use haku_telemetry::redact::RedactedEmail;
use secrecy::{ExposeSecret, SecretString};

use crate::{Compute, MAX_MAIL_PASSWORD_LENGTH, internal_error_caused_by};

/// Who asks for a sign-in, as logged when it is refused.
#[derive(Clone, Copy, Debug)]
pub(crate) enum SignInCaller {
    /// Edge, for an IMAP or SMTP client. Its request does not say which of the two.
    Edge,
    /// A JMAP request.
    Jmap,
}

impl SignInCaller {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Edge => "edge",
            Self::Jmap => "jmap",
        }
    }
}

/// Whether a password that was checked recently is accepted without hashing it again.
///
/// The credential is read on every sign-in either way, so a reset or a deletion takes effect at
/// once.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum RecentChecks {
    /// For a protocol that signs in on every request.
    Reuse,
    /// For a protocol that signs in once per connection.
    Ignore,
}

/// The Mail Account a sign-in opened. Printing it hides the address's local part.
#[derive(Clone, Eq, PartialEq)]
pub(crate) struct SignedIn {
    pub(crate) instance_id: InstanceId,
    pub(crate) mail_account_id: MailAccountId,
    pub(crate) address: EmailAddress,
}

impl fmt::Debug for SignedIn {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SignedIn")
            .field("instance_id", &self.instance_id)
            .field("mail_account_id", &self.mail_account_id)
            .field("address", &RedactedEmail::new(self.address.as_str()))
            .finish()
    }
}

/// The answer to a sign-in.
#[derive(Debug, Eq, PartialEq)]
pub(crate) enum SignIn {
    /// The password opens this Mail Account.
    SignedIn(SignedIn),
    /// The credentials are wrong. Which part was wrong is never said.
    Refused,
    /// Haku could not check the credentials, which says nothing about them.
    NotChecked,
}

impl Compute {
    /// Checks a username, as the client sent it, and a password.
    ///
    /// A refusal is logged here once, and so is a failure to check, as an error of Haku. An
    /// address without a Mail Account takes as long to refuse as a wrong password.
    pub(crate) async fn sign_in(
        &self,
        username: &str,
        password: SecretString,
        caller: SignInCaller,
        recent_checks: RecentChecks,
    ) -> SignIn {
        let address = username.parse::<EmailAddress>().ok();
        match self
            .check_sign_in(address.as_ref(), password, recent_checks)
            .await
        {
            Ok(Some(signed_in)) => SignIn::SignedIn(signed_in),
            Ok(None) => {
                // Text that is not an address is left out: people type passwords there.
                tracing::info!(
                    event = "mail_account.sign_in_failed",
                    caller = caller.as_str(),
                    domain = address.as_ref().map(EmailAddress::domain),
                    "Mail Account sign-in failed"
                );
                SignIn::Refused
            }
            Err(_logged_failure) => SignIn::NotChecked,
        }
    }

    /// Returns the Mail Account the credentials open, or `None` when they are wrong.
    async fn check_sign_in(
        &self,
        address: Option<&EmailAddress>,
        password: SecretString,
        recent_checks: RecentChecks,
    ) -> Result<Option<SignedIn>, StatusCode> {
        if !(1..=MAX_MAIL_PASSWORD_LENGTH).contains(&password.expose_secret().len()) {
            return Ok(None);
        }
        let candidate = match address {
            Some(address) => self.sign_in_candidate(address).await?,
            None => None,
        };
        let Some((signed_in, password_hash)) = candidate else {
            // The answer is a refusal even if the password is the stand-in's own.
            check_password(password, self.stand_in_password_hash.clone()).await?;
            return Ok(None);
        };
        let verified = match recent_checks {
            RecentChecks::Reuse => {
                self.check_password_once(&signed_in, password, password_hash)
                    .await?
            }
            RecentChecks::Ignore => check_password(password, password_hash).await?,
        };
        Ok(verified.then_some(signed_in))
    }

    /// Finds the Mail Account an address names, and its password hash, through the Platform
    /// Registry's route for its Domain.
    async fn sign_in_candidate(
        &self,
        address: &EmailAddress,
    ) -> Result<Option<(SignedIn, String)>, StatusCode> {
        let Some(instance_id) = self.route(address.domain()).await? else {
            return Ok(None);
        };
        let credential = self
            .databases
            .mail_account_credential(instance_id, address)
            .await
            .map_err(|cause| internal_error_caused_by("cannot read a mail credential", cause))?;
        Ok(
            credential.map(|MailAccountCredential { id, password_hash }| {
                let signed_in = SignedIn {
                    instance_id,
                    mail_account_id: id,
                    address: address.clone(),
                };
                (signed_in, password_hash)
            }),
        )
    }

    /// Checks a password unless the same one recently matched the same hash of the same Mail
    /// Account.
    async fn check_password_once(
        &self,
        signed_in: &SignedIn,
        password: SecretString,
        password_hash: String,
    ) -> Result<bool, StatusCode> {
        let fingerprint = self.check_fingerprint(signed_in, &password, &password_hash);
        if self.credential_cache.contains(&fingerprint) {
            return Ok(true);
        }
        let verified = check_password(password, password_hash).await?;
        if verified {
            self.credential_cache.insert(fingerprint);
        }
        Ok(verified)
    }

    /// Names one check of a password against one hash of one Mail Account.
    fn check_fingerprint(
        &self,
        signed_in: &SignedIn,
        password: &SecretString,
        password_hash: &str,
    ) -> [u8; 32] {
        self.credential_cache.fingerprint(
            &format!("{}:{}", signed_in.instance_id, signed_in.mail_account_id),
            password_hash,
            password.expose_secret(),
        )
    }
}

/// Checks a password against an Argon2id hash, away from the async threads.
///
/// A hash that cannot be read or computed is a failure, not a wrong password.
async fn check_password(password: SecretString, hash: String) -> Result<bool, StatusCode> {
    let verified = tokio::task::spawn_blocking(move || {
        let hash = PasswordHash::new(&hash)?;
        Argon2::default().verify_password(password.expose_secret().as_bytes(), &hash)
    })
    .await
    .map_err(|cause| internal_error_caused_by("mail credential check failed", cause))?;
    match verified {
        Ok(()) => Ok(true),
        Err(password_hash::Error::PasswordInvalid) => Ok(false),
        Err(cause) => Err(internal_error_caused_by(
            "cannot check a mail credential",
            cause,
        )),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::{sync::Arc, time::Duration};

    use haku_id::{InstanceId, MailAccountId};
    use haku_storage::{ExistingPassword, InstanceDatabases};
    use secrecy::SecretString;
    use serde_json::{Value, json};
    use sqlx::{PgPool, postgres::PgPoolOptions, types::Text};
    use tracing::Dispatch;

    use super::{RecentChecks, SignIn, SignInCaller};
    use crate::{
        Compute, MAIL_PASSWORD_SALT_LENGTH, MAX_MAIL_PASSWORD_LENGTH, hash_password,
        tests::registry_compute,
    };

    pub(crate) const PASSWORD: &str = "synthetic credential";
    /// The password of the stand-in hash, which a real Compute never knows.
    const STAND_IN_PASSWORD: &str = "synthetic stand-in";
    const INSTANCE: InstanceId = InstanceId::from_u128(1);

    /// The log lines this thread writes while the value lives.
    pub(crate) struct Logs {
        file: tempfile::NamedTempFile,
        _default: tracing::subscriber::DefaultGuard,
        /// With a second dispatcher alive, a parallel test cannot cache callsites as disabled.
        _other: Dispatch,
    }

    impl Logs {
        pub(crate) fn capture() -> anyhow::Result<Self> {
            let file = tempfile::NamedTempFile::new()?;
            let other = Dispatch::new(tracing::subscriber::NoSubscriber::default());
            let subscriber = tracing_subscriber::fmt()
                .json()
                .flatten_event(true)
                .with_writer(file.reopen()?)
                .finish();
            Ok(Self {
                file,
                _default: tracing::subscriber::set_default(subscriber),
                _other: other,
            })
        }

        pub(crate) fn lines(&self) -> anyhow::Result<Vec<Value>> {
            Ok(std::fs::read_to_string(self.file.path())?
                .lines()
                .map(serde_json::from_str)
                .collect::<Result<_, _>>()?)
        }
    }

    pub(crate) fn hash(password: &str) -> anyhow::Result<String> {
        Ok(hash_password(
            &SecretString::from(password),
            &[3; MAIL_PASSWORD_SALT_LENGTH],
        )?)
    }

    pub(crate) async fn add_mail_account(
        compute: &Compute,
        address: &str,
        password_hash: &str,
    ) -> anyhow::Result<MailAccountId> {
        Ok(compute
            .databases
            .provision_mail_account(
                INSTANCE,
                None,
                &address.parse()?,
                password_hash,
                ExistingPassword::Keep,
            )
            .await?
            .id)
    }

    /// A Compute with no Mail Accounts and no registry, whose stand-in password is known.
    pub(crate) async fn unrouted_compute() -> anyhow::Result<(tempfile::TempDir, Compute)> {
        let (directory, compute) = crate::delivery::tests::test_compute(1024).await?;
        let mut compute = Arc::into_inner(compute).expect("the only handle to Compute");
        compute.stand_in_password_hash = hash(STAND_IN_PASSWORD)?;
        Ok((directory, compute))
    }

    /// A Compute that routes `example.test`, or `None` when no test registry is configured.
    pub(crate) async fn sign_in_compute() -> anyhow::Result<Option<(tempfile::TempDir, Compute)>> {
        let Some((directory, mut compute)) = registry_compute().await? else {
            return Ok(None);
        };
        compute.stand_in_password_hash = hash(STAND_IN_PASSWORD)?;
        sqlx::query("INSERT INTO domains (name, instance_id) VALUES ('example.test', $1)")
            .bind(Text(INSTANCE))
            .execute(&compute.registry)
            .await?;
        add_mail_account(&compute, "ada@example.test", &hash(PASSWORD)?).await?;
        Ok(Some((directory, compute)))
    }

    /// A registry that refuses connections, and gives up sooner than a real Compute.
    pub(crate) fn unreachable_registry() -> anyhow::Result<PgPool> {
        Ok(PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(100))
            .connect_lazy("postgres://postgres@127.0.0.1:1/haku")?)
    }

    async fn sign_in(compute: &Compute, username: &str, password: &str) -> SignIn {
        compute
            .sign_in(
                username,
                SecretString::from(password),
                SignInCaller::Edge,
                RecentChecks::Ignore,
            )
            .await
    }

    /// Checks that the credentials are refused with one log line, which names only the Domain.
    async fn assert_refused(
        compute: &Compute,
        username: &str,
        password: &str,
        domain: Option<&str>,
    ) -> anyhow::Result<()> {
        let logs = Logs::capture()?;
        assert_eq!(
            sign_in(compute, username, password).await,
            SignIn::Refused,
            "{username}"
        );
        let mut lines = logs.lines()?;
        assert_eq!(lines.len(), 1, "{lines:?}");
        let line = lines[0].as_object_mut().expect("a log line is an object");
        assert!(line.remove("timestamp").is_some());
        let mut expected = json!({
            "level": "INFO",
            "target": "haku_compute::sign_in",
            "message": "Mail Account sign-in failed",
            "event": "mail_account.sign_in_failed",
            "caller": "edge",
        });
        if let Some(domain) = domain {
            expected["domain"] = json!(domain);
        }
        assert_eq!(lines[0], expected);
        Ok(())
    }

    /// Checks that a failure of Haku is neither a refusal nor logged as one.
    async fn assert_not_checked(compute: &Compute, username: &str) -> anyhow::Result<()> {
        let logs = Logs::capture()?;
        assert_eq!(
            sign_in(compute, username, PASSWORD).await,
            SignIn::NotChecked,
            "{username}"
        );
        let lines = logs.lines()?;
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert_eq!(lines[0]["event"], "request.internal_error");
        assert_eq!(lines[0]["level"], "ERROR");
        Ok(())
    }

    #[tokio::test]
    async fn the_right_password_opens_the_mail_account() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let grace = add_mail_account(&compute, "grace@example.test", &hash("another")?).await?;
        let logs = Logs::capture()?;
        // A Domain is matched in any letter case, as mail clients may send it.
        let SignIn::SignedIn(signed_in) = sign_in(&compute, "grace@Example.TEST", "another").await
        else {
            anyhow::bail!("the right password was not accepted");
        };
        assert_eq!(signed_in.instance_id, INSTANCE);
        assert_eq!(signed_in.mail_account_id, grace);
        assert_eq!(signed_in.address.as_str(), "grace@example.test");
        let printed = format!("{:?}", SignIn::SignedIn(signed_in));
        assert!(printed.contains("[redacted]@example.test"), "{printed}");
        assert!(!printed.contains("grace"), "{printed}");
        assert_eq!(logs.lines()?, Vec::<Value>::new());
        Ok(())
    }

    #[tokio::test]
    async fn wrong_credentials_are_refused_and_logged_once() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let known = Some("example.test");
        assert_refused(&compute, "ada@example.test", "wrong", known).await?;
        assert_refused(&compute, "nobody@example.test", PASSWORD, known).await?;
        assert_refused(
            &compute,
            "ada@unrouted.test",
            PASSWORD,
            Some("unrouted.test"),
        )
        .await?;
        assert_refused(&compute, "not an address", PASSWORD, None).await?;
        assert_refused(&compute, "ada@not a domain", PASSWORD, None).await
    }

    #[tokio::test]
    async fn the_stand_in_password_opens_nothing() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        for (username, domain) in [
            ("nobody@example.test", Some("example.test")),
            ("ada@unrouted.test", Some("unrouted.test")),
            ("not an address", None),
        ] {
            assert_refused(&compute, username, STAND_IN_PASSWORD, domain).await?;
        }
        Ok(())
    }

    /// An address refused without this check would answer sooner than a wrong password, which
    /// would show that nobody has it.
    #[tokio::test]
    async fn an_address_without_a_mail_account_costs_a_check() -> anyhow::Result<()> {
        let Some((_directory, mut compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        // A stand-in hash that cannot be read makes every check against it fail.
        compute.stand_in_password_hash = "not a hash".to_owned();
        for username in ["nobody@example.test", "ada@unrouted.test", "not an address"] {
            assert_not_checked(&compute, username).await?;
        }
        Ok(())
    }

    #[tokio::test]
    async fn a_password_of_the_wrong_length_is_refused_even_if_it_matches() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let longest = "x".repeat(MAX_MAIL_PASSWORD_LENGTH);
        let overlong = "x".repeat(MAX_MAIL_PASSWORD_LENGTH + 1);
        add_mail_account(&compute, "longest@example.test", &hash(&longest)?).await?;
        add_mail_account(&compute, "overlong@example.test", &hash(&overlong)?).await?;
        add_mail_account(&compute, "empty@example.test", &hash("")?).await?;

        let known = Some("example.test");
        assert_refused(&compute, "empty@example.test", "", known).await?;
        assert_refused(&compute, "overlong@example.test", &overlong, known).await?;
        assert!(matches!(
            sign_in(&compute, "longest@example.test", &longest).await,
            SignIn::SignedIn(_)
        ));
        Ok(())
    }

    /// Signs in as a protocol that does so on every request.
    async fn sign_in_reusing(compute: &Compute, username: &str, password: &str) -> SignIn {
        compute
            .sign_in(
                username,
                SecretString::from(password),
                SignInCaller::Jmap,
                RecentChecks::Reuse,
            )
            .await
    }

    /// Signs Ada in twice, so that the check of [`PASSWORD`] is remembered.
    async fn remember_ada(compute: &Compute) -> anyhow::Result<MailAccountId> {
        let first = sign_in_reusing(compute, "ada@example.test", PASSWORD).await;
        let SignIn::SignedIn(signed_in) = &first else {
            anyhow::bail!("the right password was not accepted");
        };
        assert_eq!(
            sign_in_reusing(compute, "ada@example.test", PASSWORD).await,
            first
        );
        Ok(signed_in.mail_account_id)
    }

    #[tokio::test]
    async fn a_repeated_sign_in_reuses_the_recent_check() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let stored_hash = hash("another")?;
        add_mail_account(&compute, "grace@example.test", &stored_hash).await?;
        let first = sign_in_reusing(&compute, "grace@example.test", "another").await;
        let SignIn::SignedIn(grace) = &first else {
            anyhow::bail!("the right password was not accepted");
        };
        let password = SecretString::from("another");
        let remembered = compute.check_fingerprint(grace, &password, &stored_hash);
        assert!(compute.credential_cache.contains(&remembered));

        // Hashing against this one always fails, so only a remembered check can be accepted.
        let unreadable = "not a hash";
        let updated = compute
            .databases
            .reset_mail_account_password(INSTANCE, grace.mail_account_id, unreadable)
            .await?;
        assert!(updated);
        assert_eq!(
            sign_in_reusing(&compute, "grace@example.test", "another").await,
            SignIn::NotChecked
        );
        compute
            .credential_cache
            .insert(compute.check_fingerprint(grace, &password, unreadable));
        assert_eq!(
            sign_in_reusing(&compute, "grace@example.test", "another").await,
            first
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_remembered_check_opens_only_its_own_mail_account() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        add_mail_account(&compute, "grace@example.test", &hash("another")?).await?;
        remember_ada(&compute).await?;
        for (username, password) in [
            ("ada@example.test", "wrong"),
            ("grace@example.test", PASSWORD),
            ("nobody@example.test", PASSWORD),
        ] {
            assert_eq!(
                sign_in_reusing(&compute, username, password).await,
                SignIn::Refused,
                "{username}"
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn a_reset_password_replaces_a_remembered_one_at_once() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let ada = remember_ada(&compute).await?;
        let updated = compute
            .databases
            .reset_mail_account_password(INSTANCE, ada, &hash("replacement")?)
            .await?;
        assert!(updated);
        assert_eq!(
            sign_in_reusing(&compute, "ada@example.test", PASSWORD).await,
            SignIn::Refused
        );
        assert!(matches!(
            sign_in_reusing(&compute, "ada@example.test", "replacement").await,
            SignIn::SignedIn(signed_in) if signed_in.mail_account_id == ada
        ));
        Ok(())
    }

    #[tokio::test]
    async fn a_remembered_password_does_not_outlive_its_mail_account() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        let deleted = remember_ada(&compute).await?;
        assert!(
            compute
                .databases
                .remove_mail_account(INSTANCE, deleted)
                .await?
        );
        assert_eq!(
            sign_in_reusing(&compute, "ada@example.test", PASSWORD).await,
            SignIn::Refused
        );

        let recreated =
            add_mail_account(&compute, "ada@example.test", &hash("replacement")?).await?;
        assert_ne!(recreated, deleted);
        assert_eq!(
            sign_in_reusing(&compute, "ada@example.test", PASSWORD).await,
            SignIn::Refused
        );
        assert!(matches!(
            sign_in_reusing(&compute, "ada@example.test", "replacement").await,
            SignIn::SignedIn(signed_in) if signed_in.mail_account_id == recreated
        ));
        Ok(())
    }

    #[tokio::test]
    async fn an_unreachable_registry_is_not_a_refusal() -> anyhow::Result<()> {
        let (_directory, mut compute) = unrouted_compute().await?;
        compute.registry = unreachable_registry()?;
        assert_not_checked(&compute, "ada@example.test").await
    }

    #[tokio::test]
    async fn an_unusable_instance_database_is_not_a_refusal() -> anyhow::Result<()> {
        let Some((directory, mut compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        compute.databases = InstanceDatabases::new(directory.path().join("missing"));
        assert_not_checked(&compute, "ada@example.test").await
    }

    #[tokio::test]
    async fn an_unreadable_password_hash_is_not_a_refusal() -> anyhow::Result<()> {
        let Some((_directory, compute)) = sign_in_compute().await? else {
            return Ok(());
        };
        compute
            .databases
            .provision_mail_account(
                INSTANCE,
                None,
                &"ada@example.test".parse()?,
                "not a hash",
                ExistingPassword::Replace,
            )
            .await?;
        assert_not_checked(&compute, "ada@example.test").await
    }
}
