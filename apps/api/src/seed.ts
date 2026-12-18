/** Provisions a local instance, its route, its Storage Quota limits and a mail account. */

import { InstanceId } from "@haku/id";
import { eq } from "drizzle-orm";
import { Data, Effect, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { runCommand } from "./command";
import { registryUrl, seedConfig, seedStorageSettings } from "./config";
import { Registry, registryLayer } from "./database";
import { domains, instances } from "./schema";
import {
  parseStorageFlags,
  processTerminal,
  resolveStorageSetup,
  type StorageSettings,
} from "./storage-quota-setup";

class DomainOwnedByAnotherInstance extends Data.TaggedError("DomainOwnedByAnotherInstance")<{
  message: string;
}> {}

class RegistryWriteFailed extends Data.TaggedError("RegistryWriteFailed")<{
  message: string;
  cause?: unknown;
}> {}

class ComputeRequestFailed extends Data.TaggedError("ComputeRequestFailed")<{
  message: string;
  cause?: unknown;
}> {}

const domainOwners = Schema.Array(
  Schema.Struct({
    instanceId: InstanceId.schema,
  }),
);

const instanceExists = Effect.fn("instanceExists")(function* (instanceId: InstanceId) {
  const registry = yield* Registry;
  const rows = yield* registry
    .select({ id: instances.id })
    .from(instances)
    .where(eq(instances.id, instanceId))
    .pipe(
      Effect.mapError(
        (cause) => new RegistryWriteFailed({ message: "Could not read the seed instance", cause }),
      ),
    );
  return rows.length > 0;
});

const registerDomain = Effect.fn("registerDomain")(function* (
  instanceId: InstanceId,
  domain: string,
  storage: StorageSettings,
) {
  const registry = yield* Registry;
  yield* registry
    .transaction((transaction) =>
      Effect.gen(function* () {
        yield* transaction.insert(instances).values({ id: instanceId }).onConflictDoNothing();
        if (Object.keys(storage).length > 0) {
          yield* transaction
            .update(instances)
            .set({
              ...(storage.limitBytes === undefined
                ? {}
                : { storageLimitBytes: storage.limitBytes }),
              ...(storage.mailAccountDefaultBytes === undefined
                ? {}
                : { mailAccountStorageDefaultBytes: storage.mailAccountDefaultBytes }),
            })
            .where(eq(instances.id, instanceId));
        }
        yield* transaction
          .insert(domains)
          .values({ name: domain, instanceId })
          .onConflictDoNothing();

        const rows = yield* transaction
          .select({ instanceId: domains.instanceId })
          .from(domains)
          .where(eq(domains.name, domain));
        const [owner] = yield* Schema.decodeUnknownEffect(domainOwners)(rows);

        if (owner?.instanceId !== instanceId) {
          return yield* new DomainOwnedByAnotherInstance({
            message: "The seed domain already belongs to another instance",
          });
        }
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof DomainOwnedByAnotherInstance
          ? cause
          : new RegistryWriteFailed({
              message: "Could not write the seed instance and domain",
              cause,
            }),
      ),
    );
});

const createMailAccount = Effect.fn("createMailAccount")(function* (
  instanceId: InstanceId,
  configuration: Effect.Success<typeof seedConfig>,
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/mail-accounts", configuration.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(configuration.secret),
    HttpClientRequest.bodyJson({
      instance_id: instanceId,
      address: configuration.address,
      password: Redacted.value(configuration.password),
    }),
    Effect.mapError(
      (cause) =>
        new ComputeRequestFailed({ message: "Could not encode the Compute request", cause }),
    ),
  );
  const response = yield* client.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.timeout("30 seconds"),
    Effect.mapError(
      (cause) => new ComputeRequestFailed({ message: "Could not reach the Compute API", cause }),
    ),
  );

  if (response.status !== 200 && response.status !== 201) {
    return yield* new ComputeRequestFailed({
      message: `Compute rejected mail account creation (HTTP ${response.status})`,
    });
  }
  return yield* HttpClientResponse.schemaBodyJson(Schema.Struct({ created: Schema.Boolean }))(
    response,
  ).pipe(
    Effect.mapError(
      (cause) => new ComputeRequestFailed({ message: "Invalid Compute API response", cause }),
    ),
  );
});

await runCommand(
  Effect.gen(function* () {
    const configuration = yield* seedConfig;
    const url = yield* registryUrl;
    const separator = configuration.address.lastIndexOf("@");
    const domain = configuration.address.slice(separator + 1).toLowerCase();

    const instanceId = configuration.instanceId;
    const environment = yield* seedStorageSettings;
    const given = yield* parseStorageFlags(process.argv.slice(2));
    const flags = {
      limit: given.limit ?? environment.limit,
      mailAccountDefault: given.mailAccountDefault ?? environment.mailAccountDefault,
    };

    yield* Effect.gen(function* () {
      const storage = yield* resolveStorageSetup({
        flags,
        firstStartup: !(yield* instanceExists(instanceId)),
        terminal: processTerminal,
      });
      yield* registerDomain(instanceId, domain, storage);
    }).pipe(Effect.provide(registryLayer(url)));

    const result = yield* createMailAccount(instanceId, configuration);
    yield* Effect.logInfo(
      result.created ? "Created the seed mail account" : "Seed mail account already exists",
    );
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);
