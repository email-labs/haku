/** Reads and updates Storage Quota settings through the management API SDK. */

import { parseArgs } from "node:util";
import { storageQuotaEffects } from "@haku/sdk/storage-quotas-effect";
import { storageBytes } from "@haku/contract/storage-quotas";
import { Data, Effect, Schema } from "effect";

import { runCommand } from "./command";
import { controlPlaneSecretSetting, storageApiUrl } from "./config";

class InvalidArguments extends Data.TaggedError("InvalidArguments")<{ message: string }> {}

const limit = (value: string | undefined) => {
  if (value === undefined || value === "unlimited") {
    return Effect.succeed(value === undefined ? undefined : null);
  }
  return Schema.decodeUnknownEffect(storageBytes)(value).pipe(
    Effect.mapError(
      () => new InvalidArguments({ message: "Limits must be byte counts or unlimited" }),
    ),
  );
};

const parseCommand = Effect.fn("parseStorageQuotaCommand")(function* (args: readonly string[]) {
  const { values, positionals } = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: true,
        options: {
          instance: { type: "string" },
          address: { type: "string" },
          limit: { type: "string" },
          "mail-account-default": { type: "string" },
        },
      }),
    catch: () => new InvalidArguments({ message: "Unknown or malformed option" }),
  });
  const [action] = positionals;
  const { instance, address } = values;
  if (
    positionals.length !== 1 ||
    (action !== "read" && action !== "set") ||
    instance === undefined
  ) {
    return yield* new InvalidArguments({ message: "Use read or set with --instance <uuid>" });
  }
  const limitBytes = yield* limit(values.limit);
  const mailAccountDefaultBytes = yield* limit(values["mail-account-default"]);
  if (action === "read" && (limitBytes !== undefined || mailAccountDefaultBytes !== undefined)) {
    return yield* new InvalidArguments({ message: "Limit flags require set" });
  }
  if (address !== undefined && mailAccountDefaultBytes !== undefined) {
    return yield* new InvalidArguments({
      message: "--mail-account-default applies to the Instance",
    });
  }
  return { action, instance, address, limitBytes, mailAccountDefaultBytes };
});

await runCommand(
  Effect.gen(function* () {
    const { action, instance, address, limitBytes, mailAccountDefaultBytes } = yield* parseCommand(
      process.argv.slice(2),
    );
    const url = yield* storageApiUrl;
    const secret = yield* controlPlaneSecretSetting;
    const sdk = storageQuotaEffects(url, secret);

    const operation = Effect.gen(function* () {
      if (action === "read") {
        return yield* address === undefined
          ? sdk.readInstance(instance)
          : sdk.readMailAccount(instance, address);
      }
      if (address === undefined) {
        return yield* sdk.updateInstance(instance, {
          ...(limitBytes === undefined ? {} : { limitBytes }),
          ...(mailAccountDefaultBytes === undefined ? {} : { mailAccountDefaultBytes }),
        });
      }
      if (limitBytes === undefined) {
        return yield* new InvalidArguments({ message: "Mail Account updates require --limit" });
      }
      return yield* sdk.updateMailAccount(instance, address, limitBytes);
    });
    const result = yield* operation;
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }),
);
