import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runExperiment } from "./experiment.mjs";

// Resolve the optional driver from a scratch npm installation.
const require = createRequire(resolve(process.argv[2], "package.json"));
const { connect } = require("@tursodatabase/database");

async function scratchDatabase() {
  const db = await connect(":memory:");
  return {
    all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    batch: db.transactionAsync(async (transaction, statements) => {
      for (const [sql, ...params] of statements) {
        const statement = await transaction.prepare(sql);
        await statement.run(...params);
      }
    }),
    close() {
      return db.close();
    },
  };
}

const first = await scratchDatabase();
const second = await scratchDatabase();
try {
  console.log(await runExperiment(first, second, "smoke"));
} finally {
  await first.close();
  await second.close();
}
