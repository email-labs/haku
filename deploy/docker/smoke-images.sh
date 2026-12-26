#!/usr/bin/env bash
# Checks the built production images without starting the Compose setup: each runs as a non-root
# user, holds what it needs at runtime, and starts far enough to report its first missing setting.
# Build them first with: docker buildx bake -f deploy/docker/docker-bake.hcl runtime
set -euo pipefail

prefix=${IMAGE_PREFIX:-haku-ci}

run() {
  timeout 60 docker run --rm --network none "$@" 2>&1
}

fail() {
  printf '%s: %s\n' "$1" "$2" >&2
  return 1
}

check_user() {
  local user
  user=$(docker image inspect --format '{{.Config.User}}' "$1") || return 1
  [ "$user" = "$2" ] || fail "$1" "runs as '$user', expected '$2'"
}

# Without settings a program exits 1 and names the first one it misses, which it can only do once
# its binary has linked or its modules have all loaded.
check_startup() {
  local image=$1 setting=$2 output status=0
  shift 2
  output=$(run "$image" "$@") || status=$?
  if [ "$status" -ne 1 ] || [[ "$output" != *"$setting"* ]]; then
    fail "$image $*" "exited $status without naming $setting: $output"
  fi
}

check_api() {
  local image=$prefix-api output
  check_user "$image" bun || return 1
  # `haku` answers --help, which is not a Server Command, with its usage and exit status 1.
  check_startup "$image" "Usage: haku <command>" haku --help || return 1
  check_startup "$image" HAKU_REGISTRY_URL bun src/migrate.ts || return 1
  check_startup "$image" HAKU_COMPUTE_URL bun src/server.ts || return 1
  # Bundling resolves the imports of every module, including those no entry point loads. Peer
  # dependencies bring in some development tools, so the loop names ones nothing else asks for.
  output=$(run "$image" sh -euxc '
    test "$(id -u)" -ne 0
    test -n "$(ls drizzle/*/migration.sql)"
    test -s ../console/dist/client/index.html
    bun build --target=bun --outdir=/tmp/modules src/*.ts > /dev/null
    for package in oxlint oxfmt lefthook @commitlint/cli; do
      if test -e "/app/node_modules/$package"; then
        echo "development dependency $package is installed"
        exit 1
      fi
    done
  ') || fail "$image" "has the wrong contents: $output"
}

check_service() {
  local image=$prefix-$1 setting=$2 output
  # The UID of the distroless `nonroot` user.
  check_user "$image" 65532 || return 1
  check_startup "$image" "$setting" || return 1
  if [ "$1" != worker ]; then
    output=$(run --entrypoint /usr/local/bin/healthcheck "$image") ||
      fail "$image" "cannot run its health check: $output"
  fi
}

pids=()
check_api & pids+=($!)
check_service edge HAKU_EDGE_SMTP_BIND & pids+=($!)
check_service compute HAKU_COMPUTE_BIND & pids+=($!)
check_service worker HAKU_REGISTRY_URL & pids+=($!)
check_service relay HAKU_RELAY_HOSTNAME & pids+=($!)
status=0
for pid in "${pids[@]}"; do
  wait "$pid" || status=1
done
[ "$status" -ne 0 ] || echo "The $prefix images run as non-root and start"
exit "$status"
