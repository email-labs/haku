/** Manages registry Storage Quota settings and reports usage from Compute. */

import { mailAccountAddress } from "@haku/contract/mail-accounts";
import { NotFound } from "@haku/contract/problems";
import { managementApi } from "@haku/contract/management-api";
import {
  BillingManaged,
  instanceStorageQuotaUpdate,
  storageBytes,
} from "@haku/contract/storage-quotas";
import type { InstanceId, MailAccountId } from "@haku/id";
import { and, eq, type SQL } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { canonicalizeAddress } from "./addresses";
import { ownedByCaller, readInstanceWhere } from "./caller";
import { askCompute, type ComputeConfig, computeErrors, missingOnCompute } from "./compute";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { instances, mailAccounts, mailAccountStorageLimits } from "./schema";

/** A refusal in the form the `ProblemDetails` middleware gives a request that fails decoding. */
const invalidRequest = (path: readonly string[], message: string) =>
  new HttpApiError.BadRequestProblem({
    detail: "Request validation failed",
    errors: [{ path, message }],
  });

/** Reads current storage usage in bytes from Compute for an Instance or one Mail Account. */
export const readStorageUsage = (config: ComputeConfig, instanceId: InstanceId, address?: string) =>
  askCompute(
    config,
    { path: "/internal/storage-usage", body: { instance_id: instanceId, address } },
    Schema.Struct({ usage_bytes: storageBytes }),
  ).pipe(
    Effect.catchTag("ComputeRefused", missingOnCompute),
    Effect.map(({ usage_bytes: usage }) => usage),
  );

/** Combines an Instance's usage with its limits. */
export const instanceQuota = (
  settings: Pick<
    typeof instances.$inferSelect,
    "storageLimitBytes" | "mailAccountStorageDefaultBytes" | "storageLimitBillingManaged"
  >,
  usageBytes: string,
) => ({
  limitBytes: settings.storageLimitBytes?.toString() ?? null,
  mailAccountDefaultBytes: settings.mailAccountStorageDefaultBytes?.toString() ?? null,
  billingManaged: settings.storageLimitBillingManaged,
  usageBytes,
});

const readInstance = Effect.fn("readInstanceStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  ownership: SQL,
) {
  const settings = yield* readInstanceWhere(instanceId, ownership);
  const usageBytes = yield* readStorageUsage(config, instanceId);
  return instanceQuota(settings, usageBytes);
});

const updateInstance = Effect.fn("updateInstanceStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  settings: typeof instanceStorageQuotaUpdate.Type,
  ownership: SQL,
) {
  const registry = yield* Registry;
  const { limitBytes, mailAccountDefaultBytes } = settings;
  if (limitBytes === undefined && mailAccountDefaultBytes === undefined) {
    return yield* invalidRequest(["payload"], "Expected limitBytes or mailAccountDefaultBytes");
  }
  const current = yield* readInstanceWhere(instanceId, ownership);
  if (limitBytes !== undefined && current.storageLimitBillingManaged) {
    return yield* new BillingManaged();
  }
  const usageBytes = yield* readStorageUsage(config, instanceId);
  const owner = and(eq(instances.id, instanceId), ownership);
  const writable =
    limitBytes === undefined ? owner : and(owner, eq(instances.storageLimitBillingManaged, false));
  const [updated] = yield* registry
    .update(instances)
    .set({
      ...(limitBytes === undefined
        ? {}
        : { storageLimitBytes: limitBytes === null ? null : BigInt(limitBytes) }),
      ...(mailAccountDefaultBytes === undefined
        ? {}
        : {
            mailAccountStorageDefaultBytes:
              mailAccountDefaultBytes === null ? null : BigInt(mailAccountDefaultBytes),
          }),
    })
    .where(writable)
    .returning();
  if (updated === undefined) {
    yield* readInstanceWhere(instanceId, ownership);
    return yield* new BillingManaged();
  }
  return instanceQuota(updated, usageBytes);
});

const mailAccountSettings = Effect.fn("mailAccountStorageQuota")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
  ownership: SQL,
) {
  const registry = yield* Registry;
  const [settings] = yield* registry
    .select({
      instanceId: mailAccounts.instanceId,
      address: mailAccounts.address,
      defaultBytes: instances.mailAccountStorageDefaultBytes,
      override: mailAccountStorageLimits.bytes,
    })
    .from(mailAccounts)
    .innerJoin(instances, eq(mailAccounts.instanceId, instances.id))
    .leftJoin(mailAccountStorageLimits, eq(mailAccountStorageLimits.mailAccountId, mailAccounts.id))
    .where(and(eq(mailAccounts.id, mailAccountId), ownership));
  if (settings === undefined) {
    return yield* new NotFound();
  }
  const usageBytes = yield* readStorageUsage(config, settings.instanceId, settings.address);
  return { usageBytes, settings };
});

const mailAccountIdByAddress = Effect.fn("mailAccountIdByAddress")(function* (
  instanceId: InstanceId,
  requestedAddress: string,
) {
  const registry = yield* Registry;
  const validated = yield* Schema.decodeUnknownEffect(mailAccountAddress)(requestedAddress).pipe(
    Effect.mapError(() => invalidRequest(["params", "address"], "Expected an email address")),
  );
  const { address } = canonicalizeAddress(validated);
  const [found] = yield* registry
    .select({ id: mailAccounts.id })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.instanceId, instanceId), eq(mailAccounts.address, address)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  return found.id;
});

