#!/usr/bin/env bash
# Runs the scenarios in deploy/docker/scenarios, each against its own fresh Compose setup:
#   test.sh [all]       every scenario, in order, stopping at the first that fails
#   test.sh <scenario>  one scenario
#   test.sh --list      print the name of every scenario
# Adding a file to that directory adds a scenario, and compose.yml must then name it in its matrix.
set -euo pipefail

cd "$(dirname "$0")/../.."
usage="usage: deploy/docker/test.sh [--list | all | <scenario>]"

list_scenarios() {
  local script
  for script in deploy/docker/scenarios/*.sh; do
    basename "$script" .sh
  done
}

if [ "$#" -gt 1 ]; then
  echo "$usage" >&2
  exit 1
fi

case "${1:-all}" in
  --list)
    list_scenarios
    ;;
  all)
    # The next scenario needs the ports and the project name of the one before it.
    unset HAKU_CI_SKIP_TEARDOWN
    for scenario in $(list_scenarios); do
      echo "Compose scenario $scenario"
      "deploy/docker/scenarios/$scenario.sh"
      # The first scenario built the images for the rest.
      export HAKU_TEST_SKIP_BUILD=1
    done
    ;;
  *)
    if ! list_scenarios | grep -Fx -- "$1" >/dev/null; then
      printf 'Unknown Compose scenario: %s\n%s\nScenarios:\n' "$1" "$usage" >&2
      list_scenarios >&2
      exit 1
    fi
    "deploy/docker/scenarios/$1.sh"
    ;;
esac
