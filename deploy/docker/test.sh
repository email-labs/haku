#!/usr/bin/env bash
# Starts the Compose setup with fresh secrets, receives a message through Edge
# and checks that Compute stored it in the seeded mail account's INBOX.
set -euo pipefail

cd "$(dirname "$0")/../.."
project=${COMPOSE_PROJECT_NAME:-haku-compose-test}
export COMPOSE_PROJECT_NAME=$project
export COMPOSE_PROFILES=relay
# The first overlay provides the DKIM DNS fixture and the Test Send SMTP receiver, the second the seed.
export COMPOSE_FILE=compose.yaml:deploy/docker/test.compose.yaml:deploy/docker/seed.compose.yaml
if [ "${HAKU_CI_COMPOSE:-0}" = "1" ]; then
  export COMPOSE_FILE="${COMPOSE_FILE}:deploy/docker/ci.compose.yaml:deploy/docker/ci-test.compose.yaml:deploy/docker/ci-seed.compose.yaml"
  export HAKU_TEST_PYTHON_IMAGE=${HAKU_TEST_PYTHON_IMAGE:-python:3.14-alpine}
fi
export HAKU_POSTGRES_PASSWORD HAKU_COMPUTE_REGISTRY_PASSWORD HAKU_CONTROL_PLANE_SECRET \
  HAKU_EDGE_SECRET HAKU_SEED_MAIL_PASSWORD HAKU_WORKER_SECRET HAKU_WORKER_REGISTRY_PASSWORD \
  HAKU_DKIM_KEY_ENCRYPTION_KEY
HAKU_POSTGRES_PASSWORD=$(openssl rand -hex 32)
HAKU_COMPUTE_REGISTRY_PASSWORD=$(openssl rand -hex 32)
HAKU_CONTROL_PLANE_SECRET=$(openssl rand -hex 32)
HAKU_EDGE_SECRET=$(openssl rand -hex 32)
HAKU_WORKER_SECRET=$(openssl rand -hex 32)
HAKU_WORKER_REGISTRY_PASSWORD=$(openssl rand -hex 32)
HAKU_SEED_MAIL_PASSWORD=$(openssl rand -hex 32)
HAKU_DKIM_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)
HAKU_DNS_FIXTURE_DIRECTORY=$(mktemp -d)
export HAKU_DNS_FIXTURE_DIRECTORY
printf '{}' > "$HAKU_DNS_FIXTURE_DIRECTORY/records.json"
export HAKU_EDGE_HOSTNAME=mx.example.test
export HAKU_SEED_INSTANCE_ID=inst_6xte605fhp98qaadxh0keyqvn0
export HAKU_SEED_MAIL_ADDRESS=seed-mail@example.test
# The first startup has no terminal, so the seed must be told the Storage Quota limits.
export HAKU_SEED_STORAGE_LIMIT=10GiB
export HAKU_SEED_MAIL_ACCOUNT_STORAGE_DEFAULT=1GiB
export HAKU_AUTH_SECRET HAKU_CONSOLE_PORT=${HAKU_CONSOLE_PORT:-8090}
HAKU_AUTH_SECRET=$(openssl rand -hex 32)
export HAKU_SMTP_PORT=${HAKU_SMTP_PORT:-2525}
export HAKU_SUBMISSION_PORT=${HAKU_SUBMISSION_PORT:-2587}
export HAKU_SUBMISSIONS_PORT=${HAKU_SUBMISSIONS_PORT:-2465}

