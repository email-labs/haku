#!/usr/bin/env bash
# Interrupts a Test Send, rotates a provider password, receives a Message, and sends others over SMTP
# Submission and JMAP.
set -euo pipefail

source "$(dirname "$0")/../lib/compose-harness.sh"

# Worker verifies each activation when it starts, so a restart with another secret file reports it.
wait_for_status() {
  local expected=$1
  for _ in {1..150}; do
    if sending_status | grep "$expected" >/dev/null; then
      return 0
    fi
    sleep 0.2
  done
  printf 'Sending status never matched %s\n' "$expected" >&2
  return 1
}

check_secret_rotation() {
  local recipient=external-recipient@example.net
  local secret="$HAKU_SENDING_DIRECTORY/rotating-password"
  sending_test "$recipient" rotating
  sending_status | grep 'active: rotating.*readiness: ready' >/dev/null || return 1

  printf 'rotated-%s\n' "$(openssl rand -hex 16)" > "$secret"
  docker compose restart --timeout 1 worker
  wait_for_status 'active: rotating.*readiness: not_ready (secret_mismatch)' || return 1

  cp "$HAKU_SENDING_DIRECTORY/password" "$secret"
  docker compose restart --timeout 1 worker
  wait_for_status 'active: rotating.*readiness: ready' || return 1
}

check_interrupted_test() {
  local recipient=external-recipient@example.net
  local output="$HAKU_SMTP_FIXTURES/interrupted.log"
  local test_id competing test_pid
  echo '{"final_stall_seconds": 90}' > "$HAKU_SMTP_FIXTURES/implicit.json"
  sending_test "$recipient" implicit > "$output" 2>&1 &
  test_pid=$!

  for _ in {1..150}; do
    test_id=$(registry_query "SELECT test_id FROM jobs
      WHERE completed_at IS NULL AND possible_handoff IS NOT NULL")
    if [[ -n "$test_id" ]]; then
      break
    fi
    sleep 0.2
  done
  [[ "$test_id" =~ ^test_[0-7][0-9a-hjkmnp-tv-z]{25}$ ]] || return 1
  if competing=$(sending_test "$recipient" starttls 2>&1); then
    echo "A concurrent Test Send was accepted for the same Domain" >&2
    return 1
  fi
  [[ "$competing" == *"$test_id is already running"* ]] || return 1

  docker compose kill worker
  registry_query "UPDATE jobs SET claim_expires_at = clock_timestamp() WHERE test_id = '$test_id'"
  docker compose up --no-build --no-deps --detach worker
  if wait "$test_pid"; then
    echo "An interrupted Test Send was accepted" >&2
    return 1
  fi
  grep -q '"state":"interrupted".*"deliveryUncertain":true' "$output"
  sending_status | grep "active: starttls.*last test: interrupted $test_id" >/dev/null

  for _ in {1..50}; do
    if [[ "$(registry_query 'SELECT count(*) FROM jobs WHERE message_object IS NOT NULL')" == 0 ]]; then
      return 0
    fi
    sleep 0.2
  done
  echo "Completed Test Send objects were not released" >&2
  return 1
}

start_seeded_stack
sending_test external-recipient@example.net starttls
check_interrupted_test
check_secret_rotation
echo "Compose setup interrupted a Test Send and followed a rotated provider password"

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

python3 deploy/docker/test-jmap-submission.py

# Read Compute's volume from a throwaway container: the service image has no shell.
docker run --rm -i --volume "${COMPOSE_PROJECT_NAME}_compute-data:/data:ro" \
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

check_logs_are_redacted
