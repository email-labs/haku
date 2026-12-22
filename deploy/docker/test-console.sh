#!/usr/bin/env bash
# Starts the console on empty volumes with fresh secrets and drives it in a browser. The tests
# set Haku up themselves, so nothing here creates data and the seed does not run.
set -euo pipefail

cd "$(dirname "$0")/../.."
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-haku-console-test}
# The overlay answers Compute's DNS lookups, so no Record Check leaves this machine.
export COMPOSE_FILE=compose.yaml:deploy/docker/test.compose.yaml
export HAKU_CONSOLE_PORT=${HAKU_CONSOLE_PORT:-8090}
export HAKU_EDGE_HOSTNAME=mx.example.test
for secret in HAKU_POSTGRES_PASSWORD HAKU_COMPUTE_REGISTRY_PASSWORD HAKU_WORKER_REGISTRY_PASSWORD \
  HAKU_CONTROL_PLANE_SECRET HAKU_AUTH_SECRET HAKU_WORKER_SECRET HAKU_EDGE_SECRET; do
  export "$secret=$(openssl rand -hex 32)"
done
fixtures=$(mktemp -d)
printf '{}' > "$fixtures/records.json"
export HAKU_DNS_FIXTURE_DIRECTORY=$fixtures HAKU_SMTP_FIXTURES=$fixtures HAKU_TLS_DIRECTORY=$fixtures
source deploy/docker/smtp-fixtures.sh
# The receiver is held to what a real server is: a trusted certificate, STARTTLS and a password.
HAKU_SMTP_URL="smtp://fixture%40example.net:$(cat "$fixtures/password")@smtp-receiver:2587"
export HAKU_SMTP_URL HAKU_SMTP_FROM='Haku <haku@example.test>'
# Compose wants a value for the services this does not start.
export HAKU_EDGE_JMAP_ORIGIN=https://unused.example.test HAKU_SEED_INSTANCE_ID=unused \
  HAKU_SEED_MAIL_ADDRESS=unused HAKU_SEED_MAIL_PASSWORD=unused

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker compose logs --no-color >&2 || true
  fi
  docker compose down --volumes || true
  rm -rf "$fixtures"
}
trap cleanup EXIT

if [ -n "$(docker volume ls --quiet --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")" ]; then
  echo "The project $COMPOSE_PROJECT_NAME already has volumes: choose another COMPOSE_PROJECT_NAME" >&2
  trap - EXIT
  exit 1
fi
docker compose build migrate compute
docker compose up --wait api compute smtp-receiver
bun run --cwd apps/console test:e2e