export HAKU_IMAP_PORT=${HAKU_IMAP_PORT:-1143}
export HAKU_IMAPS_PORT=${HAKU_IMAPS_PORT:-1993}
export HAKU_JMAP_PORT=${HAKU_JMAP_PORT:-8080}
export HAKU_EDGE_JMAP_ORIGIN=https://127.0.0.1:$HAKU_JMAP_PORT
# Retries within seconds, through the same settings a deployment has.
export HAKU_RETRY_FIRST_DELAY_SECONDS=1
export HAKU_RETRY_MAX_DELAY_SECONDS=1
export HAKU_RETRY_SATURATION_DELAY_SECONDS=1
export HAKU_WORKER_UPDATE_TIMEOUT_SECONDS=2
export HAKU_RELAY_SECRET
HAKU_RELAY_SECRET=$(openssl rand -hex 32)
export HAKU_RELAY_GLOBAL_CONCURRENCY=1
export HAKU_RELAY_PER_DOMAIN_CONCURRENCY=1
export HAKU_RELAY_STATIC_ROUTES=relay.test=smtp-receiver:2525,second.relay.test=smtp-receiver:2525
export HAKU_MAX_MESSAGE_SIZE=26214400
HAKU_TLS_DIRECTORY=$(mktemp -d)
export HAKU_TLS_DIRECTORY
HAKU_SENDING_DIRECTORY=$(mktemp -d)
export HAKU_SENDING_DIRECTORY
HAKU_SMTP_FIXTURES=$(mktemp -d)
export HAKU_SMTP_FIXTURES
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker compose logs --no-color >&2 || true
  fi
  if [ "${HAKU_CI_SKIP_TEARDOWN:-0}" != "1" ] || [ "$status" -ne 0 ]; then
    docker compose down --timeout 1 --volumes || true
  fi
  rm -rf "$HAKU_TLS_DIRECTORY" "$HAKU_SENDING_DIRECTORY" "$HAKU_SMTP_FIXTURES" "$HAKU_DNS_FIXTURE_DIRECTORY"
}
trap cleanup EXIT
source deploy/docker/edge-certificate.sh
export SSL_CERT_FILE="$HAKU_TLS_DIRECTORY/chain.pem"
export NODE_EXTRA_CA_CERTS="$HAKU_TLS_DIRECTORY/chain.pem"
source deploy/docker/smtp-fixtures.sh
cp "$HAKU_SMTP_FIXTURES/password" "$HAKU_SENDING_DIRECTORY/password"
cp "$HAKU_SMTP_FIXTURES/password" "$HAKU_SENDING_DIRECTORY/rotating-password"
chmod 755 "$HAKU_SENDING_DIRECTORY"
chmod 644 "$HAKU_SENDING_DIRECTORY/password" "$HAKU_SENDING_DIRECTORY/rotating-password"
cat > "$HAKU_SENDING_DIRECTORY/connections.json" <<EOF
{
  "connections": {
    "relay": {"kind": "haku_relay"},
    "implicit": {
      "kind": "external_smtp", "host": "smtp-receiver", "port": 2465,
      "tls": "implicit_tls", "username": "fixture@example.net", "password_file": "password"
    },
    "starttls": {
      "kind": "external_smtp", "host": "smtp-receiver", "port": 2587,
      "tls": "starttls", "username": "fixture@example.net", "password_file": "password"
    },
    "rotating": {
      "kind": "external_smtp", "host": "smtp-receiver", "port": 2587,
      "tls": "starttls", "username": "fixture@example.net", "password_file": "rotating-password"
    },
    "literal-username": {
      "kind": "external_smtp", "host": "smtp-receiver", "port": 2465,
      "tls": "implicit_tls", "username": "secret-user@[192.0.2.1]", "password_file": "password"
    },
    "quoted-username": {
      "kind": "external_smtp", "host": "smtp-receiver", "port": 2465,
      "tls": "implicit_tls", "username": "\\"secret user\\"@provider.test", "password_file": "password"
    },
    "bad-certificate-name": {
      "kind": "external_smtp", "host": "wrong-smtp-name", "port": 2465,
      "tls": "implicit_tls", "username": "fixture@example.net", "password_file": "password"
    }
  },
  "assignments": {"$HAKU_SEED_INSTANCE_ID": {"default": "implicit"}}
}
EOF
phase=${HAKU_COMPOSE_PHASE:-all}
case "$phase" in
  all|sending|sending-core|sending-lifecycle|delivery|delivery-lifecycle|outage-retries|dkim-relay|dkim|relay) ;;
  *) echo "Unknown HAKU_COMPOSE_PHASE: $phase" >&2; exit 1 ;;
esac

if [ "${HAKU_TEST_SKIP_BUILD:-0}" != "1" ]; then
  docker compose build migrate compute edge worker relay
fi

source deploy/docker/test-sending.sh

wait_for_seed() {
  local seed
  seed=$(docker compose ps --all --quiet seed)
  test "$(docker wait "$seed")" = 0
}

cache_containers() {
  HAKU_API_CONTAINER=$(docker compose ps --quiet api)
  HAKU_PG_CONTAINER=$(docker compose ps --quiet postgres)
  export HAKU_API_CONTAINER HAKU_PG_CONTAINER
}

wait_for_catalog() {
  for _ in {1..150}; do
    if test "$(pg_exec psql --username=haku --dbname=haku \
      --no-psqlrc --tuples-only --no-align --command='SELECT count(*) FROM sending_catalog')" = 1; then
      return 0
    fi
    sleep 0.2
  done
  echo "Worker did not publish sending_catalog in time" >&2
  return 1
}

