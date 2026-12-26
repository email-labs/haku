#!/usr/bin/env bash
# Starts an ephemeral PostgreSQL 18 container for CI tests (`start` or `wait` or default `start-and-wait`).
set -euo pipefail

mode=${1:-start-and-wait}
log_file=${RUNNER_TEMP:-/tmp}/postgres.log

start_pg() {
  docker run --detach --name pg-ci --publish 127.0.0.1:5432:5432 \
    --env POSTGRES_HOST_AUTH_METHOD=trust \
    postgres:18-alpine \
    postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off \
    >"$log_file" 2>&1
}

wait_pg() {
  for _ in $(seq 1 300); do
    if pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.2
  done
  echo "PostgreSQL did not become ready in time" >&2
  if [ -f "$log_file" ]; then
    cat "$log_file" >&2
  fi
  docker logs pg-ci >&2 || true
  return 1
}

case "$mode" in
  start)
    start_pg
    ;;
  wait)
    wait_pg
    ;;
  start-and-wait)
    start_pg
    wait_pg
    ;;
  *)
    echo "usage: start-postgres.sh [start|wait|start-and-wait]" >&2
    exit 2
    ;;
esac
