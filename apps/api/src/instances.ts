/** Lists, creates, reads, updates and deletes Instances for a caller. */

import type { listQuery } from "@haku/contract/lists";
import { managementApi } from "@haku/contract/management-api";
import { Conflict, NotFound, Unavailable } from "@haku/contract/problems";
import { DomainId, InstanceId, type OrganizationId } from "@haku/id";
import { and, asc, eq, gt } from "drizzle-orm";
import { Effect, type Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { ownedByCaller } from "./caller";
import type { controlPlaneConfig } from "./config";
import { Registry } from "./database";
import { normalizeDomain, requestComputeRecordChecks } from "./domains";
import { operationFailed } from "./failures";
import { page } from "./lists";
import { readOrganization } from "./organizations";
import {
  completedJobs,
  deploymentSettings,
  domainClaims,
  domains,
  instanceOutboxFlags,
  instances,
  jobs,
  recordChecks,
  testSendResults,
} from "./schema";
import { readStorageUsage } from "./storage-quotas";

type ComputeConfig = Effect.Success<typeof controlPlaneConfig>;

const defaultsMissing = () =>
  new Conflict({
    detail: "Default Storage Quotas must be configured before creating an Instance",
  });

const domainAlreadyAdmitted = () =>
  new Conflict({
    detail: "This Domain is already admitted to another Instance",
  });

const invalidDomain = (message: string) =>
  new HttpApiError.BadRequestProblem({
    detail: "Request validation failed",
    errors: [{ path: ["payload", "domain"], message }],
  });

const wrongConfirmation = () =>
  new HttpApiError.BadRequestProblem({
    detail: "Request validation failed",
    errors: [{ path: ["query", "confirm"], message: "Expected the Instance's Primary Domain" }],
  });

const admittedDuringDeletion = () =>
  new Conflict({
    detail: "A Domain was admitted to this Instance during its deletion. Repeat the deletion",
  });

const readDefaultStorageQuotas = Effect.fn("readDefaultStorageQuotas")(function* (
  registry: Pick<Effect.Success<typeof Registry>, "select">,
) {
  const [settings] = yield* registry
    .select({
      configured: deploymentSettings.defaultStorageQuotasConfigured,
      instanceLimitBytes: deploymentSettings.defaultInstanceStorageLimitBytes,
      mailAccountDefaultBytes: deploymentSettings.defaultMailAccountStorageDefaultBytes,
    })
    .from(deploymentSettings);
  if (settings?.configured !== true) {
    return yield* defaultsMissing();
  }
  return {
    instanceLimitBytes: settings.instanceLimitBytes,
    mailAccountDefaultBytes: settings.mailAccountDefaultBytes,
  };
});

const ensureDomainNotAdmitted = Effect.fn("ensureDomainNotAdmitted")(function* (
  registry: Pick<Effect.Success<typeof Registry>, "select">,
  domain: string,
) {
  const [admitted] = yield* registry
    .select({ name: domains.name })
    .from(domains)
    .where(eq(domains.name, domain));
  if (admitted !== undefined) {
    return yield* domainAlreadyAdmitted();
  }
});

/** Lists an Organization's Instances with each one's Primary Domain, oldest first. */
export const listInstances = Effect.fn("listInstances")(function* (
  organizationId: OrganizationId,
  query: Schema.Struct.Type<typeof listQuery>,
) {
  const registry = yield* Registry;
  yield* readOrganization(organizationId);
  return yield* page(query, {
    key: InstanceId.schema,
    read: (after, count) =>
      registry
        .select({
          id: instances.id,
          organizationId: instances.organizationId,
          primaryDomainId: domainClaims.id,
          primaryDomainName: domainClaims.domain,
          admittedDomain: domains.name,
        })
        .from(instances)
        .innerJoin(domainClaims, eq(instances.primaryDomainId, domainClaims.id))
        .leftJoin(
          domains,
          and(
            eq(domains.name, domainClaims.domain),
            eq(domains.instanceId, domainClaims.instanceId),
          ),
        )
        .where(
          and(
            eq(instances.organizationId, organizationId),
            after === undefined ? undefined : gt(instances.id, after),
          ),
        )
        .orderBy(asc(instances.id))
        .limit(count)
        .pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id,
              organizationId: row.organizationId,
              primaryDomain: {
                id: row.primaryDomainId,
                name: row.primaryDomainName,
                status: row.admittedDomain === null ? ("pending" as const) : ("admitted" as const),
              },
            })),
          ),
        ),
    keyOf: ({ id }) => id,
  });
});

/**
 * Creates an Instance with its first Domain (pending and primary) and the deployment's default
 * Storage Quotas. Creates both or neither.
 */