sending_status() {
  api_exec haku sending status
}

if [ "$phase" = "all" ] || [ "$phase" = "sending" ] || [ "$phase" = "sending-core" ]; then
docker compose up --no-build --wait api smtp-receiver
cache_containers
# Check the shell and its built assets before Compute starts.
python3 - <<'PYTHON'
import json, os, re, urllib.request

origin = "http://127.0.0.1:" + os.environ["HAKU_CONSOLE_PORT"]
def read(path):
    with urllib.request.urlopen(origin + path, timeout=10) as response:
        return response.read()

shell = read("/").decode()
assert "<title>Haku" in shell
assets = set(re.findall(r'(?:src|href)="(/assets/[^"]+)"', shell))
for extension in (".css", ".js"):
    assert any(path.endswith(extension) for path in assets), assets
for path in assets:
    assert read(path), path
assert json.loads(read("/api/auth/get-session")) is None
assert "openapi" in json.loads(read("/openapi.json"))
PYTHON
docker compose up --no-build --detach seed
# The seed runs once Compute is up; wait for it to finish.
wait_for_seed
python3 deploy/docker/test-submission.py before-activation

test "$(sending_status | sed -n 1p)" = 'example.test  active: none  desired: unknown (worker not reporting)  readiness: not_ready (no_activation)'
if outcome=$(sending_test external-recipient@example.net implicit 2>&1); then
  echo "Test Send was accepted before Worker published the catalog" >&2
  exit 1
fi
[[ "$outcome" == *"has not published a Sending Connection catalog"* ]] || exit 1
docker compose up --no-build --no-deps --wait worker relay
wait_for_catalog
test "$(sending_status | sed -n 1p)" = 'example.test  active: none  desired: implicit (pending_test)  readiness: not_ready (no_activation)'
check_sending
if [ "$phase" = "sending-core" ]; then
  python3 deploy/docker/test-diagnostics.py logs
fi
fi

if [ "$phase" = "sending-lifecycle" ] || [ "$phase" = "delivery-lifecycle" ]; then
  docker compose up --no-build --wait api edge worker relay
  cache_containers
  docker compose up --no-build --no-deps --detach seed
  wait_for_seed
  wait_for_catalog
  sending_test external-recipient@example.net starttls
fi

if [ "$phase" = "all" ] || [ "$phase" = "sending" ] || [ "$phase" = "sending-lifecycle" ] || [ "$phase" = "delivery-lifecycle" ]; then
check_interrupted_test
check_secret_rotation
echo "Compose setup activated external SMTP over implicit TLS and STARTTLS"
if [ "$phase" = "sending" ] || [ "$phase" = "sending-lifecycle" ]; then
  python3 deploy/docker/test-diagnostics.py logs
fi
fi

if [ "$phase" = "delivery" ] || [ "$phase" = "outage-retries" ]; then
  docker compose up --no-build --wait api edge worker relay
  cache_containers
  docker compose up --no-build --no-deps --detach seed
  wait_for_seed
  wait_for_catalog
  sending_test external-recipient@example.net starttls
fi

if [ "$phase" = "all" ] || [ "$phase" = "delivery" ] || [ "$phase" = "delivery-lifecycle" ]; then

python3 - <<'PYTHON'
import base64
import imaplib
import json
import os
import smtplib
import ssl
import time
import urllib.error
import urllib.request

for attempt in range(40):
    try:
        smtp = smtplib.SMTP("127.0.0.1", int(os.environ["HAKU_SMTP_PORT"]), timeout=10)
        break
    except (ConnectionRefusedError, smtplib.SMTPServerDisconnected):
        time.sleep(0.5)
else:
    raise SystemExit("Edge did not accept connections")
credentials = os.environ["HAKU_SEED_MAIL_ADDRESS"] + ":" + os.environ["HAKU_SEED_MAIL_PASSWORD"]
authorization = "Basic " + base64.b64encode(credentials.encode()).decode()
origin = os.environ["HAKU_EDGE_JMAP_ORIGIN"]
context = ssl.create_default_context(cafile=os.environ["SSL_CERT_FILE"])
request = urllib.request.Request(origin + "/.well-known/jmap", headers={"Authorization": authorization})
with urllib.request.urlopen(request, timeout=10, context=context) as response:
    session = json.load(response)
