/** Reads and updates Storage Quota settings using the Registry and Compute. */

import { storageBytes } from "@haku/contract/storage-quotas";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";

import { everyOrganization } from "./caller";
import { decodeArgument, decodeInstanceOption, InvalidArguments, parseArguments } from "./command";
import { controlPlaneConfig, registryUrl } from "./config";
import { registryLayer } from "./database";
import { storageQuotas } from "./storage-quotas";

const limit = (value: string | undefined) => {
  if (value === undefined || value === "unlimited") {
    return Effect.succeed(value === undefined ? undefined : null);
  }
  return decodeArgument(storageBytes, value, "Limits must be byte counts or unlimited");
};

const parseCommand = Effect.fn("parseStorageQuotaCommand")(function* (args: readonly string[]) {
  const { values, positionals } = yield* parseArguments({
    args,
    allowPositionals: true,
    options: {
      instance: { type: "string" },
      address: { type: "string" },
      limit: { type: "string" },
      "mail-account-default": { type: "string" },
    },
  });
  const [action] = positionals;
  const { instance, address } = values;
  if (
    positionals.length !== 1 ||
    (action !== "read" && action !== "set") ||
    instance === undefined
  ) {
    return yield* new InvalidArguments({ message: "Use read or set with --instance <id>" });
  }
  const id = yield* decodeInstanceOption(instance);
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
  return { action, instance: id, address, limitBytes, mailAccountDefaultBytes };
});

/**
 * The `haku storage-quota` Server Command, which reads or sets the Storage Quota of an Instance or a
 * Mail Account and prints it as JSON. Shell access to the container authorizes it.
 */
export const storageQuotaCommand = (argv: readonly string[]) =>
  Effect.gen(function* () {
    const { action, instance, address, limitBytes, mailAccountDefaultBytes } =
      yield* parseCommand(argv);
    const url = yield* registryUrl;
    const quotas = storageQuotas(yield* controlPlaneConfig);

    const operation = Effect.gen(function* () {
      if (action === "read") {
        return yield* address === undefined
          ? quotas.readInstance(instance, everyOrganization)
          : quotas.readMailAccountByAddress(instance, address, everyOrganization);
      }
      if (address === undefined) {
        return yield* quotas.updateInstance(
          instance,
          {
            ...(limitBytes === undefined ? {} : { limitBytes }),
            ...(mailAccountDefaultBytes === undefined ? {} : { mailAccountDefaultBytes }),
          },
          everyOrganization,
        );
      }
      if (limitBytes === undefined) {
        return yield* new InvalidArguments({ message: "Mail Account updates require --limit" });
      }
      return yield* quotas.updateMailAccountByAddress(
        instance,
        address,
        limitBytes,
        everyOrganization,
      );
    });
    const result = yield* operation.pipe(Effect.provide(registryLayer(url)));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }).pipe(Effect.provide(FetchHttpClient.layer));
