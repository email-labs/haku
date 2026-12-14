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

install -d -o root -g haku-worker -m 0750 /run/haku-worker
if [[ -n ${HAKU_SENDING_CONFIG_BASE64:-} ]]; then
    printf '%s' "$HAKU_SENDING_CONFIG_BASE64" | base64 --decode > "$HAKU_SENDING_CONFIG"
    : "${HAKU_SMTP_PASSWORDS_BASE64:?set the external SMTP password map}"
    bun run - <<'JS'
import { readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"

try {
    const configPath = process.env.HAKU_SENDING_CONFIG
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    const passwords = JSON.parse(Buffer.from(process.env.HAKU_SMTP_PASSWORDS_BASE64, "base64").toString("utf8"))
    const files = new Set()
    for (const connection of Object.values(config.connections)) {
        const name = connection.password_file
        if (connection.kind !== "external_smtp" || typeof name !== "string"
            || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) || name === basename(configPath)
            || !Object.hasOwn(passwords, name) || typeof passwords[name] !== "string"
            || passwords[name].length === 0) {
            throw new Error("invalid external SMTP configuration")
        }
        files.add(name)
    }
    for (const name of files) {
        writeFileSync(join(dirname(configPath), name), passwords[name], { mode: 0o600 })
    }
} catch {
    console.error("Set HAKU_SENDING_CONFIG_BASE64 and HAKU_SMTP_PASSWORDS_BASE64 with a matching password for each external SMTP password_file")
    process.exitCode = 1
}
JS
else
    printf '{"connections":{},"assignments":{}}\n' > "$HAKU_SENDING_CONFIG"
fi
chgrp haku-worker /run/haku-worker/*
chmod 0640 /run/haku-worker/*

registry_url() {
    HAKU_FLY_REGISTRY_ROLE="$1" bun run - <<'JS'
try {
    const url = new URL(process.env.HAKU_FLY_REGISTRY_ADMIN_URL)
    if (!["postgresql:", "postgres:"].includes(url.protocol)
        || !url.hostname || url.pathname.length < 2
        || ["user", "password"].some((key) => url.searchParams.has(key))) {
        throw new Error("invalid direct PostgreSQL URL")
    }
    const role = process.env.HAKU_FLY_REGISTRY_ROLE
    url.username = role
    url.password = encodeURIComponent(role === "compute_reader"
        ? process.env.HAKU_COMPUTE_REGISTRY_PASSWORD
        : process.env.HAKU_WORKER_REGISTRY_PASSWORD)
    process.stdout.write(url.href)
} catch {
    console.error("Set HAKU_FLY_REGISTRY_ADMIN_URL to a direct PostgreSQL URL with a hostname and database, and credentials in the authority")
    process.exitCode = 1
}
JS
}

compute_registry=$(registry_url compute_reader)
worker_registry=$(registry_url worker)
unset HAKU_COMPUTE_REGISTRY_PASSWORD HAKU_WORKER_REGISTRY_PASSWORD
unset HAKU_TLS_CHAIN_BASE64 HAKU_TLS_KEY_BASE64 HAKU_SENDING_CONFIG_BASE64 HAKU_SMTP_PASSWORDS_BASE64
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