assert session["apiUrl"] == origin + "/jmap/api"

event_url = session["eventSourceUrl"].replace("{types}", "Email").replace("{closeafter}", "state").replace("{ping}", "1")
request = urllib.request.Request(event_url, headers={"Authorization": authorization})
with urllib.request.urlopen(request, timeout=10, context=context) as events:
    assert events.headers.get_content_type() == "text/event-stream"
    assert events.readline() == b"event: ping\n"
    assert json.loads(events.readline().removeprefix(b"data: ")) == {"interval": 1}
    assert events.readline() == b"\n"
    with imaplib.IMAP4("127.0.0.1", int(os.environ["HAKU_IMAP_PORT"]), timeout=10) as imap:
        imap.starttls(ssl_context=ssl._create_unverified_context())
        assert imap.login(os.environ["HAKU_SEED_MAIL_ADDRESS"], os.environ["HAKU_SEED_MAIL_PASSWORD"])[0] == "OK"
        assert imap.select("INBOX") == ("OK", [b"0"])
        imap.send(b"idle-test IDLE\r\n")
        assert imap.readline().startswith(b"+ ")
        message = b"From: <sender@outside.example>\r\nSubject: Hello\r\nMessage-ID: <1@outside.example>\r\n\r\nHello\r\n"
        with smtp:
            smtp.ehlo("client.example")
            smtp.mail("sender@outside.example")
            assert smtp.rcpt("nobody@example.test")[0] == 550
            assert smtp.rcpt("seed-mail@example.test")[0] == 250
            assert smtp.data(message)[0] == 250
        assert imap.readline() == b"* 1 EXISTS\r\n"
        imap.send(b"DONE\r\n")
        assert imap.readline().startswith(b"idle-test OK ")

    while line := events.readline():
        if line == b"event: state\n":
            break
    else:
        raise AssertionError("JMAP push ended before the state update")
    event = {}
    while (line := events.readline().strip()):
        name, value = line.split(b": ", 1)
        event[name] = value
    account = session["primaryAccounts"]["urn:ietf:params:jmap:mail"]
    assert json.loads(event[b"data"]) == {"@type": "StateChange", "changed": {account: {"Email": "1"}}}
    assert event[b"id"].decode() == account + ":1"
    assert events.read() == b""

request = urllib.request.Request(event_url, headers={
    "Authorization": authorization,
    "Last-Event-ID": account + ":0",
})
with urllib.request.urlopen(request, timeout=10, context=context) as replay:
    assert replay.readline() == b"event: state\n"
    assert b"StateChange" in replay.read()

PYTHON

python3 - <<'PYTHON'
import imaplib, os, ssl
with imaplib.IMAP4("127.0.0.1", int(os.environ["HAKU_IMAP_PORT"]), timeout=10) as imap:
    imap.starttls(ssl_context=ssl._create_unverified_context())
    imap.login(os.environ["HAKU_SEED_MAIL_ADDRESS"], os.environ["HAKU_SEED_MAIL_PASSWORD"])
    imap.select("INBOX")
    status, messages = imap.fetch("1", "(RFC822)")
    assert status == "OK" and b"Subject: Hello" in messages[0][1] and b"Hello" in messages[0][1]
PYTHON

