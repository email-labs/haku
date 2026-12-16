# Workers registry and Job wake experiment

This is a scratch prototype for [#105](https://github.com/hotkeyemail/haku/issues/105). It prototypes the Compute → Worker wake path and scheduled recovery for the PostgreSQL Job queue ([ADR 0009](../../../docs/adr/0009-postgresql-job-queue-with-instance-outbox.md)) on Cloudflare Workers.

## Wake-path design

1. **Durable publish first (`compute.mjs`)**: Compute inserts the due Job into PostgreSQL (`smoke_jobs`) before sending any wake signal. If the wake is dropped or fails, the Job remains durable in PostgreSQL.
2. **Authenticated HTTP wake (`auth.mjs`, `worker.mjs`)**: Compute sends `POST /wake` signed with HMAC-SHA256 using a shared `WAKE_SECRET`:
   - `X-Haku-Wake-Timestamp`: Unix epoch seconds
   - `X-Haku-Wake-Signature`: `v1=<64-char hex HMAC-SHA256>` over `${timestamp}.POST./wake.${body}`
   - The Worker verifies the timestamp within a ±300s replay window and compares digests in constant time (`node:crypto` `timingSafeEqual`). Missing, malformed, stale, future, wrong-secret, or body-tampered requests fail with `401`. If `WAKE_SECRET` is unset, the Worker fails closed with `500`. Secrets and raw signatures are never returned or logged.
3. **Claim and fenced completion (`worker.mjs`)**: On a verified wake, the Worker claims one due, uncompleted Job with `FOR UPDATE SKIP LOCKED` (`due_at <= clock_timestamp()` and `claim_expires_at IS NULL OR claim_expires_at <= clock_timestamp()`), increments `claim_count`, sets a 30-second lease, and completes the Job only while the lease and `claim_count` still match.
4. **Scheduled recovery (`worker.mjs`, `wrangler.toml`)**: A cron trigger (`* * * * *`) invokes `scheduled`, which drains up to 32 due or expired-lease Jobs per tick using the same claim-and-complete SQL. This recovers both dropped/unreachable wakes and Jobs whose prior Worker lease expired, while leaving future Jobs queued.

## Running locally

Use a fresh disposable PostgreSQL database with a password-backed TCP connection. From the repository root, set `HAKU_SMOKE_PG_URL` and `HAKU_SMOKE_WAKE_SECRET`, and stage the prototype outside the workspace:

```sh
registry_smoke_dir=$(mktemp -d)
cp deploy/cloudflare/registry-smoke/{auth.mjs,worker.mjs,compute.mjs,check.mjs,wrangler.toml} "$registry_smoke_dir/"
npm install --prefix "$registry_smoke_dir" --no-audit --no-fund pg@8.23.1
export HAKU_SMOKE_WAKE_SECRET="$(openssl rand -hex 32)"
printf 'Prototype directory %s\n' "$registry_smoke_dir"

CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_REGISTRY="$HAKU_SMOKE_PG_URL" \
  WRANGLER_SEND_METRICS=false npx --yes --package=wrangler@4.173.1 wrangler dev \
  --config "$registry_smoke_dir/wrangler.toml" --local --test-scheduled \
  --var "WAKE_SECRET:$HAKU_SMOKE_WAKE_SECRET"
```

With the same environment variables and prototype directory in another terminal, run:

```sh
export HAKU_SMOKE_PG_URL
export HAKU_SMOKE_WAKE_SECRET
node "$registry_smoke_dir/check.mjs"
```

The check creates a scratch `smoke_jobs` table, so use a fresh database for each run. Pass the Worker URL as the first argument to `check.mjs` if Wrangler binds to a different port.

## Measured results (local Wrangler + Hyperdrive + PostgreSQL)

Measured on Linux x86_64 with `wrangler@4.173.1` (`--local --test-scheduled`), `pg@8.23.1`, and a local scratch PostgreSQL 19.0 TCP server (`embedded-postgres`):

- **Auth rejection checks (8/8 passed)**:
  - `401 missing_auth_headers`: missing both headers, missing signature header
  - `401 malformed_signature`: non-hex signature digest
  - `401 invalid_signature`: wrong secret, tampered request body
  - `401 timestamp_out_of_window`: expired timestamp (-600s), future timestamp (+600s)
  - `404`: wrong HTTP method (`GET /wake`)
- **Happy path latency (1 warm-up + 10 sequential Compute publish → wake → claim & complete runs)**:
  - Warm-up: `38.97 ms` end-to-end (`33.12 ms` wake HTTP)
  - PostgreSQL publish: min `0.62 ms`, p50 `0.87 ms`, p95 `1.25 ms`, max `1.25 ms`, mean `0.87 ms`
  - Wake HTTP (sign + POST `/wake` + claim + complete): min `15.54 ms`, p50 `17.86 ms`, p95 `23.21 ms`, max `23.21 ms`, mean `18.04 ms`
  - Worker claim SQL: min `2.00 ms`, p50 `2.00 ms`, p95 `3.00 ms`, max `3.00 ms`, mean `2.30 ms`
  - End-to-end (publish → wake → completed): min `18.00 ms`, p50 `19.71 ms`, p95 `25.27 ms`, max `25.27 ms`, mean `20.07 ms`
- **Concurrent wake deduplication**: 4 simultaneous authenticated wakes for 1 due Job → `1` claimed and completed (`claim_count = 1`, `claimed_by = 'wake'`), `3` idle no-ops (`jobId: null`).
- **Dropped-wake recovery**: 2 un-woken due Jobs (1 intentionally dropped wake, 1 unreachable wake target failing with `fetch failed`) stayed queued (`claimed_by IS NULL`, `claim_count = 0`) until `GET /cdn-cgi/local/scheduled` drained and completed both in `23.95 ms` (`claimed_by = 'scheduled'`, `claim_count = 1`).
- **Expired-lease takeover and future Job**: An actively leased Job (`claimed_by = 'prior-worker'`, `claim_count = 1`) and a future Job (`due_at = +1h`) were both skipped by an authenticated `/wake`. After expiring the lease, `GET /cdn-cgi/local/scheduled` took over and completed the expired Job in `18.02 ms` (`claimed_by = 'scheduled'`, `claim_count = 2`), while the future Job remained queued (`claimed_by IS NULL`, `claim_count = 0`, uncompleted).

## Scope limits

Wrangler's local Hyperdrive binding connects directly to PostgreSQL without edge-to-origin network hops or hosted connection pooling. Hosted Hyperdrive pooling latency, secret rotation for `WAKE_SECRET`, and the full Haku `jobs` schema and SMTP delivery path still need hosted validation. See [Hyperdrive local development](https://developers.cloudflare.com/hyperdrive/configuration/local-development/) and [Workers scheduled handlers](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/).
