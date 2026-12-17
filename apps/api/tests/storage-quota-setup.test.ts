/** First-startup Storage Quota setup: flags, prompt answers and unattended runs. */

import assert from "node:assert/strict";
import { expect, test } from "bun:test";
import { ConfigProvider, Effect } from "effect";

import { seedStorageSettings } from "../src/config";
import { parseStorageFlags, resolveStorageSetup, type Terminal } from "../src/storage-quota-setup";

const GiB = 1024n ** 3n;

/** A terminal that answers in order and records every question. */
const scripted = (answers: string[], interactive = true) => {
  const questions: string[] = [];
  const terminal: Terminal = {
    interactive,
    ask: (question) =>
      Effect.sync(() => {
        questions.push(question);
        return answers.shift() ?? "";
      }),
  };
  return { terminal, questions };
};

const resolve = (input: Parameters<typeof resolveStorageSetup>[0]) =>
  Effect.runPromise(resolveStorageSetup(input));

test("flags set both limits without asking anything", async () => {
  const { terminal, questions } = scripted([]);
  const settings = await resolve({
    flags: { limit: "5368709120", mailAccountDefault: "unlimited" },
    firstStartup: true,
    terminal,
  });
  expect(settings).toEqual({ limitBytes: 5n * GiB, mailAccountDefaultBytes: null });
  expect(questions).toEqual([]);
});

test("first startup asks for both limits and Enter accepts the suggestions", async () => {
  const { terminal, questions } = scripted(["", ""]);
  const settings = await resolve({ flags: {}, firstStartup: true, terminal });
  expect(settings).toEqual({ limitBytes: 10n * GiB, mailAccountDefaultBytes: 1n * GiB });
  expect(questions).toHaveLength(2);
  expect(questions[0]).toContain("Instance");
  expect(questions[0]).toContain("10 GiB");
  expect(questions[1]).toContain("Mail Account");
  expect(questions[1]).toContain("1 GiB");
});

test("an answer can be a size with a unit, a byte count or unlimited", async () => {
  const { terminal } = scripted(["unlimited", "250 MiB"]);
  const settings = await resolve({ flags: {}, firstStartup: true, terminal });
  expect(settings).toEqual({ limitBytes: null, mailAccountDefaultBytes: 250n * 1024n ** 2n });

  const bytes = scripted(["2GB", "0"]);
  expect(await resolve({ flags: {}, firstStartup: true, terminal: bytes.terminal })).toEqual({
    limitBytes: 2_000_000_000n,
    mailAccountDefaultBytes: 0n,
  });
});

test("an unreadable answer is asked again", async () => {
  const { terminal, questions } = scripted(["lots", "-1", "5 GiB", ""]);
  const settings = await resolve({ flags: {}, firstStartup: true, terminal });
  expect(settings).toEqual({ limitBytes: 5n * GiB, mailAccountDefaultBytes: 1n * GiB });
  expect(questions).toHaveLength(4);
});

test("a flag skips only its own question", async () => {
  const { terminal, questions } = scripted(["3 GiB"]);
  const settings = await resolve({ flags: { limit: "unlimited" }, firstStartup: true, terminal });
  expect(settings).toEqual({ limitBytes: null, mailAccountDefaultBytes: 3n * GiB });
  expect(questions).toHaveLength(1);
  expect(questions[0]).toContain("Mail Account");
});

test("an unattended first startup without limits fails and says how to set them", async () => {
  const { terminal, questions } = scripted([], false);
  const failure = resolve({ flags: {}, firstStartup: true, terminal });
  await assert.rejects(failure, /--limit \(HAKU_SEED_STORAGE_LIMIT\)/);
  await assert.rejects(failure, /--mail-account-default/);
  await assert.rejects(failure, /unlimited/);
  expect(questions).toEqual([]);
});

test("an unattended first startup names only the limit it was not given", async () => {
  const { terminal } = scripted([], false);
  const failure = resolve({ flags: { limit: "10GiB" }, firstStartup: true, terminal });
  await assert.rejects(failure, /--mail-account-default/);
  await assert.rejects(failure, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.doesNotMatch(error.message, /--limit \(/);
    return true;
  });
});

test("an unattended first startup succeeds when both limits are given, even as unlimited", async () => {
  const { terminal } = scripted([], false);
  expect(
    await resolve({
      flags: { limit: "10GiB", mailAccountDefault: "unlimited" },
      firstStartup: true,
      terminal,
    }),
  ).toEqual({ limitBytes: 10n * GiB, mailAccountDefaultBytes: null });
});

test("an unattended rerun on an existing Instance needs no limits", async () => {
  const { terminal, questions } = scripted([], false);
  expect(await resolve({ flags: {}, firstStartup: false, terminal })).toEqual({});
  expect(questions).toEqual([]);
});

test("a rerun on an existing Instance does not ask", async () => {
  const { terminal, questions } = scripted([]);
  expect(await resolve({ flags: {}, firstStartup: false, terminal })).toEqual({});
  expect(questions).toEqual([]);
});

test("flags still apply when the Instance already exists", async () => {
  const { terminal } = scripted([]);
  expect(
    await resolve({ flags: { mailAccountDefault: "1GiB" }, firstStartup: false, terminal }),
  ).toEqual({ mailAccountDefaultBytes: GiB });
});

test("a malformed flag fails instead of prompting", async () => {
  const { terminal, questions } = scripted([]);
  await assert.rejects(
    resolve({ flags: { limit: "plenty" }, firstStartup: true, terminal }),
    /--limit must be a size/,
  );
  await assert.rejects(
    resolve({ flags: { limit: "9223372036854775808" }, firstStartup: true, terminal }),
    /--limit/,
  );
  expect(questions).toEqual([]);
});

test("seed flags are read with the Storage Quota CLI's option names", async () => {
  expect(
    await Effect.runPromise(
      parseStorageFlags(["--limit", "unlimited", "--mail-account-default=1GiB"]),
    ),
  ).toEqual({ limit: "unlimited", mailAccountDefault: "1GiB" });
  expect(await Effect.runPromise(parseStorageFlags([]))).toEqual({});
  await assert.rejects(
    Effect.runPromise(parseStorageFlags(["--limits", "1"])),
    /Unknown or malformed option/,
  );
});

const withEnvironment = (env: Record<string, string>) =>
  Effect.runPromise(
    seedStorageSettings.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))),
  );

test("the seed reads its limits from the environment, where empty means unset", async () => {
  expect(
    await withEnvironment({
      HAKU_SEED_STORAGE_LIMIT: "10GiB",
      HAKU_SEED_MAIL_ACCOUNT_STORAGE_DEFAULT: "unlimited",
    }),
  ).toEqual({ limit: "10GiB", mailAccountDefault: "unlimited" });
  expect(
    await withEnvironment({
      HAKU_SEED_STORAGE_LIMIT: "",
      HAKU_SEED_MAIL_ACCOUNT_STORAGE_DEFAULT: "  ",
    }),
  ).toEqual({ limit: undefined, mailAccountDefault: undefined });
  expect(await withEnvironment({})).toEqual({ limit: undefined, mailAccountDefault: undefined });
});
