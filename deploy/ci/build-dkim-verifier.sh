#!/bin/sh
# Builds the DKIM SMTP verifier with a Cargo profile and copies it to a path.
# services.Dockerfile runs this in an image without jq or Python, so it reads Cargo's one-line
# JSON messages with POSIX tools.
set -eu

PROFILE=${1:?usage: build-dkim-verifier.sh <cargo-profile> <output-path>}
OUTPUT=${2:?usage: build-dkim-verifier.sh <cargo-profile> <output-path>}

messages=$(cargo test --locked --profile "$PROFILE" -p haku-auth --test dkim_smtp --no-run \
  --message-format=json-render-diagnostics)
executables=$(printf '%s\n' "$messages" \
  | grep '"reason":"compiler-artifact"' \
  | grep '"kind":\["test"\]' \
  | grep '"name":"dkim_smtp"' \
  | sed -n 's/.*"executable":"\([^"]*\)".*/\1/p')

count=$(printf '%s' "$executables" | grep -c '' || true)
if [ "$count" -ne 1 ]; then
  echo "Expected one dkim_smtp test executable from Cargo, found $count:" >&2
  printf '%s\n' "$executables" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUTPUT")"
cp "$executables" "$OUTPUT"
