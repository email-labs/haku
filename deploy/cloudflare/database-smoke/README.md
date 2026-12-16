# Atomic delivery batch experiment

This scratch experiment exercises the SQL write guard from [ADR 0008](../../../docs/adr/0008-instance-database-is-the-serialization-point.md) and [ADR 0011](../../../docs/adr/0011-one-change-counter-per-mail-account.md). It uses the same SQL in SQLite, local D1 and embedded Turso.

Each round submits delivery batches that share one observed Mail Account change counter. Exactly one batch must commit. A stale counter makes the change-log insert fail after the batch has updated both the Mail Account counter and the Mailbox UID counter. The experiment also forces a separate constraint failure at that point and checks that both counters and the change log retain their previous state. A second database with the same Mail Account ID must remain at its initial state.

Run from the repository root with Node 22 or newer:

```sh
node deploy/cloudflare/database-smoke/sqlite.mjs

turso_smoke_dir=$(mktemp -d)
npm install --prefix "$turso_smoke_dir" --no-audit --no-fund @tursodatabase/database@0.8.4
node deploy/cloudflare/database-smoke/turso.mjs "$turso_smoke_dir"
```

For local D1, start Wrangler with fresh disposable storage:

```sh
WRANGLER_SEND_METRICS=false npx --yes --package=wrangler@4.173.1 wrangler dev \
  --config deploy/cloudflare/database-smoke/wrangler.toml --local --persist-to "$(mktemp -d)"
```

In another terminal, run `curl --fail-with-body --request POST http://localhost:8787/`. Each backend should report eight deliveries, 28 stale conflicts and a final UID of eight.

A hosted D1 preview passed the batch checks twice with a reduced fixture of four deliveries, six stale conflicts and a final UID of four. Both failure paths rolled back the counters and change log. [Cloudflare temporary accounts](https://developers.cloudflare.com/workers/platform/claim-deployments/#supported-resources) allow one D1 database, so hosted isolation testing requires an account with capacity for two scratch databases.

The forced overlap exercises conflicting snapshots and rollback. Production migrations, provider latency and concurrency under representative workloads remain open in [#103](https://github.com/hotkeyemail/haku/issues/103) and [#104](https://github.com/hotkeyemail/haku/issues/104).
