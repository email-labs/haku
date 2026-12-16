# Instance SQLite migrations smoke test

This scratch experiment tests Haku's real Instance SQLite migrations ([`crates/storage/migrations/`](../../../crates/storage/migrations/)) against `node:sqlite`, embedded Turso (`@tursodatabase/database@0.8.4`), and local Cloudflare D1 (`wrangler@4.173.1`) for [#103](https://github.com/hotkeyemail/haku/issues/103).

## Schema inventory

Source: `crates/storage/migrations/0001_mail_accounts.sql` through `0013_submission_dkim.sql`, applied by `crates/storage/src/lib.rs`.

- **Migration files:** 13
- **SQL statements:** 61
- **Tables created:** 18 (`changes`, `dkim_domains`, `dkim_selectors`, `jmap_submissions`, `mail_accounts`, `mailbox_messages`, `mailboxes`, `message_headers`, `message_keywords`, `message_sent_dates`, `message_thread_keys`, `messages`, `outbox`, `outbox_state`, `submission_recipients`, `submissions`, `subscriptions`, `uploads`)
- **Explicit indexes created:** 11 (`dkim_selectors_one_active`, `dkim_selectors_one_pending`, `mailboxes_by_parent_and_name`, `message_headers_by_name`, `messages_by_delivery_fingerprint`, `messages_by_thread`, `outbox_by_flag_version`, `submissions_by_account`, `submissions_by_time`, `submissions_delivery_ended_at`, `uploads_by_expiry`)
- **Triggers:** 0
- **PRAGMAs in `.sql` files:** 0 (`PRAGMA user_version` is issued by `crates/storage/src/lib.rs`, not in the SQL files)

## Running

From the repository root with Node 22 or newer:

```sh
node deploy/cloudflare/migrations-smoke/sqlite.mjs

turso_smoke_dir=$(mktemp -d)
npm install --prefix "$turso_smoke_dir" --no-audit --no-fund @tursodatabase/database@0.8.4
node deploy/cloudflare/migrations-smoke/turso.mjs "$turso_smoke_dir"
rm -rf "$turso_smoke_dir"
```

For local D1, start Wrangler with fresh disposable storage:

```sh
WRANGLER_SEND_METRICS=false npx --yes --package=wrangler@4.173.1 wrangler dev \
  --config deploy/cloudflare/migrations-smoke/wrangler.toml \
  --local --port 8789 --persist-to "$(mktemp -d)"
```

In another terminal, run a fresh apply and an idempotent re-run against the same database:

```sh
curl --fail-with-body --request POST "http://127.0.0.1:8789/?backend=local-d1-fresh"
curl --fail-with-body --request POST "http://127.0.0.1:8789/?backend=local-d1-rerun"
```

## Measured results

| Backend | Status | Version tracking | `foreign_keys` default | Full apply (ms) | Idempotent check (ms) | CRUD round-trip (ms) | `ON DELETE CASCADE` |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| `node:sqlite` (Node 22.22.1) | PASS | `PRAGMA user_version` | `1` (ON) | 7.13 | 0.04 | 0.96 | Pass |
| Embedded Turso (`@tursodatabase/database@0.8.4`, default) | PASS (FK off) | `PRAGMA user_version` | `0` (OFF) | 13.65 | 0.08 | 3.03 | **Fail** (FK off) |
| Embedded Turso (`@tursodatabase/database@0.8.4`, `PRAGMA foreign_keys = ON`) | PASS | `PRAGMA user_version` | `1` (explicit) | 12.52 | 0.08 | 2.94 | Pass |
| Local D1 (`wrangler@4.173.1`, fresh apply) | PASS (with version table) | `_haku_schema_version` table | `1` (ON) | 12.00 | 2.00 | 8.00 | Pass |
| Local D1 (`wrangler@4.173.1`, re-run on same DB) | PASS (`0` pending) | `_haku_schema_version` table | `1` (ON) | 0.00 | 2.00 | 7.00 | Pass |
| Hosted D1 (`wrangler deploy --temporary`) | Not run (PoW gate) | — | — | — | — | — | — |

All three local backends created all 18 tables and 11 indexes verbatim in a single atomic batch, and passed the expression unique index (`coalesce(parent_id, '')`), `COLLATE NOCASE` keyword uniqueness, and partial unique index (`WHERE state = 'active'`) checks.

## Compatibility findings

1. **D1 rejects `PRAGMA user_version` (`D1_ERROR: not authorized: SQLITE_AUTH`)** on both read and write. Because `crates/storage/src/lib.rs` currently tracks schema versions with `PRAGMA user_version`, targeting D1 requires replacing it with a regular metadata table (such as `_haku_schema_version`).
2. **All 61 migration SQL statements execute verbatim** across SQLite, Embedded Turso, and Local D1 in a single atomic transaction/batch on a fresh database—including `DEFAULT (lower(hex(randomblob(16))))`, `DEFAULT (unixepoch())`, expression unique indexes, partial unique indexes, `COLLATE NOCASE`, BLOB columns with boolean-equality `CHECK` constraints, `ALTER TABLE ... ADD COLUMN ... CHECK`, and table-rebuild migrations (`0002`, `0005`).
3. **Embedded Turso defaults `PRAGMA foreign_keys = 0`**, unlike `sqlx`, `node:sqlite`, and D1 (all `1`). Without explicitly running `PRAGMA foreign_keys = ON` per connection, `ON DELETE CASCADE` on `submission_recipients` and `jmap_submissions` does not fire. Enabling `PRAGMA foreign_keys = ON` fixes this cleanly on `@tursodatabase/database@0.8.4`.
4. **Hosted D1 via `wrangler deploy --temporary`** could not be executed automatically because Cloudflare's temporary-account deployment flow presents a proof-of-work challenge (`Solving proof-of-work challenge…`). The worker config in `wrangler.toml` uses a single D1 binding so a human can run `wrangler deploy --temporary` directly if hosted timings are needed.
