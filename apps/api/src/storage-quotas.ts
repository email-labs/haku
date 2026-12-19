/** Manages registry Storage Quota settings and reports usage from Compute. */

import { NotFound, ServerError, Unavailable } from "@haku/contract/problems";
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
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { ownedByCaller } from "./caller";
import { controlPlaneConfig, emailAddress } from "./config";
import { Registry } from "./database";
import { instances, mailAccounts, mailAccountStorageLimits } from "./schema";

type ComputeConfig = Effect.Success<typeof controlPlaneConfig>;

/** A refusal in the form the `ProblemDetails` middleware gives a request that fails decoding. */
const invalidRequest = (path: readonly string[], message: string) =>
  new HttpApiError.BadRequestProblem({
    detail: "Request validation failed",
    errors: [{ path, message }],
  });

/** Reads current storage usage in bytes from Compute for an Instance or one Mail Account. */
export const readStorageUsage = Effect.fn("readStorageUsage")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  address?: string,
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/storage-usage", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({ instance_id: instanceId, address }),
  );
  const response = yield* client
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
    );
  if (response.status === 404) {
    return yield* new NotFound();
  }
  if (response.status !== 200) {
    yield* Effect.logWarning("Compute refused to report Storage Quota usage").pipe(
      Effect.annotateLogs({
        event: "storage_usage_unavailable",
        status: response.status,
      }),
    );
    return yield* new Unavailable();
  }
  const usage = yield* HttpClientResponse.schemaBodyJson(
    Schema.Struct({ usage_bytes: storageBytes }),
  )(response);
  return usage.usage_bytes;
});

const readSettings = Effect.fn("readStorageQuotaSettings")(function* (
  instanceId: InstanceId,
  scope?: SQL,
) {
  const registry = yield* Registry;
  const [settings] = yield* registry
    .select()
    .from(instances)
    .where(and(eq(instances.id, instanceId), scope));
  if (settings === undefined) {
    return yield* new NotFound();
  }
  return settings;
});

const instanceQuota = (settings: typeof instances.$inferSelect, usageBytes: string) => ({
  limitBytes: settings.storageLimitBytes?.toString() ?? null,
  mailAccountDefaultBytes: settings.mailAccountStorageDefaultBytes?.toString() ?? null,
  billingManaged: settings.storageLimitBillingManaged,
  usageBytes,
});

const readInstance = Effect.fn("readInstanceStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  scope?: SQL,
) {
  const settings = yield* readSettings(instanceId, scope);
  const usageBytes = yield* readStorageUsage(config, instanceId);
  return instanceQuota(settings, usageBytes);
});

const updateInstance = Effect.fn("updateInstanceStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  settings: typeof instanceStorageQuotaUpdate.Type,
  scope?: SQL,
) {
  const registry = yield* Registry;
  const { limitBytes, mailAccountDefaultBytes } = settings;
  if (limitBytes === undefined && mailAccountDefaultBytes === undefined) {
    return yield* invalidRequest(["payload"], "Expected limitBytes or mailAccountDefaultBytes");
  }
  const current = yield* readSettings(instanceId, scope);
  if (limitBytes !== undefined && current.storageLimitBillingManaged) {
    return yield* new BillingManaged();
  }
  const usageBytes = yield* readStorageUsage(config, instanceId);
  const owner = and(eq(instances.id, instanceId), scope);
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
    yield* readSettings(instanceId, scope);
    return yield* new BillingManaged();
  }
  return instanceQuota(updated, usageBytes);
});

const mailAccountSettings = Effect.fn("mailAccountStorageQuota")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
  scope?: SQL,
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
    .where(and(eq(mailAccounts.id, mailAccountId), scope));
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
  const validated = yield* Schema.decodeUnknownEffect(emailAddress)(requestedAddress).pipe(
    Effect.mapError(() => invalidRequest(["params", "address"], "Expected an email address")),
  );
  const separator = validated.lastIndexOf("@") + 1;
  const address = validated.slice(0, separator) + validated.slice(separator).toLowerCase();
  const [found] = yield* registry
    .select({ id: mailAccounts.id })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.instanceId, instanceId), eq(mailAccounts.address, address)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  return found.id;
});

