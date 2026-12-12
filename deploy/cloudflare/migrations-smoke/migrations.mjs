import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIGRATIONS_DIR = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../../crates/storage/migrations",
);

/**
 * Split a SQL migration script into individual executable statements,
 * stripping single-line `--` comments while respecting single-quoted strings.
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        current += "\n";
      }
      continue;
    }

    if (!inSingleQuote && ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === ";") {
      const trimmed = current.trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = "";
      continue;
    }

    current += ch;
  }

  const trailing = current.trim();
  if (trailing.length > 0) statements.push(trailing);
  return statements;
}

export function loadMigrations() {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  return files.map((name, index) => {
    const sql = readFileSync(resolve(MIGRATIONS_DIR, name), "utf8");
    const statements = splitSqlStatements(sql);
    return {
      version: index + 1,
      name,
      sql,
      statements,
    };
  });
}

export function summarizeMigrations(migrations) {
  let statementCount = 0;
  let pragmaCount = 0;
  let triggerCount = 0;
  const perMigration = [];

  for (const m of migrations) {
    statementCount += m.statements.length;
    for (const stmt of m.statements) {
      if (/^\s*PRAGMA\b/i.test(stmt)) pragmaCount++;
      if (/^\s*CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(stmt)) triggerCount++;
    }
    perMigration.push({
      version: m.version,
      name: m.name,
      statements: m.statements.length,
    });
  }

  return {
    migrationCount: migrations.length,
    statementCount,
    pragmaCountInSql: pragmaCount,
    triggerCountInSql: triggerCount,
    perMigration,
  };
}
