//! Compute's deployment settings are validated before startup touches storage.

use std::{path::Path, process::Command};

fn compute(instance_path: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_haku-compute"));
    command
        .env_clear()
        .env("HAKU_COMPUTE_BIND", "127.0.0.1:0")
        .env("HAKU_REGISTRY_URL", "postgres://localhost/postgres")
        .env("HAKU_INSTANCE_DIRECTORY", instance_path)
        .env("HAKU_CONTROL_PLANE_SECRET", "1".repeat(64))
        .env("HAKU_EDGE_SECRET", "2".repeat(64))
        .env("HAKU_WORKER_SECRET", "3".repeat(64));
    command
}

#[test]
fn invalid_dns_server_stops_startup_and_names_the_setting() -> anyhow::Result<()> {
    let file = tempfile::NamedTempFile::new()?;
    let output = compute(file.path())
        .env("HAKU_EDGE_HOSTNAME", "Mx.Example.Test.")
        .env("HAKU_DNS_SERVER", "127.0.0.1")
        .output()?;

    let stderr = String::from_utf8(output.stderr)?;
    assert!(!output.status.success());
    assert!(
        stderr.contains("HAKU_DNS_SERVER must be a socket address"),
        "unexpected startup error: {stderr}"
    );
    Ok(())
}

#[test]
fn missing_or_invalid_edge_hostname_stops_startup() -> anyhow::Result<()> {
    let file = tempfile::NamedTempFile::new()?;
    for (hostname, message) in [
        (None, "must be set"),
        (Some(""), "must not be empty"),
        (Some("https://mx.example.test"), "must be a domain name"),
        (Some("mx..example.test"), "must be a domain name"),
    ] {
        let mut command = compute(file.path());
        if let Some(hostname) = hostname {
            command.env("HAKU_EDGE_HOSTNAME", hostname);
        }
        let output = command.output()?;
        let stderr = String::from_utf8(output.stderr)?;
        assert!(!output.status.success());
        assert!(
            stderr.contains(&format!("HAKU_EDGE_HOSTNAME {message}")),
            "unexpected startup error: {stderr}"
        );
    }
    Ok(())
}
