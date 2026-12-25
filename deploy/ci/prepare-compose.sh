#!/usr/bin/env bash
# Overlaps Docker image pulls, host-native Rust builds (skipped when ci-bin-pack hit),
# and Bun/Console builds so every Compose CI job boots from t=0 with zero build barrier.
set -euo pipefail

cd "$(dirname "$0")/../.."

MODE=${1:?usage: prepare-compose.sh <console|jmap|compose|compose-dkim|compose-sending>}

if [ "${HAKU_CI_SKIP_RUST_BUILD:-0}" != "1" ]; then
  python3 deploy/ci/sync-cargo-mtimes.py
fi

pull_images() {
  if [ -n "${HAKU_CI_BASE_IMAGES_TAR:-}" ] && [ -f "$HAKU_CI_BASE_IMAGES_TAR" ]; then
    docker load --quiet -i "$HAKU_CI_BASE_IMAGES_TAR" >/dev/null
    return 0
  fi
  local images=(
    postgres:18-alpine
    oven/bun:1.4.5-slim
  )
  if [ "$MODE" != "jmap" ]; then
    images+=(python:3.14-alpine)
  fi
  local pids=()
  for image in "${images[@]}"; do
    docker pull --quiet "$image" &
    pids+=($!)
  done
  # Pull distroless and immediately build the tiny nonroot ownership base image in parallel
  # with the larger postgres/bun pulls.
  (
    docker pull --quiet gcr.io/distroless/cc-debian13:nonroot
    # Match services.Dockerfile's nonroot ownership on /var/lib/haku/instances so a
    # new named compute-data volume initializes with nonroot:nonroot permissions.
    ctx=$(mktemp -d)
    mkdir -p "$ctx/instances"
    cat > "$ctx/Dockerfile" <<'DOCKERFILE'
FROM gcr.io/distroless/cc-debian13:nonroot
COPY --chown=nonroot:nonroot instances /var/lib/haku/instances
DOCKERFILE
    docker build --quiet -t haku-ci-compute-base "$ctx" >/dev/null
    rm -rf "$ctx"
  ) &
  pids+=($!)
  local status=0
  for pid in "${pids[@]}"; do
    wait "$pid" || status=1
  done
  return "$status"
}

build_rust() {
  if [ "${HAKU_CI_SKIP_RUST_BUILD:-0}" = "1" ]; then
    return 0
  fi

  local bins=()
  case "$MODE" in
    console|jmap)
      bins=(--bin haku-compute --bin haku-edge)
      ;;
    compose|compose-dkim|compose-sending)
      bins=(--bin haku-compute --bin haku-edge --bin haku-worker --bin haku-relay)
      ;;
    *)
      echo "Unknown MODE: $MODE" >&2
      return 1
      ;;
  esac

  cargo build --locked --profile ci "${bins[@]}"

  if [ ! -x target/ci/healthcheck ] || [ deploy/docker/healthcheck.rs -nt target/ci/healthcheck ]; then
    rustc -O deploy/docker/healthcheck.rs -o target/ci/healthcheck
  fi

  if [ "$MODE" = "compose-dkim" ]; then
    cargo test --locked --profile ci -p haku-auth --test dkim_smtp --no-run
    local dkim_bin
    dkim_bin=$(find target/ci -type f -executable -name 'dkim_smtp-*' ! -name '*.d' | head -n 1)
    test -n "$dkim_bin"
    cp "$dkim_bin" target/ci/dkim-verifier
  fi
}

build_js() {
  bun install --frozen-lockfile
  bun build --target=bun apps/api/src/haku.ts --outfile=apps/api/dist/haku.js >/dev/null
  case "$MODE" in
    console|compose-sending)
      if [ "${HAKU_CI_SKIP_CONSOLE_BUILD:-0}" != "1" ]; then
        bun run --filter @haku/console build
      fi
      ;;
  esac
}

pids=()
pull_images &
pids+=($!)
build_rust &
pids+=($!)
build_js &
pids+=($!)

status=0
for pid in "${pids[@]}"; do
  wait "$pid" || status=1
done
exit "$status"
