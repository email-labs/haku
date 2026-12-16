import { DatabaseSync } from "node:sqlite";
import { loadMigrations, summarizeMigrations } from "./migrations.mjs";
import { runMigrationExperiment } from "./experiment.mjs";

function createSqliteAdapter() {
  const db = new DatabaseSync(":memory:");
  return {
    all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    execSingle(sql) {
      db.exec(sql);
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const [sql, ...params] of statements) {
          if (params.length === 0) {
            db.exec(sql);
          } else {
            db.prepare(sql).run(...params);
          }
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      db.close();
    },
  };
}

const migrations = loadMigrations();
const summary = summarizeMigrations(migrations);
const db = createSqliteAdapter();

try {
  const result = await runMigrationExperiment(db, migrations, {
    backend: "node:sqlite",
    runTag: "sqlite",
  });
  console.log(JSON.stringify({ summary, result }, null, 2));
} finally {
  db.close();
}
