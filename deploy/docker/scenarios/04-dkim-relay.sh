#!/usr/bin/env bash
# Manages DKIM selectors and checks the mail Haku signs with them, over external SMTP and the Relay.
set -euo pipefail

source "$(dirname "$0")/../lib/compose-harness.sh"

start_seeded_stack

# DKIM selectors, through the control plane's dkim command against Compute. The DNS fixture
# answers from records.json, which the driver rewrites before each check.
python3 - <<'PYTHON'
import base64
import json
import os
import re
import subprocess
from pathlib import Path

records = Path(os.environ["HAKU_DNS_FIXTURE_DIRECTORY"]) / "records.json"
instance = os.environ["HAKU_SEED_INSTANCE_ID"]
domain = "example.test"


def publish(table):
    records.write_text(json.dumps(table), encoding="utf-8")


def record_name(selector):
    return f"{selector}._domainkey.{domain}."


def split(value):
    # Providers split long key records into character strings of at most 255 octets; split
    # short so the rejoin is exercised.
    return [value[index : index + 100] for index in range(0, len(value), 100)]


HAKU_CMD = ["deploy/docker/lib/service-exec.sh", "api", "haku"]


def dkim(*args):
    return subprocess.run(
        [*HAKU_CMD, "dkim", *args],
        capture_output=True,
        text=True,
    )


def dkim_ok(*args):
    result = dkim(*args)
    assert result.returncode == 0, result.stdout + result.stderr
    return json.loads(result.stdout)


def dkim_refused(reason, *args):
    result = dkim(*args)
    output = result.stdout + result.stderr
    assert result.returncode != 0 and reason in output, (args, output)


def selector(state, name):
    [match] = [item for item in state["selectors"] if item["name"] == name]
    return match


def in_domain(action, *args):
    return (action, "--instance", instance, "--domain", domain, *args)


publish({})

status = dkim_ok(*in_domain("status"))
assert status["key_encryption_key"] == "ready", status
assert status["mode"] == "provider_managed" and status["selectors"] == [], status

# The command accepts only its own mode names, not every property of the object that lists them.
dkim_refused("mode needs --mode", *in_domain("mode", "--mode", "toString"))
# An internationalized domain is a valid argument: Compute answers that it is not routed here.
dkim_refused("domain_not_owned", "status", "--instance", instance, "--domain", "xn--e1afmkfd.xn--p1ai")

# Only the instance the domain is routed to may manage its selectors.
dkim_refused("domain_not_owned", "status", "--instance", "inst_01hzy0f2m8e9rb6w4t7kq3xv5n", "--domain", domain)

subprocess.run(["python3", "deploy/docker/test-relay.py", "test-no-selector"], check=True)

staged = dkim_ok(*in_domain("stage"))
[pending] = [item for item in staged["selectors"] if item["state"] == "pending"]
name = pending["name"]
assert re.fullmatch(r"haku-\d{8}-[0-9a-f]{6}", name), name
assert pending["dns_name"] == record_name(name).rstrip("."), pending
value = pending["txt_value"]
assert value.startswith("v=DKIM1; k=rsa; p="), value

# A pending selector cannot be staged over, and activation needs its record in DNS.
dkim_refused("pending_selector_exists", *in_domain("stage"))
dkim_refused("dns_missing", *in_domain("activate", "--selector", name))
publish({record_name(name): [split(value)]})
active = dkim_ok(*in_domain("activate", "--selector", name))
assert selector(active, name)["state"] == "active", active
a_record = {record_name(name): [split(value)]}

# An administrator-chosen name, with each kind of bad record: the active selector stays in place.
second = dkim_ok(*in_domain("stage", "--selector", "mail-2026"))
second_value = selector(second, "mail-2026")["txt_value"]
other_key = base64.b64encode(b"a different public key").decode("ascii")
bad_records = {
    "dns_missing": {},
    "dns_conflicting": {record_name("mail-2026"): [split(second_value), split(second_value)]},
    "dns_malformed": {record_name("mail-2026"): [split(second_value.replace("DKIM1", "DKIM2"))]},
    "dns_key_mismatch": {record_name("mail-2026"): [split(f"v=DKIM1; k=rsa; p={other_key}")]},
    "dns_testing_flag": {record_name("mail-2026"): [split(second_value + "; t=y")]},
}
for reason, table in bad_records.items():
    publish({**a_record, **table})
    dkim_refused(reason, *in_domain("activate", "--selector", "mail-2026"))
    kept = dkim_ok(*in_domain("status"))
    assert selector(kept, name)["state"] == "active", (reason, kept)
    assert selector(kept, name)["private_key_present"], (reason, kept)
    assert selector(kept, "mail-2026")["state"] == "pending", (reason, kept)

