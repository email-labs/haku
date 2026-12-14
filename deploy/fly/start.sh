#!/bin/bash
set -euo pipefail

run_as() {
    local service=$1
    shift
    local groups=--groups=haku-messages
    if [[ $service == edge ]]; then
        groups=--clear-groups
    fi
    exec setpriv --reuid="haku-$service" --regid="haku-$service" \
        "$groups" --no-new-privs "$@"
}

case "${1:-}" in
    migrate)
        export HAKU_REGISTRY_URL="${HAKU_FLY_REGISTRY_ADMIN_URL:?set the direct registry admin URL}"
        bun src/migrate.ts
        # The role passwords travel through the environment and psql variables.
        : "${HAKU_COMPUTE_REGISTRY_PASSWORD:?set the Compute registry password}"
        : "${HAKU_WORKER_REGISTRY_PASSWORD:?set the Worker registry password}"
        export PGDATABASE="$HAKU_REGISTRY_URL"
        exec psql --no-psqlrc --set=ON_ERROR_STOP=1 --single-transaction \
            --command='\getenv compute_password HAKU_COMPUTE_REGISTRY_PASSWORD' \
            --command='\getenv worker_password HAKU_WORKER_REGISTRY_PASSWORD' \
            --file=/app/registry-roles.sql
        ;;
    serve) ;;
    *) exec "$@" ;;
esac

: "${HAKU_FLY_REGISTRY_ADMIN_URL:?set the direct registry admin URL}"
: "${HAKU_FLY_REGISTRY_HOST:?set the direct registry hostname}"
: "${HAKU_COMPUTE_REGISTRY_PASSWORD:?set the Compute registry password}"
: "${HAKU_WORKER_REGISTRY_PASSWORD:?set the Worker registry password}"
: "${HAKU_TLS_CHAIN_BASE64:?set the certificate chain}"
: "${HAKU_TLS_KEY_BASE64:?set the certificate key}"

# An unmounted Machine must never create a second copy of the Instance data.
mountpoint -q /data || { echo "Haku requires the Fly Volume mounted at /data" >&2; exit 1; }
install -d -o haku-compute -g haku-compute -m 0711 "$HAKU_INSTANCE_DIRECTORY"
install -d -o haku-compute -g haku-messages -m 2750 "$HAKU_MESSAGE_DIRECTORY"

umask 077
install -d -o haku-edge -g haku-edge -m 0700 /run/haku-edge
printf '%s' "$HAKU_TLS_CHAIN_BASE64" | base64 --decode > "$HAKU_TLS_CERTIFICATE"
printf '%s' "$HAKU_TLS_KEY_BASE64" | base64 --decode > "$HAKU_TLS_KEY"
chown haku-edge:haku-edge "$HAKU_TLS_CERTIFICATE" "$HAKU_TLS_KEY"

install -d -o haku-worker -g haku-worker -m 0700 /run/haku-worker
if [[ -n ${HAKU_SENDING_CONFIG_BASE64:-} ]]; then
    printf '%s' "$HAKU_SENDING_CONFIG_BASE64" | base64 --decode > "$HAKU_SENDING_CONFIG"
    printf '%s' "${HAKU_SMTP_PASSWORD_BASE64:?set the external SMTP password}" \
        | base64 --decode > /run/haku-worker/smtp-password
else
    printf '{"connections":{},"assignments":{}}\n' > "$HAKU_SENDING_CONFIG"
fi
chown haku-worker:haku-worker /run/haku-worker/*

registry_url() {
    printf 'postgresql://%s:%s@%s:5432/fly-db?sslmode=require' "$1" "$2" "$HAKU_FLY_REGISTRY_HOST"
}

compute_registry=$(registry_url compute_reader "$HAKU_COMPUTE_REGISTRY_PASSWORD")
worker_registry=$(registry_url worker "$HAKU_WORKER_REGISTRY_PASSWORD")
unset HAKU_COMPUTE_REGISTRY_PASSWORD HAKU_WORKER_REGISTRY_PASSWORD
unset HAKU_TLS_CHAIN_BASE64 HAKU_TLS_KEY_BASE64 HAKU_SENDING_CONFIG_BASE64 HAKU_SMTP_PASSWORD_BASE64
unset HAKU_RELAY_ADDRESS HAKU_RELAY_SECRET

children=()
stop_children() {
    if (( ${#children[@]} )); then
        kill -TERM "${children[@]}" 2>/dev/null || true
        wait "${children[@]}" || true
    fi
}
trap stop_children EXIT
trap 'exit 0' TERM INT

(
    unset HAKU_FLY_REGISTRY_ADMIN_URL HAKU_SEED_MAIL_PASSWORD
    umask 027
    export HAKU_REGISTRY_URL="$compute_registry"
    run_as compute haku-compute
) &
compute_pid=$!
children+=("$compute_pid")

for ((attempt = 0; attempt < 60; attempt++)); do
    if healthcheck "$HAKU_COMPUTE_BIND"; then
        break
    fi
    kill -0 "$compute_pid"
    sleep 1
done
healthcheck "$HAKU_COMPUTE_BIND"
HAKU_REGISTRY_URL="$HAKU_FLY_REGISTRY_ADMIN_URL" bun src/seed.ts &
children+=("$!")
wait "${children[-1]}"
children=("$compute_pid")
unset HAKU_FLY_REGISTRY_ADMIN_URL HAKU_SEED_MAIL_PASSWORD

(
    unset HAKU_CONTROL_PLANE_SECRET HAKU_EDGE_SECRET HAKU_DKIM_KEY_ENCRYPTION_KEY
    export HAKU_REGISTRY_URL="$worker_registry"
    run_as worker haku-worker
) &
children+=("$!")
(
    unset HAKU_CONTROL_PLANE_SECRET HAKU_WORKER_SECRET HAKU_DKIM_KEY_ENCRYPTION_KEY
    run_as edge haku-edge
) &
children+=("$!")

# A stopped service should bring down the Machine so Fly can restart the stack.
wait -n "${children[@]}" || exit "$?"
echo "A Haku service exited unexpectedly" >&2
exit 1
