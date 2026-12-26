#!/usr/bin/env bash
# Retries Submissions after temporary failures, lost replies and a Compute outage, waiting longer each
# time, and leaves the sender a notice for each recipient that failed.
set -euo pipefail

source "$(dirname "$0")/../lib/compose-harness.sh"

# Waits for a Submission's completed Job whose recipients, in envelope order, ended with the
# given outcomes.
wait_for_outcomes() {
  local submission_id=$1 expected=$2 outcomes
  for _ in {1..300}; do
    outcomes=$(registry_query "SELECT jsonb_path_query_array(recipients, '\$.progress[*].outcome')
      FROM jobs WHERE submission_id = '$submission_id' AND completed_at IS NOT NULL")
    if [[ -n "$outcomes" ]]; then
      break
    fi
    sleep 0.2
  done
  [[ "$outcomes" == "$expected" ]] || {
    printf 'Submission %s ended %s, not %s\n' "$submission_id" "${outcomes:-unfinished}" "$expected" >&2
    return 1
  }
}

# Partial RCPT TO acceptance, a temporary failure and a lost final reply, each followed by a retry
# that carries only the recipients still without a final outcome.
check_retries() {
  local queued retried lost
  cat > "$HAKU_SMTP_FIXTURES/starttls.json" <<'EOF'
{
  "recipient_sequences": {
    "later@retry.test": ["451 4.2.1 Try again later"],
    "bad@retry.test": ["550 5.1.1 No such user"],
    "gone@retry.test": ["250 2.1.5 Recipient accepted", "550 5.1.1 No such user"]
  },
  "drop_after_data_once": ["lost@retry.test"]
}
EOF
  queued=$(python3 deploy/docker/test-submission.py retries) || return 1
  read -r retried lost <<< "$queued"
  wait_for_outcomes "$retried" '["accepted_by_remote", "accepted_by_remote", "confirmed_failed"]' ||
    return 1
  # The recipient rejected after the lost reply may still have the first copy.
  wait_for_outcomes "$lost" '["accepted_by_remote", "unconfirmed"]' || return 1
  docker compose logs --no-color worker |
    grep -F '"outcome":"handoff_unconfirmed_retrying"' | grep -F "$lost" >/dev/null || return 1

  python3 - <<'PYTHON' || return 1
import base64
import json
import os
from pathlib import Path

records = [
    json.loads(path.read_text())
    for path in sorted(Path(os.environ["HAKU_SMTP_FIXTURES"]).glob("attempt-*.json"))
]


def attempts(subject):
    found = [
        record for record in records
        if f"Subject: {subject}\r\n".encode() in base64.b64decode(record["message"])
    ]
    assert len({record["message"] for record in found}) == 1, "a retry changed the prepared bytes"
    return [(record["offered"], record["accepted"]) for record in found]


assert attempts("Compose retry") == [
    (["ok@retry.test", "later@retry.test", "bad@retry.test"], ["ok@retry.test"]),
    (["later@retry.test"], ["later@retry.test"]),
], attempts("Compose retry")
assert attempts("Compose lost reply") == [
    (["lost@retry.test", "gone@retry.test"], ["lost@retry.test", "gone@retry.test"]),
    (["lost@retry.test", "gone@retry.test"], ["lost@retry.test"]),
], attempts("Compose lost reply")
PYTHON
  rm "$HAKU_SMTP_FIXTURES/starttls.json"
}

# Each wait of a Submission that failed three times doubles up to the maximum, and Worker keeps to it.
check_backoff() {
  docker compose logs --no-color --no-log-prefix worker | grep -F "$1" | python3 -c '
import json
import os
import sys
from datetime import datetime
from itertools import pairwise

waits, times = [], []
for line in sys.stdin:
    event = json.loads(line)
    if event["event"] in ("job.deferred", "job.completed"):
        times.append(datetime.fromisoformat(event["timestamp"]))
    if event["event"] == "job.deferred":
        waits.append(event["retry_delay_s"])
first, longest = (int(os.environ[f"HAKU_RETRY_{name}_DELAY_SECONDS"]) for name in ("FIRST", "MAX"))
assert first < longest and waits == [first, longest, longest], waits
elapsed = [(after - before).total_seconds() for before, after in pairwise(times)]
# The wait starts just before Worker logs it.
assert len(elapsed) == 3 and all(e > w - 0.5 for e, w in zip(elapsed, waits)), (elapsed, waits)
' || return 1
}

NOTICES=(bad@retry.test:confirmed_failed gone@retry.test:unconfirmed)

# While Compute is down, Worker keeps to the retry schedule and holds the Mail Account update. The
# sender gets the notice when Compute returns.
check_compute_outage() {
  local submission_id pending= logged=
  cat > "$HAKU_SMTP_FIXTURES/starttls.json" <<'EOF_SCRIPT'
{
  "recipient_sequences": {
    "outage@retry.test": ["451 4.2.1 Later", "451 4.2.1 Later", "451 4.2.1 Later", "550 5.1.1 No"]
  }
}
EOF_SCRIPT
  submission_id=$(python3 deploy/docker/test-submission.py outage) || return 1
  for _ in {1..40}; do
    [[ "$(registry_query "SELECT count(*) FROM jobs WHERE submission_id = '$submission_id'")" == 1 ]] && break
    sleep 0.25
  done
  docker compose kill compute || return 1
  wait_for_outcomes "$submission_id" '["confirmed_failed"]' || return 1
  [[ "$(registry_query "SELECT pending_compute_updates <> '[]' FROM jobs
    WHERE submission_id = '$submission_id'")" == t ]] || return 1
  # An update sent just as Compute went down waits out HAKU_WORKER_UPDATE_TIMEOUT_SECONDS before it
  # is logged, so the failure can appear after the Job has ended.
  for _ in {1..200}; do
    docker compose logs --no-color worker | grep -F '"event":"job.compute_update_failed"' |
      grep -F "$submission_id" >/dev/null && logged=1 && break
    sleep 0.2
  done
  [[ -n "$logged" ]] || return 1
  check_backoff "$submission_id" || return 1
  docker compose start compute || return 1
  for _ in {1..300}; do
    pending=$(registry_query "SELECT pending_compute_updates <> '[]' FROM jobs
      WHERE submission_id = '$submission_id'")
    [[ "$pending" == f ]] && break
    sleep 0.2
  done
  [[ "$pending" == f ]] || return 1
  python3 deploy/docker/test-notices.py "${NOTICES[@]}" outage@retry.test:confirmed_failed ||
    return 1
  rm "$HAKU_SMTP_FIXTURES/starttls.json"
}

start_seeded_stack
sending_test external-recipient@example.net starttls
check_retries
echo "Compose setup retried only the remaining recipients after a temporary failure and a lost reply"
python3 deploy/docker/test-notices.py "${NOTICES[@]}"
echo "Compose setup left a notice after a permanent rejection and after an unconfirmed ending"
check_compute_outage
python3 deploy/docker/test-diagnostics.py
echo "Compose setup delivered through a Compute outage and added the notice afterwards"
check_logs_are_redacted