# The correct record cuts over: the new selector signs, the old one is retiring with its key deleted.
publish({**a_record, record_name("mail-2026"): [split(second_value)]})
cut = dkim_ok(*in_domain("activate", "--selector", "mail-2026"))
assert selector(cut, "mail-2026")["state"] == "active", cut
retired = selector(cut, name)
assert retired["state"] == "retiring" and not retired["private_key_present"], retired
assert retired["disposition"] == "keep_published" and retired["remove_dns_after"], retired

# The retired record must leave DNS before it can be marked removed.
dkim_refused("dns_record_present", *in_domain("mark-removed", "--selector", name))
publish({record_name("mail-2026"): [split(second_value)]})
removed = dkim_ok(*in_domain("mark-removed", "--selector", name))
assert selector(removed, name)["state"] == "removed", removed

# Haku-managed signing needs the active selector; switching back retires it.
enabled = dkim_ok(*in_domain("mode", "--mode", "haku"))
assert enabled["mode"] == "haku_managed", enabled
fixtures = Path(os.environ["HAKU_SMTP_FIXTURES"])
(fixtures / "implicit.json").write_text("{}", encoding="utf-8")
capture = fixtures / "implicit.eml"
capture.unlink(missing_ok=True)
signed = subprocess.run(
    [*HAKU_CMD, "sending",
     "test", "--domain", domain, "--from", os.environ["HAKU_SEED_MAIL_ADDRESS"],
     "--to", "external-recipient@example.net", "--connection", "implicit"],
    capture_output=True,
    text=True,
)
assert signed.returncode == 0, signed.stdout + signed.stderr
assert '"state":"passed"' in signed.stdout and '"activated":true' in signed.stdout, signed.stdout
dns_address = subprocess.check_output(
    ["docker", "compose", "port", "--protocol", "udp", "dns-fixture", "53"], text=True
).strip()
verifier_bin = os.environ.get("HAKU_DKIM_VERIFIER_BIN")
verifier_image = os.environ.get("HAKU_DKIM_VERIFIER_IMAGE")
if verifier_bin:
    subprocess.run(
        [verifier_bin, "--ignored"],
        env={**os.environ, "HAKU_DKIM_TEST_MESSAGE": str(capture), "HAKU_DKIM_TEST_DNS_ADDRESS": dns_address},
        check=True,
    )
elif verifier_image:
    if (capture.stat().st_mode & 0o004) == 0:
        os.chmod(capture, 0o644)
    dns_network = f"{os.environ['COMPOSE_PROJECT_NAME']}_dkim-dns"
    container_dns_address = f"{os.environ.get('HAKU_TEST_DNS_ADDRESS', '172.31.53.53')}:53"
    subprocess.run(
        [
            "docker", "run", "--rm", "--network", dns_network,
            "--volume", f"{capture}:/capture.eml:ro",
            "--env", "HAKU_DKIM_TEST_MESSAGE=/capture.eml",
            "--env", f"HAKU_DKIM_TEST_DNS_ADDRESS={container_dns_address}",
            verifier_image,
        ],
        check=True,
    )
else:
    subprocess.run(
        ["cargo", "test", "--locked", "-p", "haku-auth", "--test", "dkim_smtp", "--", "--ignored"],
        env={**os.environ, "HAKU_DKIM_TEST_MESSAGE": str(capture), "HAKU_DKIM_TEST_DNS_ADDRESS": dns_address},
        check=True,
    )
subprocess.run(["python3", "deploy/docker/test-relay.py", "deliver", dns_address], check=True)

switched = dkim_ok(*in_domain("mode", "--mode", "provider"))
assert switched["mode"] == "provider_managed", switched
assert selector(switched, "mail-2026")["state"] == "retiring", switched

subprocess.run(["python3", "deploy/docker/test-relay.py", "submission-no-selector"], check=True)

# A discarded pending selector keeps its name reserved.
dkim_ok(*in_domain("stage", "--selector", "mail-discard"))
dkim_refused("pending_selector_exists", *in_domain("stage"))
dkim_ok(*in_domain("discard", "--selector", "mail-discard"))
dkim_refused("name_taken", *in_domain("stage", "--selector", "mail-discard"))
PYTHON
echo "Compose setup manages DKIM selectors"
check_logs_are_redacted
