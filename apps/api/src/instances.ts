/** Lists, creates, reads, updates and deletes Instances for a caller. */

import { InstanceDomainsChanged } from "@haku/contract/instances";
import type { listQuery } from "@haku/contract/lists";
import { managementApi } from "@haku/contract/management-api";
import { Conflict, NotFound } from "@haku/contract/problems";
import { DomainId, InstanceId, type OrganizationId } from "@haku/id";
import { and, asc, eq, gt } from "drizzle-orm";
import { Effect, type Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { ownedByCaller } from "./caller";
import { callCompute, type ComputeConfig, computeErrors } from "./compute";
import { Registry } from "./database";
import {
  domainAlreadyAdmitted,
  domainStatus,
  insertRecordChecks,
  normalizeDomain,
  requestComputeRecordChecks,
} from "./domains";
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
  testSendResults,
} from "./schema";
import { instanceQuota, readStorageUsage } from "./storage-quotas";

const defaultsMissing = () =>
  new Conflict({
    detail: "Default Storage Quotas must be configured before creating an Instance",
  });

/** Refuses a Domain name in a payload's `domain`. */
export const invalidDomain = (message: string) =>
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
          primaryDomainStatus: domainStatus,
        })
        .from(instances)
        .innerJoin(domainClaims, eq(instances.primaryDomainId, domainClaims.id))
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
                status: row.primaryDomainStatus,
              },
            })),
          ),
        ),
    keyOf: ({ id }) => id,
  });
});

/**
 * Has Compute check a new Instance's first Domain, before anything is written. `insertInstance`
 * takes the result.
 */
export const prepareInstance = Effect.fn("prepareInstance")(function* (
  config: ComputeConfig,
  rawDomain: string,
) {
  const registry = yield* Registry;
  const random = yield* SecureRandom.SecureRandom;
  const domain = normalizeDomain(rawDomain);
  yield* ensureDomainNotAdmitted(registry, domain);

  const id = yield* Effect.sync(InstanceId.make);
  const domainId = yield* Effect.sync(DomainId.make);
  const token = yield* random.uuidV4();
  const { records } = yield* requestComputeRecordChecks(config, { instanceId: id, domain }, token);
  return { id, domainId, domain, token, records };
});

/**
 * Writes a prepared Instance with its first Domain (pending and primary) and the deployment's
 * default Storage Quotas, all or nothing, in the caller's transaction when it has one.
 */
export const insertInstance = Effect.fn("insertInstance")(function* (
  organizationId: OrganizationId,
  { id, domainId, domain, token, records }: Effect.Success<ReturnType<typeof prepareInstance>>,
) {
  const registry = yield* Registry;
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      const defaults = yield* readDefaultStorageQuotas(transaction);
      yield* ensureDomainNotAdmitted(transaction, domain);
      yield* transaction.insert(instances).values({
        id,
        organizationId,
        primaryDomainId: domainId,
        storageLimitBytes: defaults.instanceLimitBytes,
        mailAccountStorageDefaultBytes: defaults.mailAccountDefaultBytes,
      });
      yield* transaction.insert(domainClaims).values({
        id: domainId,
        domain,
        instanceId: id,
        token,
      });
      yield* insertRecordChecks(transaction, { instanceId: id, domain }, records);
    }),
  );
  return {
    id,
    organizationId,
    primaryDomain: { id: domainId, name: domain, status: "pending" as const },
  };
});

/**
 * Creates an Instance with its first Domain (pending and primary) and the deployment's default
 * Storage Quotas. Creates both or neither.
 */
export const createInstance = Effect.fn("createInstance")(function* (
  config: ComputeConfig,
  organizationId: OrganizationId,
  domain: string,
) {
  yield* readOrganization(organizationId);
  yield* readDefaultStorageQuotas(yield* Registry);
  return yield* insertInstance(organizationId, yield* prepareInstance(config, domain));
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
      primaryDomainStatus: domainStatus,
    })
    .from(instances)
    .innerJoin(domainClaims, eq(instances.primaryDomainId, domainClaims.id))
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
      status: found.primaryDomainStatus,
    },
    storageQuota: instanceQuota(found, usageBytes),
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
          status: domainStatus,
        })
        .from(domainClaims)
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
          status: targetDomain.status,
        },
      };
    }),
  );
});