const mailAccountQuota = (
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
  scope?: SQL,
) {
  const { usageBytes, settings } = yield* mailAccountSettings(config, mailAccountId, scope);
  return mailAccountQuota(usageBytes, settings.defaultBytes, settings.override?.toString() ?? null);
});

const updateMailAccount = Effect.fn("updateMailAccountStorageQuota")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
  limitBytes: string | null,
  scope?: SQL,
) {
  const { usageBytes, settings } = yield* mailAccountSettings(config, mailAccountId, scope);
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

const managementErrors = {
  EffectDrizzleQueryError: storageQuotaOperationFailed,
  HttpClientError: computeUnavailable,
  HttpBodyError: storageQuotaOperationFailed,
  SchemaError: storageQuotaOperationFailed,
  TimeoutError: computeUnavailable,
};

/** Reads and updates Storage Quota settings using the Registry and Compute. */
export function storageQuotas(config: ComputeConfig) {
  return {
    /** Reports Instance usage, its limit and the Mail Account default. */
    readInstance: (id: InstanceId, scope?: SQL) =>
      readInstance(config, id, scope).pipe(Effect.catchTags(managementErrors)),
    /** Updates only the supplied Instance settings. */
    updateInstance: (
      id: InstanceId,
      settings: typeof instanceStorageQuotaUpdate.Type,
      scope?: SQL,
    ) => updateInstance(config, id, settings, scope).pipe(Effect.catchTags(managementErrors)),
    /** Reports Mail Account usage, its override and its effective limit. */
    readMailAccount: (id: MailAccountId, scope?: SQL) =>
      readMailAccount(config, id, scope).pipe(Effect.catchTags(managementErrors)),
    /** Sets a Mail Account override. Null restores the Instance default. */
    updateMailAccount: (id: MailAccountId, limitBytes: string | null, scope?: SQL) =>
      updateMailAccount(config, id, limitBytes, scope).pipe(Effect.catchTags(managementErrors)),
    /** Reports Mail Account usage and limits by Instance and address, for the Server Command. */
    readMailAccountByAddress: (id: InstanceId, address: string) =>
      mailAccountIdByAddress(id, address).pipe(
        Effect.flatMap((mailAccountId) => readMailAccount(config, mailAccountId)),
        Effect.catchTags(managementErrors),
      ),
    /** Updates a Mail Account override by Instance and address, for the Server Command. */
    updateMailAccountByAddress: (id: InstanceId, address: string, limitBytes: string | null) =>
      mailAccountIdByAddress(id, address).pipe(
        Effect.flatMap((mailAccountId) => updateMailAccount(config, mailAccountId, limitBytes)),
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
        owned().pipe(Effect.flatMap((scope) => quotas.readInstance(params.instanceId, scope))),
      )
      .handle("updateInstance", ({ params, payload }) =>
        owned().pipe(
          Effect.flatMap((scope) => quotas.updateInstance(params.instanceId, payload, scope)),
        ),
      )
      .handle("readMailAccount", ({ params }) =>
        owned().pipe(
          Effect.flatMap((scope) => quotas.readMailAccount(params.mailAccountId, scope)),
        ),
      )
      .handle("updateMailAccount", ({ params, payload }) =>
        owned().pipe(
          Effect.flatMap((scope) =>
            quotas.updateMailAccount(params.mailAccountId, payload.limitBytes, scope),
          ),
        ),
      ),
  );
}

/**
 * Logs and reports an unexpected Storage Quota failure without exposing its cause.
 * Only the failure's tag is logged: drizzle's messages carry query text and parameters.
 */
export function storageQuotaOperationFailed(failure: { readonly _tag: string }) {
  return Effect.logError("Storage Quota operation failed").pipe(
    Effect.annotateLogs({ event: "storage_quota_operation_failed", failure: failure._tag }),
    Effect.andThen(Effect.fail(new ServerError())),
  );
}

/** Logs that Compute could not report usage in time, and reports the API as unavailable. */
function computeUnavailable(failure: { readonly _tag: string }) {
  return Effect.logWarning("Compute did not report Storage Quota usage").pipe(
    Effect.annotateLogs({ event: "storage_usage_unavailable", failure: failure._tag }),
    Effect.andThen(Effect.fail(new Unavailable())),
  );
}
