"""Check that the Fly Proxy exposes only the intended Edge listeners."""

import tomllib
from pathlib import Path


def main():
    """Check service routing, session lifetime and local storage placement."""
    with Path(__file__).with_name("fly.toml").open("rb") as config_file:
        config = tomllib.load(config_file)

    env = config["env"]
    listeners = {
        25: "HAKU_EDGE_SMTP_BIND",
        465: "HAKU_EDGE_SUBMISSIONS_BIND",
        587: "HAKU_EDGE_SUBMISSION_BIND",
        993: "HAKU_EDGE_IMAP_TLS_BIND",
        443: "HAKU_EDGE_JMAP_BIND",
    }
    services = config["services"]
    assert "http_service" not in config
    assert len(services) == len(listeners)
    for service in services:
        (port,) = service["ports"]
        setting = listeners.pop(port["port"])
        assert env[setting] == f"0.0.0.0:{service['internal_port']}"
        assert service["protocol"] == "tcp"
        assert port["handlers"] == ["proxy_proto"]
        assert service["auto_stop_machines"] == "off"
        assert service["tcp_checks"]

    assert env["HAKU_EDGE_PROXY_PROTOCOL"] == "true"
    assert env["HAKU_EDGE_PROXY_TRUSTED_NETWORKS"] == "172.16.0.0/16"
    for setting in ("HAKU_COMPUTE_BIND", "HAKU_EDGE_IMAP_BIND"):
        assert env[setting].startswith("127.0.0.1:")
    volume = Path(config["mounts"]["destination"])
    instances = Path(env["HAKU_INSTANCE_DIRECTORY"])
    assert instances.is_relative_to(volume)
    assert Path(env["HAKU_MESSAGE_DIRECTORY"]) == instances / "messages"


if __name__ == "__main__":
    main()
