import { createRequire } from "node:module";
import { resolve } from "node:path";
import { loadMigrations } from "./migrations.mjs";
import { runMigrationExperiment } from "./experiment.mjs";

if (!process.argv[2]) {
  console.error("Usage: node deploy/cloudflare/migrations-smoke/turso.mjs <scratch-npm-dir>");
  process.exit(1);
}

const require = createRequire(resolve(process.argv[2], "package.json"));
const { connect } = require("@tursodatabase/database");

async function createTursoAdapter(enableForeignKeys = false) {
  const db = await connect(":memory:");
  if (enableForeignKeys) {
    await db.exec("PRAGMA foreign_keys = ON");
  }
  return {
    all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async execSingle(sql) {
      await db.exec(sql);
    },
    batch: db.transactionAsync(async (transaction, statements) => {
      for (const [sql, ...params] of statements) {
        if (params.length === 0) {
          await transaction.exec(sql);
        } else {
          const statement = await transaction.prepare(sql);
          await statement.run(...params);
        }
      }
    }),
    close() {
      return db.close();
    },
  };
}

const migrations = loadMigrations();
const defaultDb = await createTursoAdapter(false);
const fkDb = await createTursoAdapter(true);

try {
  const defaultResult = await runMigrationExperiment(defaultDb, migrations, {
    backend: "embedded-turso (default foreign_keys=0)",
    runTag: "turso-default",
  });
  const fkResult = await runMigrationExperiment(fkDb, migrations, {
    backend: "embedded-turso (PRAGMA foreign_keys = ON)",
    runTag: "turso-fk",
  });
  console.log(JSON.stringify({ results: [defaultResult, fkResult] }, null, 2));
} finally {
  await defaultDb.close();
  await fkDb.close();
}
