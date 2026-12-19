/** Provisions a local instance, its route, its Storage Quota limits and a mail account. */

import { DomainId, InstanceId, MailAccountId, OrganizationId } from "@haku/id";
import { and, eq } from "drizzle-orm";
import { Data, Effect, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { runCommand } from "./command";
import { registryUrl, seedConfig, seedStorageSettings } from "./config";
import { Registry, registryLayer } from "./database";
import { domainClaims, domains, instances, mailAccounts, organizations } from "./schema";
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
        const [existing] = yield* transaction
          .select({ id: instances.id, primaryDomainId: instances.primaryDomainId })
          .from(instances)
          .where(eq(instances.id, instanceId));
        if (existing === undefined) {
          const organizationId = yield* Effect.sync(OrganizationId.make);
          yield* transaction
            .insert(organizations)
            .values({ id: organizationId, name: "Seed", slug: organizationId });
          yield* transaction.insert(instances).values({ id: instanceId, organizationId });
        }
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
        const domainId = yield* Effect.sync(DomainId.make);
        yield* transaction
          .insert(domainClaims)
          .values({ id: domainId, domain, instanceId, token: crypto.randomUUID() })
          .onConflictDoNothing({ target: [domainClaims.domain, domainClaims.instanceId] });
        if (existing?.primaryDomainId == null) {
          const [claim] = yield* transaction
            .select({ id: domainClaims.id })
            .from(domainClaims)
            .where(and(eq(domainClaims.domain, domain), eq(domainClaims.instanceId, instanceId)));
          if (claim !== undefined) {
            yield* transaction
              .update(instances)
              .set({ primaryDomainId: claim.id })
              .where(eq(instances.id, instanceId));
          }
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
  return yield* HttpClientResponse.schemaBodyJson(
    Schema.Struct({ created: Schema.Boolean, id: MailAccountId.schema }),
  )(response).pipe(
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
    const canonicalAddress = `${configuration.address.slice(0, separator)}@${domain}`;
    yield* Registry.use((registry) =>
      registry
        .insert(mailAccounts)
        .values({ id: result.id, instanceId, address: canonicalAddress, domain })
        .onConflictDoNothing({ target: [mailAccounts.instanceId, mailAccounts.address] }),
    ).pipe(
      Effect.mapError(
        (cause) =>
          new RegistryWriteFailed({ message: "Could not index the seed mail account", cause }),
      ),
      Effect.provide(registryLayer(url)),
    );
    yield* Effect.logInfo(
      result.created ? "Created the seed mail account" : "Seed mail account already exists",
    );
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);
