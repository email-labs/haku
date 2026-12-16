//! Compute's deployment settings are validated before startup touches storage.

use std::process::Command;

#[test]
fn invalid_dns_server_stops_startup_and_names_the_setting() -> anyhow::Result<()> {
    let file = tempfile::NamedTempFile::new()?;
    let output = Command::new(env!("CARGO_BIN_EXE_haku-compute"))
        .env_clear()
        .env("HAKU_COMPUTE_BIND", "127.0.0.1:0")
        .env("HAKU_REGISTRY_URL", "postgres://localhost/postgres")
        .env("HAKU_INSTANCE_DIRECTORY", file.path())
        .env("HAKU_CONTROL_PLANE_SECRET", "1".repeat(64))
        .env("HAKU_EDGE_SECRET", "2".repeat(64))
        .env("HAKU_WORKER_SECRET", "3".repeat(64))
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
