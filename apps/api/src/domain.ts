/** Claims a Domain for an Instance and checks its Required Records. */

import { parseArgs } from "node:util";
import { InstanceId } from "@haku/id";
import { Data, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";

import { controlPlaneConfig, registryUrl } from "./config";
import { registryLayer } from "./database";
import { Domains, domainsLayer, type RecordCheck } from "./domains";

class InvalidArguments extends Data.TaggedError("InvalidArguments")<{ message: string }> {}

const parseCommand = Effect.fn("parseDomainCommand")(function* (args: readonly string[]) {
  const parsed = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: true,
        strict: true,
        options: { instance: { type: "string" }, domain: { type: "string" } },
      }),
    catch: () => new InvalidArguments({ message: "Unknown or malformed option" }),
  });
  const [action] = parsed.positionals;
  if (parsed.positionals.length !== 1 || (action !== "claim" && action !== "check")) {
    return yield* new InvalidArguments({ message: "The action must be claim or check" });
  }
  const instanceId = yield* Schema.decodeUnknownEffect(InstanceId.schema)(
    parsed.values.instance,
  ).pipe(
    Effect.mapError(() => new InvalidArguments({ message: "--instance must be an Instance ID" })),
  );
  const domain = yield* Schema.decodeUnknownEffect(Schema.NonEmptyString)(
    parsed.values.domain,
  ).pipe(Effect.mapError(() => new InvalidArguments({ message: "--domain must be provided" })));
  return { action, target: { instanceId, domain } };
});

const formatRecordCheck = (record: RecordCheck) => ({
  purpose: record.purpose,
  type: record.type,
  name: record.name,
  expected_value: record.expectedValue,
  found_value: record.foundValue,
  result: record.result,
});

/**
 * The `haku domain` Server Command, which claims or checks a Domain and prints its Record Checks as
 * JSON. Shell access to the container authorizes it.
 */
export const domainCommand = (argv: readonly string[]) =>
  Effect.gen(function* () {
    const { action, target } = yield* parseCommand(argv);
    const url = yield* registryUrl;
    const config = yield* controlPlaneConfig;
    const outcome = yield* Domains.use((domains) =>
      action === "claim" ? domains.claim(target) : domains.check(target),
    ).pipe(
      Effect.provide(
        domainsLayer(config).pipe(
          Layer.provide(
            Layer.mergeAll(registryLayer(url), FetchHttpClient.layer, SecureRandom.layerWebCrypto),
          ),
        ),
      ),
    );
    process.stdout.write(`${JSON.stringify(outcome.records.map(formatRecordCheck), null, 2)}\n`);
  });
