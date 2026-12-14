import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../../..");
const copyDirs = ["src/content", "src/demos", "src/examples"].map((dir) =>
  join(root, "apps/www", dir),
);

/**
 * Avoid terms that are ordinary words the design site legitimately uses for something other than
 * the glossary concept (a "dashboard" demo, a "server" of any kind, "user" in a form field).
 * Each one is skipped here, so the scan stays on the terms whose use in copy is a real mistake.
 */
const ordinaryWords = new Set([
  "user",
  "server",
  "dashboard",
  "event",
  "task",
  "version",
  "member",
]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
const defined = new Set(
  [...glossary.matchAll(/^\*\*(.+?)\*\*:$/gm)].map((match) => match[1]!.toLowerCase()),
);
/** Matches a defined term, singular or plural, so "mail accounts" is not read as "accounts". */
const definedPattern = new RegExp(`\\b(?:${[...defined].join("|")})(?:e?s)?\\b`, "gi");

/** A word used as a variable or property: `account.size`, `(account)`, `{account}`. */
const identifierPattern = /[a-z]+(?=\.[a-z])|(?<=[({]\s?)[a-z]+(?=\s?[)}])/gi;

/** The terms the glossary lists under _Avoid_, minus any that are another entry's own term. */
function avoidedTerms(): string[] {
  const terms = [...glossary.matchAll(/^_Avoid_: (.+)$/gm)].flatMap((match) =>
    match[1]!
      .replace(/\(.*?\)/g, "")
      .split(",")
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean),
  );
  return [...new Set(terms)].filter(
    (term) => !defined.has(term) && !defined.has(`${term}es`) && !ordinaryWords.has(term),
  );
}

describe("glossary terms in the design site's copy", () => {
  it("reads at least one avoided term from the glossary", () => {
    expect(avoidedTerms().length).toBeGreaterThan(5);
  });

  it("never uses a term the glossary says to avoid", () => {
    const terms = avoidedTerms();
    const hits = copyDirs
      .flatMap(files)
      .filter((path) => /\.(mdx|tsx?)$/.test(path))
      .flatMap((path) => {
        const lines = readFileSync(path, "utf8").split("\n");
        return lines.flatMap((line, index) => {
          if (/^\s*(import|export .* from)\b/.test(line)) return [];
          // Drop code identifiers (`account.size`, `(account) =>`) so only the words people read remain.
          const copy = line.replace(identifierPattern, " ").replace(definedPattern, " ");
          return terms
            .filter((term) => new RegExp(`(?<![\\w-])${term}(?![\\w-])`, "i").test(copy))
            .map((term) => `${relative(root, path)}:${index + 1} uses "${term}"`);
        });
      });
    expect(hits).toEqual([]);
  });
});
