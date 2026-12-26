#!/usr/bin/env bash
# Serves the console, then activates external SMTP over implicit TLS and STARTTLS with Test Send,
# and checks each way a Test Send is refused.
set -euo pipefail

source "$(dirname "$0")/../lib/compose-harness.sh"

refused_test() {
  local script=$1 stage=$2 connection=${3:-implicit}
  printf '%s\n' "$script" > "$HAKU_SMTP_FIXTURES/implicit.json"
  local output
  if output=$(sending_test external-recipient@example.net "$connection" 2>&1); then
    echo "Expected Test Send to fail at $stage" >&2
    return 1
  fi
  if [[ "$output" != *"\"stage\":\"$stage\""* ]]; then
    printf 'Missing %s diagnostic: %s\n' "$stage" "$output" >&2
    return 1
  fi
  printf '%s\n' "$output"
}

# `sending test` reports a bad setting without touching the Platform Registry, here unreachable.
check_sending_settings() {
  local setting pids=()
  for setting in HAKU_COMPUTE_URL HAKU_CONTROL_PLANE_SECRET HAKU_SENDING_STALE_SECONDS; do
    (
      if outcome=$(api_exec env HAKU_REGISTRY_URL=postgres://nobody@127.0.0.1:1/none "$setting=invalid" \
        haku sending test --domain example.test --from "$HAKU_SEED_MAIL_ADDRESS" \
        --to external-recipient@example.net 2>&1); then
        echo "A Test Send ran with an invalid $setting" >&2
        exit 1
      fi
      if [[ "$outcome" != *"$setting"* ]]; then
        printf 'Missing %s diagnostic: %s\n' "$setting" "$outcome" >&2
        exit 1
      fi
    ) &
    pids+=($!)
  done
  local status=0
  for pid in "${pids[@]}"; do
    wait "$pid" || status=1
  done
  return "$status"
}

check_sending() {
  local recipient=external-recipient@example.net
  local outcome
  check_sending_settings
  if outcome=$(sending_test "$recipient" missing 2>&1); then
    echo "An unknown Sending Connection was accepted" >&2
    return 1
  fi
  [[ "$outcome" == *"Unknown Sending Connection"* ]] || return 1

  registry_query "UPDATE sending_catalog SET refreshed_at = clock_timestamp() - interval '1 hour'"
  if ! outcome=$(sending_test "$recipient" implicit 2>&1); then
    printf '%s\n' "$outcome" >&2
    return 1
  fi
  [[ "$outcome" == *"Sending Connection catalog is stale"* ]] || return 1
  [[ "$outcome" == *'"username":"[redacted]"'* && "$outcome" != *"fixture@example.net"* ]] || return 1
  sending_status | grep 'active: implicit.*last test: passed' >/dev/null
  sending_test "$recipient" starttls
  sending_status | grep 'active: starttls.*last test: passed' >/dev/null
  python3 - <<'PYTHON'
import os
from email import policy
from email.parser import BytesParser
from pathlib import Path

root = Path(os.environ["HAKU_SMTP_FIXTURES"])
for mode in ("implicit", "starttls"):
    data = (root / f"{mode}.eml").read_bytes()
    headers, body = data.split(b"\r\n\r\n", 1)
    assert b"\n" not in headers.replace(b"\r\n", b"")
    assert body == b"This is a Haku Test Send.\r\n.No reply is needed.\r\n"
    message = BytesParser(policy=policy.default).parsebytes(data)
    assert message["From"].addresses[0].addr_spec == os.environ["HAKU_SEED_MAIL_ADDRESS"]
    assert message["To"].addresses[0].addr_spec == "external-recipient@example.net"
    assert message["DKIM-Signature"] is None
PYTHON

  outcome=$(refused_test '{"reject_auth": true}' auth)
  [[ "$outcome" == *'"code":535'* && "$outcome" == *'"enhancedStatus":"5.7.8"'* &&
     "$outcome" == *'"summary":null'* ]] || return 1
  outcome=$(refused_test '{"size": 1}' mail)
  [[ "$outcome" == *'"reason":"size_limit"'* && "$outcome" == *'1 octet'* ]] || return 1
  outcome=$(refused_test '{"recipient_replies": {"external-recipient@example.net": "550 5.1.1 rejected"}}' rcpt)
  [[ "$outcome" == *'"code":550'* && "$outcome" == *'"enhancedStatus":"5.1.1"'* ]] || return 1
  outcome=$(refused_test '{}' tls bad-certificate-name)
  [[ "$outcome" == *'"reason":"certificate_name_mismatch"'* ]] || return 1

  outcome=$(refused_test "{\"final_reply\": \"550 5.7.1 denied for $recipient\"}" final_reply)
  [[ "$outcome" == *'"code":550'* &&
     "$outcome" == *'"enhancedStatus":"5.7.1"'* && "$outcome" == *'[redacted]@example.net'* ]] || return 1
  [[ "$outcome" != *"$recipient"* ]] || return 1
  sending_status | grep 'active: starttls.*last test: failed' >/dev/null

  check_redacted_credentials

  outcome=$(refused_test '{"drop_after_data": true}' final_reply)
  [[ "$outcome" == *'"deliveryUncertain":true'* ]] || return 1
  sending_status | grep 'active: starttls.*last test: failed' >/dev/null
}

# No output repeats the configured username or password, whatever form the username takes.
check_redacted_credentials() {
  local password outcome connection
  password=$(<"$HAKU_SMTP_FIXTURES/password")
  outcome=$(refused_test "{\"final_reply\": \"550 5.7.1 fixture@example.net $password denied\"}" final_reply)
  [[ "$outcome" == *'"summary":"[redacted] [redacted] denied"'* &&
     "$outcome" != *"fixture@example.net"* && "$outcome" != *"$password"* ]] || return 1
  for connection in literal-username quoted-username; do
    outcome=$(refused_test '{}' auth "$connection")
    [[ "$outcome" == *'"username":"[redacted]"'* && "$outcome" != *secret* &&
       "$outcome" != *"$password"* ]] || return 1
  done
}

docker compose up --no-build --wait api smtp-receiver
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
echo "Compose setup activated external SMTP over implicit TLS and STARTTLS"
check_logs_are_redacted
