/** Provisions a local instance with its owners, route and mail account, and the default limits. */

import { DomainId, InstanceId, MailAccountId, MembershipId, OrganizationId } from "@haku/id";
import { eq } from "drizzle-orm";
import { Data, Effect, Layer, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { runCommand } from "./command";
import { registryUrl, seedConfig, seedStorageSettings } from "./config";
import { Registry, registryLayer } from "./database";
import {
  deploymentSettings,
  domainClaims,
  domains,
  instances,
  mailAccounts,
  memberships,
  organizations,
  users,
} from "./schema";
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
  const random = yield* SecureRandom.SecureRandom;
  yield* registry
    .transaction((transaction) =>
      Effect.gen(function* () {
        const [existing] = yield* transaction
          .select({ id: instances.id })
          .from(instances)
          .where(eq(instances.id, instanceId));
        const domainId = yield* Effect.sync(DomainId.make);
        const token = yield* random.uuidV4();
        if (existing === undefined) {
          const organizationId = yield* Effect.sync(OrganizationId.make);
          yield* transaction
            .insert(organizations)
            .values({ id: organizationId, name: "Seed", slug: organizationId });
          yield* transaction
            .insert(instances)
            .values({ id: instanceId, organizationId, primaryDomainId: domainId });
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
        yield* transaction
          .insert(domainClaims)
          .values({ id: domainId, domain, instanceId, token })
          .onConflictDoNothing({ target: [domainClaims.domain, domainClaims.instanceId] });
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

/** Makes every Administrator an owner of the seed Instance's Organization, as in any other. */
const addAdministrators = Effect.fn("addAdministrators")(function* (instanceId: InstanceId) {
  const registry = yield* Registry;
  const missing = yield* registry
    .select({ organizationId: instances.organizationId, userId: users.id })
    .from(instances)
    .innerJoin(users, eq(users.isAdministrator, true))
    .where(eq(instances.id, instanceId));
  for (const owner of missing) {
    const id = yield* Effect.sync(MembershipId.make);
    yield* registry
      .insert(memberships)
      .values({ ...owner, id, role: "owner" })
      .onConflictDoNothing({ target: [memberships.userId, memberships.organizationId] });
  }
});

/** Saves the given limits as the deployment's default Storage Quotas and keeps the others. */
const saveDefaultStorageQuotas = Effect.fn("saveDefaultStorageQuotas")(function* ({
  limitBytes,
  mailAccountDefaultBytes,
}: StorageSettings) {
  const registry = yield* Registry;
  const given = {
    ...(limitBytes === undefined ? {} : { defaultInstanceStorageLimitBytes: limitBytes }),
    ...(mailAccountDefaultBytes === undefined
      ? {}
      : { defaultMailAccountStorageDefaultBytes: mailAccountDefaultBytes }),
  };
  if (limitBytes !== undefined && mailAccountDefaultBytes !== undefined) {
    const defaults = { ...given, defaultStorageQuotasConfigured: true };
    yield* registry
      .insert(deploymentSettings)
      .values(defaults)
      .onConflictDoUpdate({ target: deploymentSettings.singleton, set: defaults });
    return;
  }
  if (Object.keys(given).length === 0) return;
  const updated = yield* registry
    .update(deploymentSettings)
    .set(given)
    .where(eq(deploymentSettings.defaultStorageQuotasConfigured, true))
    .returning({ singleton: deploymentSettings.singleton });
  if (updated.length === 0) {
    // One default alone would leave the other unlimited without anyone choosing that.
    yield* Effect.logWarning(
      "The deployment has no default Storage Quotas, and saving them needs both limits",
    );
  }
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
      yield* Effect.all([addAdministrators(instanceId), saveDefaultStorageQuotas(storage)]).pipe(
        Effect.mapError(
          (cause) =>
            new RegistryWriteFailed({
              message: "Could not write the seed owners and default Storage Quotas",
              cause,
            }),
        ),
      );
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
  }).pipe(Effect.provide(Layer.merge(FetchHttpClient.layer, SecureRandom.layerWebCrypto))),
);
