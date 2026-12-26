#!/usr/bin/env bash
# Prints the CI cache key of a build output, from everything that can change that output:
# cache-key.sh <ci-bins|console-dist|playwright>
set -euo pipefail

cd "$(dirname "$0")/../.."

# Hashes the name, mode and content of each tracked file that the pathspecs match, as staged. The
# workflow function hashFiles leaves out names, so it misses a rename, and it also reads untracked
# files such as node_modules. A pathspec that matches nothing is an error, so a moved input is noticed.
hash_inputs() {
  local files
  files=$(git ls-files --stage --error-unmatch -- "$@") || return 1
  sha256sum <<<"$files" | cut -d ' ' -f 1
}

os=${RUNNER_OS:-$(uname -s)}

case "${1:-}" in
  ci-bins)
    inputs=(
      Cargo.toml Cargo.lock rust-toolchain.toml crates infra
      deploy/docker/healthcheck.rs
      deploy/ci/build-bins.sh deploy/ci/build-dkim-verifier.sh deploy/ci/prepare-compose.sh
      # Holds the compiler and linker flags.
      .github/actions/setup-rust/action.yml
    )
    if [ -e .cargo/config.toml ]; then
      inputs+=(.cargo/config.toml)
    fi
    hash=$(hash_inputs "${inputs[@]}")
    # GitHub's runner images set ImageOS, such as `ubuntu24`. The binaries link to its glibc.
    echo "ci-bin-pack-v2-ci-$os-${RUNNER_ARCH:-$(uname -m)}-${ImageOS:-unknown}-$hash"
    ;;
  console-dist)
    bun=$(jq -er '.packageManager' package.json)
    hash=$(hash_inputs bun.lock package.json apps/console packages \
      ':(exclude)apps/console/e2e' ':(exclude)apps/console/test' ':(exclude,glob)packages/**/test/**')
    echo "console-dist-v4-$bun-$hash"
    ;;
  playwright)
    # Each Playwright version has its own browser revisions.
    version=$(sed -nE 's/^ *"playwright-core": \["playwright-core@([^"]+)".*/\1/p' bun.lock)
    if [ -z "$version" ]; then
      echo "bun.lock does not resolve playwright-core" >&2
      exit 1
    fi
    echo "playwright-shell-v2-$os-$version"
    ;;
  *)
    echo "usage: cache-key.sh <ci-bins|console-dist|playwright>" >&2
    exit 2
    ;;
esac