/** Combines a Mail Account's usage and override with its Instance's default. */
export const mailAccountQuota = (
  usageBytes: string,
  defaultBytes: bigint | null,
  limitBytes: string | null,
) => ({
  limitBytes,
  effectiveLimitBytes: limitBytes ?? defaultBytes?.toString() ?? null,
  usageBytes,
});

const readMailAccount = Effect.fn("readMailAccountStorageQuota")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
  ownership: SQL,
) {
  const { usageBytes, settings } = yield* mailAccountSettings(config, mailAccountId, ownership);
  return mailAccountQuota(usageBytes, settings.defaultBytes, settings.override?.toString() ?? null);
});

const updateMailAccount = Effect.fn("updateMailAccountStorageQuota")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
  limitBytes: string | null,
  ownership: SQL,
) {
  const { usageBytes, settings } = yield* mailAccountSettings(config, mailAccountId, ownership);
  const registry = yield* Registry;
  if (limitBytes === null) {
    yield* registry
      .delete(mailAccountStorageLimits)
      .where(eq(mailAccountStorageLimits.mailAccountId, mailAccountId));
  } else {
    const bytes = BigInt(limitBytes);
    yield* registry
      .insert(mailAccountStorageLimits)
      .values({ mailAccountId, bytes })
      .onConflictDoUpdate({
        target: mailAccountStorageLimits.mailAccountId,
        set: { bytes },
      });
  }
  return mailAccountQuota(usageBytes, settings.defaultBytes, limitBytes);
});

const managementErrors = { ...computeErrors, EffectDrizzleQueryError: operationFailed };

/**
 * Reads and updates Storage Quota settings using the Registry and Compute. Every operation takes
 * the condition an Instance's Organization must meet, and is `NotFound` where it does not hold.
 */
export function storageQuotas(config: ComputeConfig) {
  return {
    /** Reports Instance usage, its limit and the Mail Account default. */
    readInstance: (id: InstanceId, ownership: SQL) =>
      readInstance(config, id, ownership).pipe(Effect.catchTags(managementErrors)),
    /** Updates only the supplied Instance settings. */
    updateInstance: (
      id: InstanceId,
      settings: typeof instanceStorageQuotaUpdate.Type,
      ownership: SQL,
    ) => updateInstance(config, id, settings, ownership).pipe(Effect.catchTags(managementErrors)),
    /** Reports Mail Account usage, its override and its effective limit. */
    readMailAccount: (id: MailAccountId, ownership: SQL) =>
      readMailAccount(config, id, ownership).pipe(Effect.catchTags(managementErrors)),
    /** Sets a Mail Account override. Null restores the Instance default. */
    updateMailAccount: (id: MailAccountId, limitBytes: string | null, ownership: SQL) =>
      updateMailAccount(config, id, limitBytes, ownership).pipe(Effect.catchTags(managementErrors)),
    /** Reports Mail Account usage and limits by Instance and address, for the Server Command. */
    readMailAccountByAddress: (id: InstanceId, address: string, ownership: SQL) =>
      mailAccountIdByAddress(id, address).pipe(
        Effect.flatMap((mailAccountId) => readMailAccount(config, mailAccountId, ownership)),
        Effect.catchTags(managementErrors),
      ),
    /** Updates a Mail Account override by Instance and address, for the Server Command. */
    updateMailAccountByAddress: (
      id: InstanceId,
      address: string,
      limitBytes: string | null,
      ownership: SQL,
    ) =>
      mailAccountIdByAddress(id, address).pipe(
        Effect.flatMap((mailAccountId) =>
          updateMailAccount(config, mailAccountId, limitBytes, ownership),
        ),
        Effect.catchTags(managementErrors),
      ),
  };
}

/** Implements the Storage Quota management endpoints. */
export function storageQuotaHandlers(config: ComputeConfig) {
  const quotas = storageQuotas(config);
  const owned = () => ownedByCaller(instances.organizationId);
  return HttpApiBuilder.group(managementApi, "storageQuotas", (handlers) =>
    handlers
      .handle("readInstance", ({ params }) =>
        owned().pipe(
          Effect.flatMap((ownership) => quotas.readInstance(params.instanceId, ownership)),
        ),
      )
      .handle("updateInstance", ({ params, payload }) =>
        owned().pipe(
          Effect.flatMap((ownership) =>
            quotas.updateInstance(params.instanceId, payload, ownership),
          ),
        ),
      )
      .handle("readMailAccount", ({ params }) =>
        owned().pipe(
          Effect.flatMap((ownership) => quotas.readMailAccount(params.mailAccountId, ownership)),
        ),
      )
      .handle("updateMailAccount", ({ params, payload }) =>
        owned().pipe(
          Effect.flatMap((ownership) =>
            quotas.updateMailAccount(params.mailAccountId, payload.limitBytes, ownership),
          ),
        ),
      ),
  );
}
