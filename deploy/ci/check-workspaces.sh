#!/usr/bin/env bash
# Runs the standard checks of every Bun workspace listed in the root package.json:
# format:check, lint, typecheck and test, plus build and any other `*:check` script
# the package has. A new workspace is checked without editing this file or a workflow.
#
# Each check prints its output in one piece when it ends, and HAKU_CI_CHECK_JOBS
# (default: one per CPU) bounds how many run at once. `--list` only prints the workspaces' directories.
set -euo pipefail

cd "$(dirname "$0")/../.."

list_workspaces() {
  local patterns pattern dir
  patterns=$(jq -er '.workspaces[]' package.json) || return 1
  while IFS= read -r pattern; do
    # Unquoted, because a workspace entry can be a glob.
    for dir in $pattern; do
      if [ -f "$dir/package.json" ]; then
        echo "$dir"
      fi
    done
  done <<<"$patterns"
}

if [ "${1:-}" = "--list" ]; then
  list_workspaces
  exit
fi

JOBS=${HAKU_CI_CHECK_JOBS:-$(nproc)}
REQUIRED=(format:check lint typecheck test)

# A workspace without a required script fails, unless it is listed here with the reason.
declare -A MAY_LACK=(
  ["@haku/api test"]="the api-tests job shards them against PostgreSQL"
  ["@haku/contract test"]="it only declares schemas, which openapi:check and the API's tests cover"
)

# Checks that would only repeat work done elsewhere.
declare -A SKIP=(
  ["@haku/console test"]="the console-tests job runs them"
)
if [ "${HAKU_CI_SKIP_CONSOLE_BUILD:-0}" = "1" ]; then
  SKIP["@haku/console build"]="the bundle for these sources is cached"
fi

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT

# Tests and builds take longest, so they start first.
slow=()
fast=()
failed=()

# Queues the checks of the workspace in directory $1.
queue_workspace() {
  local dir=$1 name scripts script check
  name=$(jq -er '.name' "$dir/package.json")
  scripts=$(jq -r '.scripts // {} | keys[]' "$dir/package.json")
  for script in "${REQUIRED[@]}"; do
    check="$name $script"
    if ! grep -qxF "$script" <<<"$scripts" && [ -z "${MAY_LACK[$check]:-}" ]; then
      echo "$dir/package.json has no \"$script\" script" >&2
      failed+=("$check (missing)")
    fi
  done
  while IFS= read -r script; do
    check="$name $script"
    if [ -n "${SKIP[$check]:-}" ]; then
      echo "Skipping $check: ${SKIP[$check]}"
      continue
    fi
    case "$script" in
      test | build) slow+=("$dir $check") ;;
      lint | typecheck | *:check) fast+=("$dir $check") ;;
    esac
  done <<<"$scripts"
}

# Runs script $2 of the workspace in directory $1.
run_check() {
  local dir=$1 script=$2 args=()
  # Vitest would otherwise start a worker per CPU in each of the checks running at once.
  if [ "$script" = test ] && jq -e '.scripts.test | startswith("vitest")' "$dir/package.json" >/dev/null; then
    args=(--pool=threads --maxWorkers=2 --testTimeout=15000)
  fi
  # Give loopback prerender fetches headroom past Node's 250ms Happy Eyeballs timeout under load.
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--network-family-autoselection-attempt-timeout=2000"
  cd "$dir"
  bun run "$script" "${args[@]}"
}

declare -A running=()

# Waits for one check to end and prints its output.
finish_one() {
  local pid code=0 check
  wait -n -p pid || code=$?
  check=${running[$pid]}
  unset "running[$pid]"
  if [ "$code" -eq 0 ]; then
    echo "::group::$check passed"
    cat "$logs/${check//[^a-zA-Z0-9]/_}"
    echo "::endgroup::"
  else
    echo "$check FAILED (exit $code)"
    cat "$logs/${check//[^a-zA-Z0-9]/_}"
    failed+=("$check")
  fi
}

workspaces=$(list_workspaces)
while IFS= read -r dir; do
  queue_workspace "$dir"
done <<<"$workspaces"

for entry in "${slow[@]}" "${fast[@]}"; do
  read -r dir name script <<<"$entry"
  if [ "${#running[@]}" -ge "$JOBS" ]; then
    finish_one
  fi
  check="$name $script"
  run_check "$dir" "$script" >"$logs/${check//[^a-zA-Z0-9]/_}" 2>&1 &
  running[$!]=$check
done
while [ "${#running[@]}" -gt 0 ]; do
  finish_one
done

if [ "${#failed[@]}" -gt 0 ]; then
  printf 'Failed: %s\n' "${failed[@]}" >&2
  exit 1
fi
