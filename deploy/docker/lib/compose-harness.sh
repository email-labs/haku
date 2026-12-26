#!/usr/bin/env bash
# Sourced first by every scenario in ../scenarios. It moves to the repository root, gives the Compose
# setup fresh secrets and fixtures under its own project name, removes both when the scenario ends,
# and defines the helpers more than one scenario uses. It starts no service itself.
# Each [[ ]] check in a function returns explicitly: bash 3.2, as on macOS, ignores its failure under
# `set -e`.
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-haku-compose-test}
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
# Retries within seconds, through the same settings a deployment has. The maximum is above the first
# delay so that the wait grows.
export HAKU_RETRY_FIRST_DELAY_SECONDS=2
export HAKU_RETRY_MAX_DELAY_SECONDS=4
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

if [ "${HAKU_TEST_SKIP_BUILD:-0}" != "1" ]; then
  docker compose build migrate compute edge worker relay
fi

api_exec() {
  deploy/docker/lib/service-exec.sh api "$@"
}

registry_query() {
  deploy/docker/lib/service-exec.sh postgres psql --username=haku --dbname=haku \
    --no-psqlrc --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="$1"
}

sending_status() {
  api_exec haku sending status
}

sending_test() {
  api_exec haku sending test \
    --domain example.test --from "$HAKU_SEED_MAIL_ADDRESS" --to "$1" --connection "$2"
}

wait_for_seed() {
  local seed
  seed=$(docker compose ps --all --quiet seed)
  test "$(docker wait "$seed")" = 0
}

# Worker publishes the catalog of Sending Connections once it is up.
wait_for_catalog() {
  for _ in {1..150}; do
    if test "$(registry_query 'SELECT count(*) FROM sending_catalog')" = 1; then
      return 0
    fi
    sleep 0.2
  done
  echo "Worker did not publish sending_catalog in time" >&2
  return 1
}

# Starts every service and seeds the Mail Account, with no Sending Connection activated.
start_seeded_stack() {
  docker compose up --no-build --wait api edge worker relay
  docker compose up --no-build --no-deps --detach seed
  wait_for_seed
  wait_for_catalog
}

# Every scenario ends with this, once its services have logged all they are going to.
check_logs_are_redacted() {
  python3 deploy/docker/test-diagnostics.py logs
}