python3 deploy/docker/test-submission.py after-activation
# The two SMTP replies acknowledge acceptance before delivery may have happened.
for ((waited = 0; waited < 150; waited++)); do
  completed=$(registry_query "SELECT count(*) FROM completed_jobs c JOIN jobs j USING (job_id)
    WHERE j.message_object IS NULL AND jsonb_path_query_array(j.recipients, '\$.progress[*].outcome')
      = '[\"accepted_by_remote\", \"accepted_by_remote\"]'")
  if [ "$completed" = 2 ]; then
    break
  fi
  sleep 0.2
done
test "$completed" = 2
echo "Compose setup accepted SMTP Submission on 465 and 587, delivered both, and saved a client Sent copy"
fi

if [ "$phase" = "all" ] || [ "$phase" = "outage-retries" ]; then
check_retries
echo "Compose setup retried only the remaining recipients after a temporary failure and a lost reply"
python3 deploy/docker/test-notices.py "${NOTICES[@]}"
echo "Compose setup left a notice after a permanent rejection and after an unconfirmed ending"
check_compute_outage
python3 deploy/docker/test-diagnostics.py
echo "Compose setup delivered through a Compute outage and added the notice afterwards"
if [ "$phase" = "outage-retries" ]; then
  python3 deploy/docker/test-diagnostics.py logs
fi
fi

if [ "$phase" = "all" ] || [ "$phase" = "delivery" ] || [ "$phase" = "delivery-lifecycle" ]; then
python3 deploy/docker/test-jmap-submission.py

# Read Compute's volume from a throwaway container: the service image has no shell.
docker run --rm -i --volume "${project}_compute-data:/data:ro" \
  --volume "$HAKU_SMTP_FIXTURES:/fixtures:ro" \
  --env HAKU_SEED_INSTANCE_ID "${HAKU_TEST_PYTHON_IMAGE:-python:3.13-slim}" python3 - <<'PYTHON'
import base64
import collections
import json
import os
import sqlite3
from pathlib import Path

data = Path("/data")
instance = os.environ["HAKU_SEED_INSTANCE_ID"]
assert not list((data / "messages" / "test-sends" / instance).iterdir())
with sqlite3.connect((data / f"{instance}.sqlite3").as_uri() + "?mode=ro", uri=True) as db:
    [(uid, name, key)] = db.execute(
        "SELECT mm.uid, mb.name, m.message_object FROM mailbox_messages mm"
        " JOIN mailboxes mb ON mb.id = mm.mailbox_id JOIN messages m ON m.id = mm.message_id"
        # The rest of the INBOX is failure notices.
        " WHERE mb.name = 'INBOX' AND m.subject = 'Hello'"
    )
    assert (uid, name) == (1, "INBOX")
    prepared = [
        message
        for (object_key,) in db.execute("SELECT message_object FROM submissions")
        if b"Subject: Compose SMTP submission\r\n"
        in (message := (data / "messages" / instance / object_key).read_bytes())
    ]
    assert len(prepared) == 2, len(prepared)
    assert db.execute("SELECT count(*) FROM outbox").fetchone() == (0,)
assert (data / "messages" / instance / key).read_bytes().endswith(b"Hello\r\n")
received = []
for path in Path("/fixtures").glob("delivery-*.json"):
    transaction = json.loads(path.read_text())
    message = base64.b64decode(transaction["message"], validate=True)
    if b"Subject: Compose SMTP submission\r\n" in message:
        assert transaction["recipients"] == ["visible@external.test", "blind@external.test"]
        assert b"\r\nbcc:" not in message.split(b"\r\n\r\n", 1)[0].lower()
        received.append(message)
assert collections.Counter(received) == collections.Counter(prepared)
PYTHON
echo "Compose setup received a message"
fi

if [ "$phase" = "dkim-relay" ] || [ "$phase" = "dkim" ] || [ "$phase" = "relay" ]; then
  docker compose up --no-build --wait api edge worker relay
  cache_containers
  docker compose up --no-build --no-deps --detach seed
  wait_for_seed
  wait_for_catalog
fi

if [ "$phase" = "all" ] || [ "$phase" = "dkim-relay" ] || [ "$phase" = "dkim" ] || [ "$phase" = "relay" ]; then
# DKIM selectors, through the control plane's dkim command against Compute. The DNS fixture
# answers from records.json, which the driver rewrites before each check.
HAKU_COMPOSE_PHASE="$phase" python3 - <<'PYTHON'
import base64
import json
import os
import re
import subprocess
from pathlib import Path

phase = os.environ.get("HAKU_COMPOSE_PHASE", "all")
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


api_container = os.environ.get("HAKU_API_CONTAINER")
HAKU_CMD = ["docker", "exec", "-i", api_container, "haku"] if api_container else ["docker", "compose", "exec", "-T", "api", "haku"]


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

if phase == "relay":
    subprocess.run(["python3", "deploy/docker/test-relay.py", "test-no-selector"], check=True)
    staged = dkim_ok(*in_domain("stage", "--selector", "mail-2026"))
    value = selector(staged, "mail-2026")["txt_value"]
    publish({record_name("mail-2026"): [split(value)]})
    active = dkim_ok(*in_domain("activate", "--selector", "mail-2026"))
    assert selector(active, "mail-2026")["state"] == "active", active
    enabled = dkim_ok(*in_domain("mode", "--mode", "haku"))
    assert enabled["mode"] == "haku_managed", enabled
    dns_address = subprocess.check_output(
        ["docker", "compose", "port", "--protocol", "udp", "dns-fixture", "53"], text=True
    ).strip()
    subprocess.run(["python3", "deploy/docker/test-relay.py", "deliver", dns_address], check=True)
    switched = dkim_ok(*in_domain("mode", "--mode", "provider"))
    assert switched["mode"] == "provider_managed", switched
    subprocess.run(["python3", "deploy/docker/test-relay.py", "submission-no-selector"], check=True)
else:
    status = dkim_ok(*in_domain("status"))
    assert status["key_encryption_key"] == "ready", status
    assert status["mode"] == "provider_managed" and status["selectors"] == [], status

    # The command accepts only its own mode names, not every property of the object that lists them.
    dkim_refused("mode needs --mode", *in_domain("mode", "--mode", "toString"))
    # An internationalized domain is a valid argument: Compute answers that it is not routed here.
    dkim_refused("domain_not_owned", "status", "--instance", instance, "--domain", "xn--e1afmkfd.xn--p1ai")

    # Only the instance the domain is routed to may manage its selectors.
    dkim_refused("domain_not_owned", "status", "--instance", "inst_01hzy0f2m8e9rb6w4t7kq3xv5n", "--domain", domain)

    if phase != "dkim":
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
    if phase != "dkim":
        subprocess.run(["python3", "deploy/docker/test-relay.py", "deliver", dns_address], check=True)

    switched = dkim_ok(*in_domain("mode", "--mode", "provider"))
    assert switched["mode"] == "provider_managed", switched
    assert selector(switched, "mail-2026")["state"] == "retiring", switched

    if phase != "dkim":
        subprocess.run(["python3", "deploy/docker/test-relay.py", "submission-no-selector"], check=True)

    # A discarded pending selector keeps its name reserved.
    dkim_ok(*in_domain("stage", "--selector", "mail-discard"))
    dkim_refused("pending_selector_exists", *in_domain("stage"))
    dkim_ok(*in_domain("discard", "--selector", "mail-discard"))
    dkim_refused("name_taken", *in_domain("stage", "--selector", "mail-discard"))
PYTHON
echo "Compose setup manages DKIM selectors"
if [ "$phase" = "dkim-relay" ] || [ "$phase" = "dkim" ] || [ "$phase" = "relay" ]; then
  python3 deploy/docker/test-diagnostics.py logs
fi
fi

if [ "$phase" = "all" ] || [ "$phase" = "delivery" ] || [ "$phase" = "delivery-lifecycle" ]; then
# These checks lock the Mail Account after all sending exercises have finished.
python3 - <<'PYTHON'
import base64
import imaplib
import os
import smtplib
import ssl
import urllib.error
import urllib.request

origin = os.environ["HAKU_EDGE_JMAP_ORIGIN"]
context = ssl.create_default_context(cafile=os.environ["SSL_CERT_FILE"])
credentials = os.environ["HAKU_SEED_MAIL_ADDRESS"] + ":" + os.environ["HAKU_SEED_MAIL_PASSWORD"]
authorization = "Basic " + base64.b64encode(credentials.encode()).decode()

def assert_jmap_sign_in_rejected(authorization):
    request = urllib.request.Request(origin + "/.well-known/jmap", headers={"Authorization": authorization})
    try:
        urllib.request.urlopen(request, timeout=10, context=context).close()
    except urllib.error.HTTPError as error:
        assert error.code == 401
    else:
        raise AssertionError("JMAP sign-in unexpectedly succeeded")

address = os.environ["HAKU_SEED_MAIL_ADDRESS"]
bad_authorization = "Basic " + base64.b64encode((address + ":wrong").encode()).decode()
for _ in range(2):
    assert_jmap_sign_in_rejected(bad_authorization)
with smtplib.SMTP_SSL("127.0.0.1", int(os.environ["HAKU_SUBMISSIONS_PORT"]), timeout=10,
                      context=context) as smtp:
    try:
        smtp.login(address, "wrong")
    except smtplib.SMTPAuthenticationError as error:
        assert error.smtp_code == 535
    else:
        raise AssertionError("SMTP sign-in unexpectedly succeeded")
with imaplib.IMAP4("127.0.0.1", int(os.environ["HAKU_IMAP_PORT"]), timeout=10) as imap:
    imap.starttls(ssl_context=ssl._create_unverified_context())
    for _ in range(2):
        try:
            imap.login(address, "wrong")
        except imaplib.IMAP4.error as error:
            assert "Invalid credentials" in str(error)
        else:
            raise AssertionError("IMAP sign-in unexpectedly succeeded")
assert_jmap_sign_in_rejected(authorization)
PYTHON

python3 deploy/docker/test-diagnostics.py logs
fi