/** What the caller of a deletion knows about the Instance. */
type InstanceDeletion = {
  readonly confirm: string;
  readonly expectedDomainIds?: readonly DomainId[];
};

/** Deletes the Instance and every row that refers to it, or nothing. */
const forgetInstance = Effect.fn("forgetInstance")(function* (id: InstanceId) {
  const registry = yield* Registry;
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // Jobs refer to Test Sends, and a Worker finishing a Job adds its completed Job, so Jobs
      // go before both. Mail Accounts, their limits and Domains go with the Instance.
      for (const table of [jobs, completedJobs, testSendResults, instanceOutboxFlags, domains]) {
        yield* transaction.delete(table).where(eq(table.instanceId, id));
      }
      yield* transaction.delete(instances).where(eq(instances.id, id));
    }),
  );
});

/**
 * Stops an Instance's routing, which starts its deletion, or changes nothing: it fails unless the
 * Instance has exactly the expected Domains, when any are given, and `confirm` names the primary one.
 */
const stopRouting = Effect.fn("stopRouting")(function* (
  id: InstanceId,
  { confirm, expectedDomainIds }: InstanceDeletion,
) {
  const registry = yield* Registry;
  const ownership = yield* ownedByCaller(instances.organizationId);
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // Adding or deleting a Domain, or making one primary, takes this lock too, so what is checked
      // here holds until the commit. Foreign keys do not wait for it: a Mail Account and a Sending
      // Activation lock the Instance and the route in opposite orders, and could deadlock with it.
      const [found] = yield* transaction
        .select({ primaryDomainId: instances.primaryDomainId })
        .from(instances)
        .where(and(eq(instances.id, id), ownership))
        .for("no key update");
      if (found === undefined) {
        return yield* new NotFound();
      }
      // The claims, not the routes: they include Pending Domains, and a deletion that failed
      // halfway leaves them as they were.
      const current = yield* transaction
        .select({ id: domainClaims.id, name: domainClaims.domain })
        .from(domainClaims)
        .where(eq(domainClaims.instanceId, id));
      if (expectedDomainIds !== undefined) {
        const expected = new Set(expectedDomainIds);
        if (
          expected.size !== current.length ||
          !current.every((domain) => expected.has(domain.id))
        ) {
          return yield* new InstanceDomainsChanged();
        }
      }
      const primary = current.find((domain) => domain.id === found.primaryDomainId);
      if (normalizeDomain(confirm) !== primary?.name) {
        return yield* wrongConfirmation();
      }
      yield* transaction.delete(domains).where(eq(domains.instanceId, id));
    }),
  );
});

/**
 * Deletes an Instance with its Domains, Mail Accounts and mail, if `confirm` names its Primary
 * Domain and `expectedDomainIds`, when given, are all its Domains. Routing stops first, so no mail
 * arrives or leaves while Compute deletes the data. The Instance and its Domains stay until Compute
 * is done: a deletion that failed can then be found, confirmed and repeated, and every step can run
 * again.
 */
export const deleteInstance = Effect.fn("deleteInstance")(function* (
  config: ComputeConfig,
  id: InstanceId,
  deletion: InstanceDeletion,
) {
  yield* stopRouting(id, deletion);
  yield* callCompute(config, {
    path: "/internal/instances/delete",
    body: { instance_id: id },
  }).pipe(
    Effect.catchTag("ComputeRefused", (refusal) =>
      Effect.fail(refusal.status === 412 ? admittedDuringDeletion() : refusal),
    ),
  );
  yield* forgetInstance(id);
});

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
            ComputeUnavailable: computeErrors.ComputeUnavailable,
            InvalidComputeResponse: computeErrors.InvalidComputeResponse,
            EffectDrizzleQueryError: operationFailed,
            SqlError: operationFailed,
          }),
        ),
      )
      .handle("read", ({ params }) =>
        readInstance(config, params.instanceId).pipe(
          Effect.catchTags({ ...computeErrors, EffectDrizzleQueryError: operationFailed }),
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
        deleteInstance(config, params.instanceId, query).pipe(
          Effect.catchTags({
            ComputeUnavailable: computeErrors.ComputeUnavailable,
            ComputeRefused: computeErrors.ComputeRefused,
            EffectDrizzleQueryError: operationFailed,
            SqlError: operationFailed,
          }),
        ),
      ),
  );
}
