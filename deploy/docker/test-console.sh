#!/usr/bin/env bash
# Starts the console on empty volumes with fresh secrets and drives it in a browser. The tests
# set Haku up themselves, so nothing here creates data. Arguments go to Playwright, such as
# `--project=console --shard=1/3`. HAKU_E2E_FAST_SETUP=1 sets Haku up through the API instead.
set -euo pipefail

cd "$(dirname "$0")/../.."
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-haku-console-test}
# The first overlay answers Compute's DNS lookups, so no Record Check leaves this machine. The
# second keeps Edge inside the Compose network.
export COMPOSE_FILE=compose.yaml:deploy/docker/test.compose.yaml:deploy/docker/test-console.compose.yaml
if [ "${HAKU_CI_COMPOSE:-0}" = "1" ]; then
  export COMPOSE_FILE="${COMPOSE_FILE}:deploy/docker/ci.compose.yaml:deploy/docker/ci-test.compose.yaml"
fi
export HAKU_CONSOLE_PORT=${HAKU_CONSOLE_PORT:-8090}
export HAKU_COMPUTE_TIMEOUT_SECONDS=${HAKU_COMPUTE_TIMEOUT_SECONDS:-5}
export HAKU_EDGE_HOSTNAME=mx.example.test
for secret in HAKU_POSTGRES_PASSWORD HAKU_COMPUTE_REGISTRY_PASSWORD HAKU_WORKER_REGISTRY_PASSWORD \
  HAKU_CONTROL_PLANE_SECRET HAKU_AUTH_SECRET HAKU_WORKER_SECRET HAKU_EDGE_SECRET; do
  export "$secret=$(openssl rand -hex 32)"
done
fixtures=$(mktemp -d)
printf '{}' > "$fixtures/records.json"
export HAKU_DNS_FIXTURE_DIRECTORY=$fixtures HAKU_SMTP_FIXTURES=$fixtures HAKU_TLS_DIRECTORY=$fixtures/edge
source deploy/docker/smtp-fixtures.sh
mkdir "$HAKU_TLS_DIRECTORY"
source deploy/docker/edge-certificate.sh
# The tests write each password they are given here, and nothing below prints one of them. Unlike the
# fixtures, no container has this directory.
passwords=$(mktemp -d)
export HAKU_SEEN_PASSWORDS=$passwords/seen
touch "$HAKU_SEEN_PASSWORDS"
redact() {
  python3 deploy/docker/redact-passwords.py "$HAKU_SEEN_PASSWORDS"
}
# The receiver is held to what a real server is: a trusted certificate, STARTTLS and a password.
HAKU_SMTP_URL="smtp://fixture%40example.net:$(cat "$fixtures/password")@smtp-receiver:2587"
export HAKU_SMTP_URL HAKU_SMTP_FROM='Haku <haku@example.test>'
# Edge requires an origin for JMAP, which these tests do not use.
export HAKU_EDGE_JMAP_ORIGIN=https://unused.example.test

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker compose logs --no-color 2>&1 | redact >&2 || true
  fi
  if [ "${HAKU_CI_SKIP_TEARDOWN:-0}" != "1" ] || [ "$status" -ne 0 ]; then
    docker compose down --timeout 1 --volumes || true
  fi
  rm -rf "$fixtures" "$passwords"
}
trap cleanup EXIT

if [ -n "$(docker volume ls --quiet --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")" ]; then
  echo "The project $COMPOSE_PROJECT_NAME already has volumes: choose another COMPOSE_PROJECT_NAME" >&2
  trap - EXIT
  exit 1
fi
if [ "${HAKU_TEST_SKIP_BUILD:-0}" != "1" ]; then
  docker compose build migrate compute edge
fi
docker compose up --no-build --wait api compute edge smtp-receiver
bun run --cwd apps/console test:e2e "$@" 2>&1 | redact
