#!/usr/bin/env bash
# Runs a command in the container of a Compose service: service-exec.sh <service> <command>...
# The container is looked up on every call, since a restart in the middle of a scenario can replace
# it, and by label, since `docker compose exec` is too slow for the loops that poll through this.
# A restarted container counts as running before it accepts commands, so this waits until its
# healthcheck, if it has one, passes.
set -euo pipefail

service=$1
shift
for ((attempt = 0; attempt < 300; attempt++)); do
  container=$(docker ps --quiet --filter status=running \
    --filter health=healthy --filter health=none \
    --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
    --filter "label=com.docker.compose.service=$service" \
    --filter label=com.docker.compose.oneoff=False)
  if [ -n "$container" ]; then
    exec docker exec -i "$container" "$@"
  fi
  sleep 0.2
done
echo "The Compose service $service has no running, healthy container" >&2
exit 1
