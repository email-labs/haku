/**
 * Gives each Server Command arguments it refuses. The registry URL answers nothing, so a refusal
 * that needed PostgreSQL would fail with another error.
 */

import { expect, test } from "bun:test";
import { InstanceId } from "@haku/id";
import { ConfigProvider, Effect } from "effect";

import { InvalidArguments, parseArguments } from "../src/command";
import { dkimCommand } from "../src/dkim";
import { domainCommand } from "../src/domain";
import { sendingCommand } from "../src/sending";
import { setupCommand } from "../src/setup-command";
import { setupLinkCommand } from "../src/setup-link-command";
import { signInLinkCommand } from "../src/sign-in-link-command";
import { storageQuotaCommand } from "../src/storage-quota-command";
import { expectFailure, runHaku } from "./haku";

const instance = InstanceId.make();
const environment = { HAKU_REGISTRY_URL: "postgres://haku@127.0.0.1:1/haku" };
const unknownOption = "Unknown or malformed option";
const invalidInstance = "--instance must be an Instance ID";
const domainAction = "The action must be claim or check";
const dkimAction =
  "The action must be one of status, stage, activate, discard, revoke, mark-removed or mode";
const dkimTarget = "--instance and --domain are required";
const dkimMode = "mode needs --mode provider or --mode haku";
const storageQuotaUsage = "Use read or set with --instance <id>";
const invalidLimit = "Limits must be byte counts or unlimited";
const sendingUsage = "Usage: sending status | sending queue | sending inspect <id> | sending test";

const onInstance = ["--instance", instance];
const target = [...onInstance, "--domain", "example.test"];

/** Checks each refusal's error in this process, which spares a startup per case. */
function refuses(
  name: string,
  command: (args: readonly string[]) => Effect.Effect<void, { message: string }>,
  refusals: readonly (readonly [args: readonly string[], message: string])[],
) {
  for (const [args, message] of refusals) {
    const line = [name, ...args].join(" ").replaceAll(instance, "<id>");
    test(`haku ${line} is refused: ${message}`, async () => {
      const failure = await Effect.runPromise(
        command(args).pipe(
          Effect.flip,
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: environment }))),
        ),
      );
      expect(failure).toBeInstanceOf(InvalidArguments);
      expect(failure.message).toBe(message);
    });
  }
}

refuses("domain", domainCommand, [
  [["claim", "--unknown"], unknownOption],
  [["claim", "--instance"], unknownOption],
  [target, domainAction],
  [["remove", ...target], domainAction],
  [["claim", "check", ...target], domainAction],
  [["claim", "--domain", "example.test"], invalidInstance],
  [["check", "--instance", "nope", "--domain", "example.test"], invalidInstance],
  [["claim", ...onInstance], "--domain must be provided"],
  [["claim", ...onInstance, "--domain", ""], "--domain must be provided"],
]);

refuses("dkim", dkimCommand, [
  [["status", "--unknown"], unknownOption],
  [["status", "--force=yes"], unknownOption],
  [target, dkimAction],
  [["toString", ...target], dkimAction],
  [["status", ...onInstance], dkimTarget],
  [["status", "--domain", "example.test"], dkimTarget],
  [["activate", ...target], "activate needs --selector"],
  [["mode", ...target], dkimMode],
  [["mode", ...target, "--mode", "other"], dkimMode],
  [["status", "--instance", "nope", "--domain", "example.test"], invalidInstance],
  [["status", ...onInstance, "--domain", "a b"], "--domain must be a domain name"],
]);

refuses("storage-quota", storageQuotaCommand, [
  [["read", "--unknown"], unknownOption],
  [onInstance, storageQuotaUsage],
  [["reset", ...onInstance], storageQuotaUsage],
  [["read", "set", ...onInstance], storageQuotaUsage],
  [["read"], storageQuotaUsage],
  [["read", "--instance", "nope"], invalidInstance],
  [["set", ...onInstance, "--limit", "10GiB"], invalidLimit],
  [["set", ...onInstance, "--mail-account-default", "-1"], unknownOption],
  [["read", ...onInstance, "--limit", "1"], "Limit flags require set"],
  [
    ["set", ...onInstance, "--address", "a@b.test", "--mail-account-default=1"],
    "--mail-account-default applies to the Instance",
  ],
]);

refuses("setup", setupCommand, [
  [["--unknown"], unknownOption],
  [["extra"], unknownOption],
]);

refuses("setup-link", setupLinkCommand, [[["extra"], "Usage: haku setup-link"]]);

refuses("sign-in-link", signInLinkCommand, [
  [[], "Usage: haku sign-in-link <email>"],
  [["a@b.test", "extra"], "Usage: haku sign-in-link <email>"],
]);

refuses("sending", sendingCommand, [
  [[], sendingUsage],
  [["pause"], sendingUsage],
  [["status", "extra"], sendingUsage],
  [["queue", "extra"], sendingUsage],
  [["inspect"], sendingUsage],
]);

for (const [args, message] of [
  [["domain", "claim", "--secret-looking=value"], unknownOption],
  [["dkim", "status", "--instance", "secret-looking", "--domain", "a.test"], invalidInstance],
  [["sending", "secret-looking"], sendingUsage],
] as const) {
  test(`haku ${args.join(" ")} exits with 1 and logs only the refusal`, async () => {
    const result = await runHaku(args, "http://127.0.0.1:1", environment);
    expectFailure(result, message);
    expect(result.stderr).not.toContain("secret-looking");
    expect(result.stderr.trimEnd().split("\n")).toHaveLength(1);
  });
}

test("options are read in either form, and positionals only where a command takes them", async () => {
  const options = { limit: { type: "string" }, force: { type: "boolean" } } as const;
  for (const args of [
    ["set", "--limit=1", "--force"],
    ["set", "--limit", "1", "--force"],
  ]) {
    const { values, positionals } = await Effect.runPromise(
      parseArguments({ args, allowPositionals: true, options }),
    );
    expect({ ...values }).toEqual({ limit: "1", force: true });
    expect(positionals).toEqual(["set"]);
  }
  const failure = await Effect.runPromise(
    Effect.flip(parseArguments({ args: ["set", "--limit=1"], options })),
  );
  expect(failure.message).toBe(unknownOption);
});
