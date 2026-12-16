const now = () => performance.now();
const roundMs = (ms) => Math.round(ms * 100) / 100;

/**
 * Probe PRAGMA support (user_version and foreign_keys) on a backend.
 * Haku's crates/storage/src/lib.rs uses PRAGMA user_version to track schema version.
 */
async function probePragmas(db) {
  const result = {
    userVersionRead: { ok: false, value: null, error: null },
    userVersionWrite: { ok: false, value: null, error: null },
    foreignKeysRead: { ok: false, value: null, error: null },
  };

  try {
    const rows = await db.all("PRAGMA user_version");
    result.userVersionRead = {
      ok: true,
      value: rows[0]?.user_version ?? Object.values(rows[0] ?? {})[0] ?? null,
      error: null,
    };
  } catch (err) {
    result.userVersionRead.error = String(err?.message ?? err);
  }

  try {
    await db.execSingle("PRAGMA user_version = 0");
    const rows = await db.all("PRAGMA user_version");
    result.userVersionWrite = {
      ok: true,
      value: rows[0]?.user_version ?? Object.values(rows[0] ?? {})[0] ?? null,
      error: null,
    };
  } catch (err) {
    result.userVersionWrite.error = String(err?.message ?? err);
  }

  try {
    const rows = await db.all("PRAGMA foreign_keys");
    result.foreignKeysRead = {
      ok: true,
      value: rows[0]?.foreign_keys ?? Object.values(rows[0] ?? {})[0] ?? null,
      error: null,
    };
  } catch (err) {
    result.foreignKeysRead.error = String(err?.message ?? err);
  }

  return result;
}

/**
 * Inspect sqlite_master for created schema objects (excluding sqlite_* internal objects
 * and our optional _haku_schema_version fallback table).
 */
async function inspectSchema(db) {
  const rows = await db.all(
    `SELECT type, name, tbl_name
     FROM sqlite_master
     WHERE name NOT LIKE 'sqlite_%' AND name <> '_haku_schema_version'
     ORDER BY type, name`,
  );

  const tables = rows.filter((r) => r.type === "table").map((r) => r.name);
  const indexes = rows.filter((r) => r.type === "index").map((r) => r.name);
  const triggers = rows.filter((r) => r.type === "trigger").map((r) => r.name);
  const views = rows.filter((r) => r.type === "view").map((r) => r.name);

  return {
    tableCount: tables.length,
    indexCount: indexes.length,
    triggerCount: triggers.length,
    viewCount: views.length,
    tables,
    indexes,
    triggers,
  };
}

/**
 * Run basic CRUD + constraint smoke checks on the migrated Haku Instance schema.
 */
