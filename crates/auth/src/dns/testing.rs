//! An in-memory DNS resolver for tests of Record Checks.

use std::{
    collections::HashMap,
    future::{Future, ready},
    sync::Mutex,
};

use super::{DnsLookupError, DnsResolver};

/// The character strings of each TXT record at a name.
type Records = Vec<Vec<Vec<u8>>>;

type Answers<T> = Mutex<HashMap<String, Option<Vec<T>>>>;

/// Answers DNS lookups from tables the test edits. An entry of `None` makes the lookup fail.
#[derive(Debug, Default)]
pub struct FakeDns {
    txt: Answers<Vec<Vec<u8>>>,
    mx: Answers<String>,
}

impl FakeDns {
    /// Publishes the character strings of each TXT record at a name.
    pub fn publish(&self, name: &str, records: Vec<Vec<Vec<u8>>>) {
        set(&self.txt, name, Some(records));
    }

    /// Answers that a name has no TXT records.
    pub fn withdraw(&self, name: &str) {
        set(&self.txt, name, Some(Vec::new()));
    }

    /// Makes TXT lookups at a name fail.
    pub fn fail(&self, name: &str) {
        set(&self.txt, name, None);
    }

    /// Sets the MX exchange names, including their trailing dots. An empty list means no records.
    /// Use `None` to simulate a DNS failure.
    pub fn set_mx(&self, name: &str, hosts: Option<Vec<String>>) {
        set(&self.mx, name, hosts);
    }
}

fn set<T>(answers: &Answers<T>, name: &str, answer: Option<Vec<T>>) {
    answers
        .lock()
        .expect("the DNS fixture cannot be edited after a thread panics")
        .insert(name_key(name), answer);
}

fn lookup<T: Clone>(answers: &Answers<T>, name: &str) -> Result<Vec<T>, DnsLookupError> {
    let answers = answers
        .lock()
        .map_err(|_poisoned| DnsLookupError::new("the record table is poisoned"))?;
    match answers.get(&name_key(name)) {
        Some(Some(entry)) => Ok(entry.clone()),
        Some(None) => Err(DnsLookupError::new("the test failed this lookup")),
        None => Ok(Vec::new()),
    }
}

fn name_key(name: &str) -> String {
    name.strip_suffix('.').unwrap_or(name).to_ascii_lowercase()
}

impl DnsResolver for FakeDns {
    fn txt_records(
        &self,
        name: &str,
    ) -> impl Future<Output = Result<Records, DnsLookupError>> + Send {
        ready(lookup(&self.txt, name))
    }

    fn mx_hosts(
        &self,
        name: &str,
    ) -> impl Future<Output = Result<Vec<String>, DnsLookupError>> + Send {
        ready(lookup(&self.mx, name))
    }
}

#[cfg(test)]
mod tests {
    use super::{DnsResolver, FakeDns};

    const DOMAIN: &str = "example.test";

    #[tokio::test]
    async fn in_memory_mx_answers_distinguish_missing_from_failed()
    -> Result<(), Box<dyn std::error::Error>> {
        let dns = FakeDns::default();
        dns.set_mx(DOMAIN, Some(vec!["mx.example.test.".to_owned()]));
        assert_eq!(dns.mx_hosts("EXAMPLE.TEST.").await?, ["mx.example.test."]);

        dns.set_mx(DOMAIN, Some(Vec::new()));
        assert_eq!(dns.mx_hosts(DOMAIN).await?, Vec::<String>::new());

        dns.set_mx(DOMAIN, None);
        assert!(dns.mx_hosts(DOMAIN).await.is_err());
        Ok(())
    }
}
