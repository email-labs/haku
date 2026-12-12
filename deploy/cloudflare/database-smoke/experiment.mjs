// Disposable schema for testing atomic delivery batches on scratch databases.
const schema = [
  `CREATE TABLE IF NOT EXISTS smoke_mail_accounts (
    id TEXT PRIMARY KEY, change_counter INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS smoke_mailboxes (
    mail_account_id TEXT PRIMARY KEY, uid_next INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS smoke_changes (
    mail_account_id TEXT NOT NULL,
    delivery_id INTEGER NOT NULL CONSTRAINT valid_delivery_id CHECK (delivery_id >= 0),
    change_number INTEGER NOT NULL,
    uid INTEGER NOT NULL,
    PRIMARY KEY (mail_account_id, delivery_id),
    UNIQUE (mail_account_id, change_number),
    UNIQUE (mail_account_id, uid)
  )`,
];

const staleGuard = "NOT NULL constraint failed: smoke_changes.change_number";
const invalidDelivery = "CHECK constraint failed: valid_delivery_id";

async function deliver(db, mailAccountId, deliveryId, expectedCounter) {
  await db.batch([
    ["UPDATE smoke_mailboxes SET uid_next = uid_next + 1 WHERE mail_account_id = ?", mailAccountId],
    ["UPDATE smoke_mail_accounts SET change_counter = change_counter + 1 WHERE id = ?", mailAccountId],
    // A scalar subquery with no rows evaluates to NULL, forcing a batch failure.
    [`INSERT INTO smoke_changes (mail_account_id, delivery_id, change_number, uid)
      VALUES (?, ?, (SELECT change_counter FROM smoke_mail_accounts WHERE id = ? AND change_counter = ? + 1),
              (SELECT uid_next - 1 FROM smoke_mailboxes WHERE mail_account_id = ?))`,
      mailAccountId, deliveryId, mailAccountId, expectedCounter, mailAccountId],
  ]);
}

async function expectFailure(operation, constraint) {
  try {
    await operation;
  } catch (error) {
    if (String(error).includes(constraint)) return;
    throw error;
  }
  throw new Error(`The batch succeeded despite the expected constraint failure: ${constraint}`);
}

async function verifyState(db, mailAccountId, expectedCount) {
  const [account] = await db.all("SELECT change_counter FROM smoke_mail_accounts WHERE id = ?", mailAccountId);
  const [mailbox] = await db.all("SELECT uid_next FROM smoke_mailboxes WHERE mail_account_id = ?", mailAccountId);
  const changes = await db.all(
    "SELECT delivery_id, change_number, uid FROM smoke_changes WHERE mail_account_id = ? ORDER BY change_number",
    mailAccountId,
  );

  if (account.change_counter !== expectedCount || mailbox.uid_next !== expectedCount + 1 ||
      changes.length !== expectedCount ||
      changes.some(({ change_number, uid }, index) => change_number !== index + 1 || uid !== index + 1)) {
    throw new Error(`Unexpected state: ${JSON.stringify({ account, mailbox, changes, expectedCount })}`);
  }
  return changes;
}

async function initialize(db, mailAccountId) {
  await db.batch(schema.map((sql) => [sql]));
  await db.batch([
    ["INSERT INTO smoke_mail_accounts VALUES (?, 0)", mailAccountId],
    ["INSERT INTO smoke_mailboxes VALUES (?, 1)", mailAccountId],
  ]);
}

export async function runExperiment(db, otherDb, mailAccountId) {
  await initialize(db, mailAccountId);
  await initialize(otherDb, mailAccountId);

  await expectFailure(deliver(db, mailAccountId, 0, -1), staleGuard);
  await verifyState(db, mailAccountId, 0);

  const pending = new Set([0, 1, 2, 3, 4, 5, 6, 7]);
  const deliveryCount = pending.size;
  let conflicts = 0;
  for (let committed = 0; committed < deliveryCount; committed++) {
    // All contenders in this round start with the same database snapshot.
    const [account] = await db.all("SELECT change_counter FROM smoke_mail_accounts WHERE id = ?", mailAccountId);
    const deliveries = [...pending];
    const results = await Promise.allSettled(
      deliveries.map((id) => deliver(db, mailAccountId, id, account.change_counter)),
    );
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") {
        pending.delete(deliveries[index]);
      } else if (String(result.reason).includes(staleGuard)) {
        conflicts++;
      } else {
        throw result.reason;
      }
    }
    await verifyState(db, mailAccountId, committed + 1);
  }

  const changes = await verifyState(db, mailAccountId, deliveryCount);
  await expectFailure(deliver(db, mailAccountId, -1, deliveryCount), invalidDelivery);
  await verifyState(db, mailAccountId, deliveryCount);
  await verifyState(otherDb, mailAccountId, 0);
  return { deliveries: deliveryCount, conflicts, finalUid: changes.at(-1).uid };
}