async function runCrudSmoke(db, runTag) {
  const start = now();
  const address = `smoke-${runTag}@example.test`;
  const msgId = `msg-${runTag}`;
  const threadId = `thr-${runTag}`;
  const subId = `sub-${runTag}`;
  const domain = `example-${runTag}.test`;

  // 1. mail_accounts + default randomblob id
  await db.batch([
    ["INSERT INTO mail_accounts (address, password_hash) VALUES (?, ?)", address, "argon2id$stub"],
  ]);
  const [account] = await db.all(
    "SELECT id, address, change_counter, last_uid_validity FROM mail_accounts WHERE address = ?",
    address,
  );
  if (!account || typeof account.id !== "string" || account.id.length !== 32) {
    throw new Error(`Unexpected mail_accounts row: ${JSON.stringify(account)}`);
  }

  // 2. mailboxes + default unixepoch() uid_validity + subscriptions
  await db.batch([
    ["INSERT INTO mailboxes (mail_account_id, name, role) VALUES (?, 'INBOX', 'inbox')", account.id],
    ["INSERT OR IGNORE INTO subscriptions (mail_account_id, name) VALUES (?, 'INBOX')", account.id],
  ]);
  const [inbox] = await db.all(
    "SELECT id, name, role, uid_validity, uid_next FROM mailboxes WHERE mail_account_id = ? AND role = 'inbox'",
    account.id,
  );
  if (!inbox || inbox.uid_validity <= 0 || inbox.uid_next !== 1) {
    throw new Error(`Unexpected mailboxes row: ${JSON.stringify(inbox)}`);
  }

  // 3. messages + mailbox_messages + message_keywords (COLLATE NOCASE) + changes
  await db.batch([
    [
      `INSERT INTO messages (id, mail_account_id, thread_id, message_object, size, received_at, subject, base_subject, header_message_id)
       VALUES (?, ?, ?, ?, 128, 1700000000, 'Hello', 'Hello', '<1@example.test>')`,
      msgId,
      account.id,
      threadId,
      `obj/${msgId}`,
    ],
    [
      "INSERT INTO mailbox_messages (mailbox_id, message_id, uid, change) VALUES (?, ?, 1, 1)",
      inbox.id,
      msgId,
    ],
    ["INSERT INTO message_keywords (message_id, keyword) VALUES (?, '$Seen')", msgId],
    [
      "INSERT INTO changes (mail_account_id, change, data_type, entity_id, kind) VALUES (?, 1, 'Email', ?, 'created')",
      account.id,
      msgId,
    ],
  ]);

  // 4. dkim_domains + dkim_selectors (BLOBs + complex CHECK + partial unique index)
  const spki = new Uint8Array([0x30, 0x03, 0x01, 0x01, 0xff]);
  const nonce = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const ct = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
  await db.batch([
    ["INSERT INTO dkim_domains (domain, mode) VALUES (?, 'haku_managed')", domain],
    [
      `INSERT INTO dkim_selectors (
         domain, name, state, public_key_spki_der, private_key_nonce,
         private_key_ciphertext, kek_id, created_at, activated_at
       ) VALUES (?, 's1', 'active', ?, ?, ?, 'kek-1', 1700000000, 1700000000)`,
      domain,
      spki,
      nonce,
      ct,
    ],
  ]);

  // 5. submissions + submission_recipients + jmap_submissions + outbox_state
  const [outboxState] = await db.all("SELECT singleton, closed_through FROM outbox_state");
  if (!outboxState || outboxState.singleton !== 1 || outboxState.closed_through !== 0) {
    throw new Error(`Unexpected outbox_state row: ${JSON.stringify(outboxState)}`);
  }
  await db.batch([
    [
      `INSERT INTO submissions (id, mail_account_id, envelope_sender, message_object, message_size, has_8bit_body, accepted_at, recipient_count)
       VALUES (?, ?, ?, ?, 256, 0, 1700000000, 1)`,
      subId,
      account.id,
      address,
      `sub/${subId}`,
    ],
    [
      "INSERT INTO submission_recipients (submission_id, position, address) VALUES (?, 0, 'rcpt@example.test')",
      subId,
    ],
    [
      "INSERT INTO jmap_submissions (submission_id, email_id, thread_id, created_change) VALUES (?, ?, ?, 1)",
      subId,
      msgId,
      threadId,
    ],
  ]);

  const roundTripMs = roundMs(now() - start);

  // Constraint checks (separate from happy-path CRUD timing)
  const checks = {
    expressionUniqueIndex: false,
    nocaseKeywordUnique: false,
    partialUniqueIndex: false,
    onDeleteCascade: false,
  };

  // Check expression unique index mailboxes_by_parent_and_name (coalesce(parent_id, ''))
  try {
    await db.batch([
      ["INSERT INTO mailboxes (mail_account_id, name) VALUES (?, 'INBOX')", account.id],
    ]);
  } catch {
    checks.expressionUniqueIndex = true;
  }

  // Check COLLATE NOCASE on message_keywords
  try {
    await db.batch([
      ["INSERT INTO message_keywords (message_id, keyword) VALUES (?, '$seen')", msgId],
    ]);
  } catch {
    checks.nocaseKeywordUnique = true;
  }

  // Check partial unique index dkim_selectors_one_active
  try {
    await db.batch([
      [
        `INSERT INTO dkim_selectors (
           domain, name, state, public_key_spki_der, private_key_nonce,
           private_key_ciphertext, kek_id, created_at, activated_at
         ) VALUES (?, 's2', 'active', ?, ?, ?, 'kek-1', 1700000001, 1700000001)`,
        domain,
        spki,
        nonce,
        ct,
      ],
    ]);
  } catch {
    checks.partialUniqueIndex = true;
  }

  // Check ON DELETE CASCADE on submission_recipients
  await db.batch([["DELETE FROM submissions WHERE id = ?", subId]]);
  const remainingRecipients = await db.all(
    "SELECT address FROM submission_recipients WHERE submission_id = ?",
    subId,
  );
  checks.onDeleteCascade = remainingRecipients.length === 0;

  return {
    ok: true,
    crudRoundTripMs: roundTripMs,
    checks,
  };
}

async function readSchemaVersion(db, usePragmaVersion) {
  if (usePragmaVersion) {
    const rows = await db.all("PRAGMA user_version");
    return Number(rows[0]?.user_version ?? Object.values(rows[0] ?? {})[0] ?? 0);
  }
  const tables = await db.all(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_haku_schema_version'",
  );
  if (tables.length === 0) return 0;
  const rows = await db.all("SELECT version FROM _haku_schema_version WHERE singleton = 1");
  return Number(rows[0]?.version ?? 0);
}