export const createInstance = Effect.fn("createInstance")(function* (
  config: ComputeConfig,
  organizationId: OrganizationId,
  rawDomain: string,
) {
  const registry = yield* Registry;
  const random = yield* SecureRandom.SecureRandom;
  yield* readOrganization(organizationId);
  yield* readDefaultStorageQuotas(registry);

  const domain = normalizeDomain(rawDomain);
  yield* ensureDomainNotAdmitted(registry, domain);

  const instanceId = yield* Effect.sync(InstanceId.make);
  const domainId = yield* Effect.sync(DomainId.make);
  const token = yield* random.uuidV4();
  const { records } = yield* requestComputeRecordChecks(config, { instanceId, domain }, token);

  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      const defaults = yield* readDefaultStorageQuotas(transaction);
      yield* ensureDomainNotAdmitted(transaction, domain);
      yield* transaction.insert(instances).values({
        id: instanceId,
        organizationId,
        storageLimitBytes: defaults.instanceLimitBytes,
        mailAccountStorageDefaultBytes: defaults.mailAccountDefaultBytes,
      });
      yield* transaction.insert(domainClaims).values({
        id: domainId,
        domain,
        instanceId,
        token,
      });
      yield* transaction
        .update(instances)
        .set({ primaryDomainId: domainId })
        .where(eq(instances.id, instanceId));
      yield* transaction.insert(recordChecks).values(
        records.map((record) => ({
          domain,
          instanceId,
          purpose: record.purpose,
          recordType: record.type,
          recordName: record.name,
          expectedValue: record.expected_value,
          foundValue: record.found_value,
          result: record.result,
        })),
      );
    }),
  );

  return {
    id: instanceId,
    organizationId,
    primaryDomain: {
      id: domainId,
      name: domain,
      status: "pending" as const,
    },
  };
});

/** Reads an Instance, its Primary Domain and its Storage Quota usage and limits. */
export const readInstance = Effect.fn("readInstance")(function* (
  config: ComputeConfig,
  id: InstanceId,
) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({
      id: instances.id,
      organizationId: instances.organizationId,
      storageLimitBytes: instances.storageLimitBytes,
      mailAccountStorageDefaultBytes: instances.mailAccountStorageDefaultBytes,
      storageLimitBillingManaged: instances.storageLimitBillingManaged,
      primaryDomainId: domainClaims.id,
      primaryDomainName: domainClaims.domain,
      admittedDomain: domains.name,
    })
    .from(instances)
    .innerJoin(domainClaims, eq(instances.primaryDomainId, domainClaims.id))
    .leftJoin(
      domains,
      and(eq(domains.name, domainClaims.domain), eq(domains.instanceId, domainClaims.instanceId)),
    )
    .where(and(eq(instances.id, id), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  const usageBytes = yield* readStorageUsage(config, id);
  return {
    id: found.id,
    organizationId: found.organizationId,
    primaryDomain: {
      id: found.primaryDomainId,
      name: found.primaryDomainName,
      status: found.admittedDomain === null ? ("pending" as const) : ("admitted" as const),
    },
    storageQuota: {
      limitBytes: found.storageLimitBytes?.toString() ?? null,
      mailAccountDefaultBytes: found.mailAccountStorageDefaultBytes?.toString() ?? null,
      usageBytes,
      billingManaged: found.storageLimitBillingManaged,
    },
  };
});

/** Makes another of the Instance's Domains its Primary Domain, or fails with `NotFound`. */
export const updateInstance = Effect.fn("updateInstance")(function* (
  id: InstanceId,
  primaryDomainId: DomainId,
) {
  const registry = yield* Registry;
  const ownership = yield* ownedByCaller(instances.organizationId);
  return yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // Deleting a Domain takes this lock too, so the new Primary Domain cannot vanish meanwhile.
      const [found] = yield* transaction
        .select({
          id: instances.id,
          organizationId: instances.organizationId,
        })
        .from(instances)
        .where(and(eq(instances.id, id), ownership))
        .for("no key update");
      if (found === undefined) {
        return yield* new NotFound();
      }
      const [targetDomain] = yield* transaction
        .select({
          id: domainClaims.id,
          name: domainClaims.domain,
          admittedDomain: domains.name,
        })
        .from(domainClaims)
        .leftJoin(
          domains,
          and(
            eq(domains.name, domainClaims.domain),
            eq(domains.instanceId, domainClaims.instanceId),
          ),
        )
        .where(and(eq(domainClaims.id, primaryDomainId), eq(domainClaims.instanceId, id)));
      if (targetDomain === undefined) {
        return yield* new NotFound();
      }
      yield* transaction
        .update(instances)
        .set({ primaryDomainId: targetDomain.id })
        .where(eq(instances.id, id));
      return {
        id: found.id,
        organizationId: found.organizationId,
        primaryDomain: {
          id: targetDomain.id,
          name: targetDomain.name,
          status:
            targetDomain.admittedDomain === null ? ("pending" as const) : ("admitted" as const),
        },
      };
    }),
  );
});

