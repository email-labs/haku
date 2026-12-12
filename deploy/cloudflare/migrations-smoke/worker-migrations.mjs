import m0001 from "../../../crates/storage/migrations/0001_mail_accounts.sql";
import m0002 from "../../../crates/storage/migrations/0002_messages.sql";
import m0003 from "../../../crates/storage/migrations/0003_delivery_fingerprints.sql";
import m0004 from "../../../crates/storage/migrations/0004_change_kinds.sql";
import m0005 from "../../../crates/storage/migrations/0005_jmap_organise.sql";
import m0006 from "../../../crates/storage/migrations/0006_imap_organise.sql";
import m0007 from "../../../crates/storage/migrations/0007_imap_metadata.sql";
import m0008 from "../../../crates/storage/migrations/0008_dkim_selectors.sql";
import m0009 from "../../../crates/storage/migrations/0009_submissions.sql";
import m0010 from "../../../crates/storage/migrations/0010_jmap_submissions.sql";
import m0011 from "../../../crates/storage/migrations/0011_submission_status.sql";
import m0012 from "../../../crates/storage/migrations/0012_submission_expiry.sql";
import m0013 from "../../../crates/storage/migrations/0013_submission_dkim.sql";

const RAW_MIGRATIONS = [
  ["0001_mail_accounts.sql", m0001],
  ["0002_messages.sql", m0002],
  ["0003_delivery_fingerprints.sql", m0003],
  ["0004_change_kinds.sql", m0004],
  ["0005_jmap_organise.sql", m0005],
  ["0006_imap_organise.sql", m0006],
  ["0007_imap_metadata.sql", m0007],
  ["0008_dkim_selectors.sql", m0008],
  ["0009_submissions.sql", m0009],
  ["0010_jmap_submissions.sql", m0010],
  ["0011_submission_status.sql", m0011],
  ["0012_submission_expiry.sql", m0012],
  ["0013_submission_dkim.sql", m0013],
];

/**
 * Split a SQL migration script into individual executable statements,
 * stripping single-line `--` comments while respecting single-quoted strings.
 */
function splitSqlStatements(sql) {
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

export const migrations = RAW_MIGRATIONS.map(([name, sql], index) => ({
  version: index + 1,
  name,
  sql,
  statements: splitSqlStatements(sql),
}));
