#!/usr/bin/env bash
# Builds the named programs into target/ci with the `ci` Cargo profile, or all of them without
# arguments: build-bins.sh [haku-compute|haku-edge|haku-worker|haku-relay|healthcheck|dkim-verifier]...
set -euo pipefail

cd "$(dirname "$0")/../.."

if [ "$#" -eq 0 ]; then
  set -- haku-compute haku-edge haku-worker haku-relay healthcheck dkim-verifier
fi

services=()
healthcheck=false
dkim_verifier=false
for program in "$@"; do
  case "$program" in
    haku-*) services+=(--bin "$program") ;;
    healthcheck) healthcheck=true ;;
    dkim-verifier) dkim_verifier=true ;;
    *)
      echo "Unknown program: $program" >&2
      exit 2
      ;;
  esac
done

if [ "${#services[@]}" -gt 0 ]; then
  cargo build --locked --profile ci "${services[@]}"
fi
if [ "$healthcheck" = true ]; then
  mkdir -p target/ci
  rustc -O deploy/docker/healthcheck.rs -o target/ci/healthcheck
fi
if [ "$dkim_verifier" = true ]; then
  deploy/ci/build-dkim-verifier.sh ci target/ci/dkim-verifier
fi