const deleteInstanceData = Effect.fn("deleteInstanceData")(function* (
  config: ComputeConfig,
  id: InstanceId,
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/instances/delete", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({ instance_id: id }),
  );
  const response = yield* client
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
    );
  if (response.status === 412) {
    return yield* admittedDuringDeletion();
  }
  if (response.status !== 204) {
    yield* Effect.logWarning("Compute did not delete the Instance's data").pipe(
      Effect.annotateLogs({
        event: "instance_data_deletion_unavailable",
        instance_id: id,
        status: response.status,
      }),
    );
    return yield* new Unavailable();
  }
});

/** Deletes the Instance and every row that refers to it, or nothing. */
const forgetInstance = Effect.fn("forgetInstance")(function* (id: InstanceId) {
  const registry = yield* Registry;
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // Jobs refer to Test Sends, and a Worker finishing a Job adds its completed Job, so Jobs
      // go before both. Mail Accounts, their limits and Domain claims go with the Instance.
      for (const table of [jobs, completedJobs, testSendResults, instanceOutboxFlags, domains]) {
        yield* transaction.delete(table).where(eq(table.instanceId, id));
      }
      yield* transaction.delete(instances).where(eq(instances.id, id));
    }),
  );
});

/**
 * Deletes an Instance with its Domains, Mail Accounts and mail, if `confirm` names its Primary
 * Domain. Routing stops first, so no mail arrives or leaves while Compute deletes the data. The
 * Instance and its Domain claims stay until Compute is done: a deletion that failed can then be
 * found, confirmed and repeated, and every step can run again.
 */
export const deleteInstance = Effect.fn("deleteInstance")(function* (
  config: ComputeConfig,
  id: InstanceId,
  confirm: string,
) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({ primaryDomain: domainClaims.domain })
    .from(instances)
    .innerJoin(domainClaims, eq(instances.primaryDomainId, domainClaims.id))
    .where(and(eq(instances.id, id), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  if (normalizeDomain(confirm) !== found.primaryDomain) {
    return yield* wrongConfirmation();
  }
  yield* registry.delete(domains).where(eq(domains.instanceId, id));
  yield* deleteInstanceData(config, id);
  yield* forgetInstance(id);
});

const computeUnavailable = (failure: { readonly _tag: string }) =>
  Effect.logWarning("Compute was unavailable during Instance operation").pipe(
    Effect.annotateLogs({ event: "instance_compute_unavailable", failure: failure._tag }),
    Effect.andThen(Effect.fail(new Unavailable())),
  );

/** Implements the Instances endpoints. */
export function instanceHandlers(config: ComputeConfig) {
  return HttpApiBuilder.group(managementApi, "instances", (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listInstances(params.organizationId, query).pipe(
          Effect.catchTag("EffectDrizzleQueryError", operationFailed),
        ),
      )
      .handle("create", ({ params, payload }) =>
        createInstance(config, params.organizationId, payload.domain).pipe(
          Effect.catchTags({
            InvalidDomainName: (failure) => Effect.fail(invalidDomain(failure.message)),
            ComputeUnavailable: computeUnavailable,
            InvalidComputeResponse: operationFailed,
            DomainOperationFailed: operationFailed,
            EffectDrizzleQueryError: operationFailed,
            SqlError: operationFailed,
          }),
        ),
      )
      .handle("read", ({ params }) =>
        readInstance(config, params.instanceId).pipe(
          Effect.catchTags({
            EffectDrizzleQueryError: operationFailed,
            HttpClientError: computeUnavailable,
            HttpBodyError: operationFailed,
            SchemaError: operationFailed,
            TimeoutError: computeUnavailable,
          }),
        ),
      )
      .handle("update", ({ params, payload }) =>
        updateInstance(params.instanceId, payload.primaryDomainId).pipe(
          Effect.catchTags({
            EffectDrizzleQueryError: operationFailed,
            SqlError: operationFailed,
          }),
        ),
      )
      .handle("delete", ({ params, query }) =>
        deleteInstance(config, params.instanceId, query.confirm).pipe(
          Effect.catchTags({
            EffectDrizzleQueryError: operationFailed,
            HttpClientError: computeUnavailable,
            HttpBodyError: operationFailed,
            SqlError: operationFailed,
            TimeoutError: computeUnavailable,
          }),
        ),
      ),
  );
}