/**
 * Run the full migration experiment against a database adapter.
 *
 * Adapter interface:
 *   all(sql, ...params) -> Promise<Array<object>>
 *   batch(statements: Array<[sql, ...params]>) -> Promise<void>
 *   execSingle(sql) -> Promise<void>
 */
export async function runMigrationExperiment(db, migrations, { backend, runTag = "smoke" }) {
  const pragmas = await probePragmas(db);
  const usePragmaVersion = pragmas.userVersionRead.ok && pragmas.userVersionWrite.ok;

  const targetVersion = migrations.length;
  const initialVersion = await readSchemaVersion(db, usePragmaVersion);
  const pendingMigrations = migrations.slice(initialVersion);
  const pendingStatements = pendingMigrations.flatMap((m) => m.statements.map((sql) => [sql]));

  // Determine version tracking mechanism
  const versionMechanism = usePragmaVersion ? "PRAGMA user_version" : "_haku_schema_version table";
  const applyResult = {
    ok: false,
    mode: pendingMigrations.length === 0 ? "already-up-to-date" : "verbatim-single-batch",
    initialVersion,
    appliedCount: pendingMigrations.length,
    applyMs: null,
    error: null,
    failedMigration: null,
    failedStatement: null,
    perMigration: [],
  };

  if (pendingMigrations.length === 0) {
    applyResult.ok = true;
    applyResult.applyMs = 0;
  } else {
    // Apply all pending migrations verbatim in a single atomic batch,
    // matching crates/storage/src/lib.rs open_database().
    const batchStatements = [...pendingStatements];
    if (usePragmaVersion) {
      batchStatements.push([`PRAGMA user_version = ${targetVersion}`]);
    } else {
      batchStatements.push([
        "CREATE TABLE IF NOT EXISTS _haku_schema_version (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), version INTEGER NOT NULL)",
      ]);
      batchStatements.push([
        `INSERT INTO _haku_schema_version (singleton, version) VALUES (1, ${targetVersion}) ON CONFLICT (singleton) DO UPDATE SET version = excluded.version`,
      ]);
    }

    const applyStart = now();
    try {
      await db.batch(batchStatements);
      applyResult.ok = true;
      applyResult.applyMs = roundMs(now() - applyStart);
    } catch (err) {
      applyResult.error = String(err?.message ?? err);
      applyResult.applyMs = roundMs(now() - applyStart);

      // Diagnose migration-by-migration to pinpoint the exact failing migration/statement
      for (const m of pendingMigrations) {
        const mStart = now();
        try {
          await db.batch(m.statements.map((sql) => [sql]));
          applyResult.perMigration.push({
            version: m.version,
            name: m.name,
            ok: true,
            ms: roundMs(now() - mStart),
          });
        } catch (mErr) {
          const errMsg = String(mErr?.message ?? mErr);
          applyResult.failedMigration = m.name;
          applyResult.perMigration.push({
            version: m.version,
            name: m.name,
            ok: false,
            ms: roundMs(now() - mStart),
            error: errMsg,
          });
          for (const stmt of m.statements) {
            try {
              await db.execSingle(stmt);
            } catch (sErr) {
              applyResult.failedStatement = {
                sql: stmt,
                error: String(sErr?.message ?? sErr),
              };
              break;
            }
          }
          break;
        }
      }
    }
  }

  let schema = null;
  let idempotency = null;
  let crud = null;

  if (applyResult.ok) {
    schema = await inspectSchema(db);

    // Idempotency / re-run safety check (same pattern as crates/storage/src/lib.rs)
    const idemStart = now();
    const observedVersion = await readSchemaVersion(db, usePragmaVersion);
    const pending = migrations.slice(observedVersion);
    const idemMs = roundMs(now() - idemStart);
    idempotency = {
      ok: observedVersion === targetVersion && pending.length === 0,
      versionMechanism,
      observedVersion,
      expectedVersion: targetVersion,
      pendingCount: pending.length,
      idempotencyCheckMs: idemMs,
    };

    try {
      crud = await runCrudSmoke(db, runTag);
    } catch (crudErr) {
      crud = { ok: false, error: String(crudErr?.message ?? crudErr) };
    }
  }

  return {
    backend,
    pragmas,
    versionMechanism,
    apply: applyResult,
    schema,
    idempotency,
    crud,
  };
}
