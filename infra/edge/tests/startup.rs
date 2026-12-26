//! Edge's deployment settings are validated before startup opens a listener.

use std::process::{Command, Output};

/// Runs Edge with `hostname`. No later setting is present, so an accepted hostname still ends
/// startup, at `HAKU_COMPUTE_URL`.
fn start_edge(hostname: &str) -> std::io::Result<Output> {
    Command::new(env!("CARGO_BIN_EXE_haku-edge"))
        .env_clear()
        .env("HAKU_EDGE_SMTP_BIND", "127.0.0.1:0")
        .env("HAKU_EDGE_SUBMISSION_BIND", "127.0.0.1:0")
        .env("HAKU_EDGE_SUBMISSIONS_BIND", "127.0.0.1:0")
        .env("HAKU_EDGE_IMAP_BIND", "127.0.0.1:0")
        .env("HAKU_EDGE_IMAP_TLS_BIND", "127.0.0.1:0")
        .env("HAKU_EDGE_JMAP_BIND", "127.0.0.1:0")
        .env("HAKU_EDGE_JMAP_ORIGIN", "https://mail.example.test")
        .env("HAKU_EDGE_HOSTNAME", hostname)
        .output()
}

#[test]
fn invalid_hostname_stops_startup() -> anyhow::Result<()> {
    for (hostname, message) in [
        ("", "must not be empty"),
        (".", "must be a domain name"),
        ("..", "must be a domain name"),
        ("-bad.example", "must be a domain name"),
        ("mx..example.test", "must be a domain name"),
        ("mx.example.test..", "must be a domain name"),
        ("https://mx.example.test", "must be a domain name"),
    ] {
        let output = start_edge(hostname)?;
        let stderr = String::from_utf8(output.stderr)?;
        assert!(!output.status.success());
        assert!(
            stderr.contains(&format!("HAKU_EDGE_HOSTNAME {message}")),
            "unexpected startup error for {hostname:?}: {stderr}"
        );
    }
    Ok(())
}

#[test]
fn hostname_may_end_with_the_root_dot() -> anyhow::Result<()> {
    for hostname in ["mx.example.test", "Mx.Example.Test."] {
        let stderr = String::from_utf8(start_edge(hostname)?.stderr)?;
        assert!(
            stderr.contains("HAKU_COMPUTE_URL must be set"),
            "unexpected startup error for {hostname:?}: {stderr}"
        );
    }
    Ok(())
}
