#!/bin/sh
if [ -f /app/apps/api/dist/haku.js ]; then
  exec bun /app/apps/api/dist/haku.js "$@"
fi
exec bun /app/apps/api/src/haku.ts "$@"
