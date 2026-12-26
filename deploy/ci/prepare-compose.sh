#!/usr/bin/env bash
# Prepares what the CI overlays of the Compose tests mount and run, all at once: Docker images and
# the Bun workspace with the Console (which HAKU_CI_SKIP_CONSOLE_BUILD=1 leaves out). The Rust
# binaries must already be in target/ci, from build-bins.sh or the CI binary pack.
set -euo pipefail

cd "$(dirname "$0")/../.."

MODE=${1:?usage: prepare-compose.sh <console|jmap|compose|compose-dkim|compose-sending>}

overlays=(deploy/docker/ci.compose.yaml deploy/docker/ci-seed.compose.yaml)
case "$MODE" in
  console)
    bins=(haku-compute haku-edge healthcheck)
    console=true
    overlays+=(deploy/docker/ci-test.compose.yaml)
    ;;
  jmap)
    bins=(haku-compute haku-edge healthcheck)
    console=false
    ;;
  compose | compose-dkim | compose-sending)
    bins=(haku-compute haku-edge haku-worker haku-relay healthcheck)
    console=false
    overlays+=(deploy/docker/ci-test.compose.yaml)
    if [ "$MODE" = compose-dkim ]; then
      bins+=(dkim-verifier)
    fi
    if [ "$MODE" = compose-sending ]; then
      console=true
    fi
    ;;
  *)
    echo "Unknown MODE: $MODE" >&2
    exit 2
    ;;
esac

# Docker would mount a missing binary as an empty directory.
for bin in "${bins[@]}"; do
  if [ ! -x "target/ci/$bin" ]; then
    echo "target/ci/$bin is missing or not executable. Build it with deploy/ci/build-bins.sh $bin" >&2
    exit 1
  fi
done

# Runs Bun containers on the version the workspace uses.
prepare_bun_image() {
  local bun image
  bun=$(jq -er '.packageManager' package.json)
  image=oven/bun:${bun#bun@}-slim
  docker pull --quiet "$image"
  docker tag "$image" haku-ci-bun
}

# Matches services.Dockerfile's nonroot ownership on /var/lib/haku/instances, so a new named
# compute-data volume starts with it.
build_compute_base() {
  local context
  docker pull --quiet gcr.io/distroless/cc-debian13:nonroot
  context=$(mktemp -d)
  mkdir "$context/instances"
  cat > "$context/Dockerfile" <<'DOCKERFILE'
FROM gcr.io/distroless/cc-debian13:nonroot
COPY --chown=nonroot:nonroot instances /var/lib/haku/instances
DOCKERFILE
  docker build --quiet -t haku-ci-compute-base "$context" >/dev/null
  rm -rf "$context"
}

# The overlays name every other image. The two built above are not in a registry.
overlay_images() {
  sed -nE 's/^ +image: +([^ ]+) *$/\1/p' "${overlays[@]}" | sort -u | grep -v '^haku-ci-'
}

prepare_images() {
  local images image pids=() status=0
  images=$(overlay_images) || return 1
  while IFS= read -r image; do
    docker pull --quiet "$image" &
    pids+=($!)
  done <<<"$images"
  prepare_bun_image &
  pids+=($!)
  build_compute_base &
  pids+=($!)
  for pid in "${pids[@]}"; do
    wait "$pid" || status=1
  done
  return "$status"
}

build_js() {
  bun install --frozen-lockfile
  bun build --target=bun apps/api/src/haku.ts --outfile=apps/api/dist/haku.js >/dev/null
  if [ "$console" = true ] && [ "${HAKU_CI_SKIP_CONSOLE_BUILD:-0}" != "1" ]; then
    bun run --filter @haku/console build
  fi
}

pids=()
prepare_images &
pids+=($!)
build_js &
pids+=($!)

status=0
for pid in "${pids[@]}"; do
  wait "$pid" || status=1
done
exit "$status"
