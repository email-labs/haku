/** Chooses the Storage Quota limits that self-hosted first startup records for an Instance. */

import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { storageBytes } from "@haku/contract/storage-quotas";
import { Data, Effect, Schema } from "effect";

class InvalidStorageSetup extends Data.TaggedError("InvalidStorageSetup")<{ message: string }> {}

/** The terminal the first-startup prompt talks to. */
export interface Terminal {
  /** Whether a person is there to answer. Unattended runs never prompt. */
  readonly interactive: boolean;
  readonly ask: (question: string) => Effect.Effect<string>;
}

/** Raw `--limit` and `--mail-account-default` values: a byte count or `unlimited`. */
export interface StorageFlags {
  readonly limit?: string | undefined;
  readonly mailAccountDefault?: string | undefined;
}

/** Limits to record. Null is unlimited and an absent key leaves the setting unchanged. */
export interface StorageSettings {
  readonly limitBytes?: bigint | null;
  readonly mailAccountDefaultBytes?: bigint | null;
}

const units: Readonly<Record<string, bigint>> = {
  b: 1n,
  kb: 1000n,
  mb: 1000n ** 2n,
  gb: 1000n ** 3n,
  tb: 1000n ** 4n,
  kib: 1024n,
  mib: 1024n ** 2n,
  gib: 1024n ** 3n,
  tib: 1024n ** 4n,
};

/** The Instance limit suggested at first startup. */
const suggestedLimit = { bytes: 10n * 1024n ** 3n, text: "10 GiB" };
/** The Mail Account default suggested at first startup. */
const suggestedMailAccountDefault = { bytes: 1024n ** 3n, text: "1 GiB" };

/** Reads `unlimited`, a byte count, or a size such as `10 GiB` or `500MB`. */
export const parseLimit = (value: string, name: string) => {
  const text = value.trim().toLowerCase();
  const invalid = new InvalidStorageSetup({
    message: `${name} must be a size such as 10GiB, a byte count or unlimited`,
  });
  if (text === "unlimited") {
    return Effect.succeed(null);
  }
  const match = /^(\d+)\s*([a-z]*)$/.exec(text);
  const unit = units[match?.[2] || "b"];
  if (match?.[1] === undefined || unit === undefined) {
    return Effect.fail(invalid);
  }
  return Schema.decodeUnknownEffect(storageBytes)((BigInt(match[1]) * unit).toString()).pipe(
    Effect.map(BigInt),
    Effect.mapError(() => invalid),
  );
};

/** Asks for a limit until the answer is one. Enter accepts the suggestion. */
export const askLimit = Effect.fn("askStorageLimit")(function* (
  terminal: Terminal,
  subject: string,
  suggestion: { readonly bytes: bigint | null; readonly text: string },
) {
  while (true) {
    const answer = yield* terminal.ask(
      `${subject} (a size such as 500MiB, or unlimited) [${suggestion.text}]: `,
    );
    if (answer.trim() === "") {
      return suggestion.bytes;
    }
    const parsed = yield* Effect.result(parseLimit(answer, subject));
    if (parsed._tag === "Success") {
      return parsed.success;
    }
  }
});

/** Names the settings an unattended first startup must be given, so the message can say how. */
const unattendedFirstStartup = (flags: StorageFlags) => {
  const missing = [
    ...(flags.limit === undefined ? ["--limit (HAKU_SEED_STORAGE_LIMIT)"] : []),
    ...(flags.mailAccountDefault === undefined
      ? ["--mail-account-default (HAKU_SEED_MAIL_ACCOUNT_STORAGE_DEFAULT)"]
      : []),
  ];
  return missing.length === 0
    ? Effect.void
    : Effect.fail(
        new InvalidStorageSetup({
          message:
            `First startup needs Storage Quota limits and nobody is there to be asked: set ${missing.join(" and ")}. ` +
            "Give a size such as 10GiB, or unlimited to set no limit.",
        }),
      );
};

/**
 * Reads the limits from flags, or asks for the ones a person has not given.
 * An unattended first startup must be given both, so an Instance is never created unlimited by accident.
 */
export const resolveStorageSetup = Effect.fn("resolveStorageSetup")(function* (input: {
  readonly flags: StorageFlags;
  readonly firstStartup: boolean;
  readonly terminal: Terminal;
}) {
  const { flags, terminal } = input;
  const ask = input.firstStartup && terminal.interactive;
  if (input.firstStartup && !terminal.interactive) {
    yield* unattendedFirstStartup(flags);
  }
  const settings: { limitBytes?: bigint | null; mailAccountDefaultBytes?: bigint | null } = {};
  if (flags.limit !== undefined) {
    settings.limitBytes = yield* parseLimit(flags.limit, "--limit");
  } else if (ask) {
    settings.limitBytes = yield* askLimit(terminal, "Instance storage limit", suggestedLimit);
  }
  if (flags.mailAccountDefault !== undefined) {
    settings.mailAccountDefaultBytes = yield* parseLimit(
      flags.mailAccountDefault,
      "--mail-account-default",
    );
  } else if (ask) {
    settings.mailAccountDefaultBytes = yield* askLimit(
      terminal,
      "Mail Account default storage limit",
      suggestedMailAccountDefault,
    );
  }
  return settings satisfies StorageSettings;
});

/** Reads `--limit` and `--mail-account-default`, the options `storage-quota set` documents. */
export const parseStorageFlags = Effect.fn("parseStorageFlags")(function* (
  args: readonly string[],
) {
  const { values } = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        options: { limit: { type: "string" }, "mail-account-default": { type: "string" } },
      }),
    catch: () => new InvalidStorageSetup({ message: "Unknown or malformed option" }),
  });
  const flags: { limit?: string; mailAccountDefault?: string } = {};
  if (values.limit !== undefined) {
    flags.limit = values.limit;
  }
  if (values["mail-account-default"] !== undefined) {
    flags.mailAccountDefault = values["mail-account-default"];
  }
  return flags satisfies StorageFlags;
});

/** The process's own terminal. It prompts only when a person is attached to stdin and stdout. */
export const processTerminal: Terminal = {
  interactive: process.stdin.isTTY && process.stdout.isTTY,
  ask: (question) =>
    Effect.tryPromise(async (signal) => {
      const lines = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await lines.question(question, { signal });
      } finally {
        lines.close();
      }
    }).pipe(Effect.orDie),
};
