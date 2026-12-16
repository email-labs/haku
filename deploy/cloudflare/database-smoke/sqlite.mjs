import { DatabaseSync } from "node:sqlite";
import { runExperiment } from "./experiment.mjs";

function scratchDatabase() {
  const db = new DatabaseSync(":memory:");
  return {
    all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const [sql, ...params] of statements) db.prepare(sql).run(...params);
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

const first = scratchDatabase();
const second = scratchDatabase();
try {
  console.log(await runExperiment(first, second, "smoke"));
} finally {
  first.close();
  second.close();
}
