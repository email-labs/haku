/** Manages registry Storage Quota settings and reports usage from Compute. */

import { NotFound, ServerError, Unavailable } from "@haku/contract/problems";
import { managementApi } from "@haku/contract/management-api";
import {
  BillingManaged,
  instanceStorageQuotaUpdate,
  storageBytes,
} from "@haku/contract/storage-quotas";
import type { InstanceId } from "@haku/id";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { controlPlaneConfig, emailAddress } from "./config";
import { Registry } from "./database";
import { instances, mailAccountStorageLimits } from "./schema";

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

const readSettings = Effect.fn("readStorageQuotaSettings")(function* (instanceId: InstanceId) {
  const registry = yield* Registry;
  const [settings] = yield* registry.select().from(instances).where(eq(instances.id, instanceId));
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
) {
  const settings = yield* readSettings(instanceId);
  const usageBytes = yield* readStorageUsage(config, instanceId);
  return instanceQuota(settings, usageBytes);
});

const updateInstance = Effect.fn("updateInstanceStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  settings: typeof instanceStorageQuotaUpdate.Type,
) {
  const registry = yield* Registry;
  const { limitBytes, mailAccountDefaultBytes } = settings;
  if (limitBytes === undefined && mailAccountDefaultBytes === undefined) {
    return yield* invalidRequest(["payload"], "Expected limitBytes or mailAccountDefaultBytes");
  }
  const current = yield* readSettings(instanceId);
  if (limitBytes !== undefined && current.storageLimitBillingManaged) {
    return yield* new BillingManaged();
  }
  const usageBytes = yield* readStorageUsage(config, instanceId);
  const owner = eq(instances.id, instanceId);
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
    yield* readSettings(instanceId);
    return yield* new BillingManaged();
  }
  return instanceQuota(updated, usageBytes);
});

const mailAccountSettings = Effect.fn("mailAccountStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  requestedAddress: string,
) {
  const registry = yield* Registry;
  const validated = yield* Schema.decodeUnknownEffect(emailAddress)(requestedAddress).pipe(
    Effect.mapError(() => invalidRequest(["params", "address"], "Expected an email address")),
  );
  const separator = validated.lastIndexOf("@") + 1;
  const address = validated.slice(0, separator) + validated.slice(separator).toLowerCase();
  const usageBytes = yield* readStorageUsage(config, instanceId, address);

  const [settings] = yield* registry
    .select({
      defaultBytes: instances.mailAccountStorageDefaultBytes,
      override: mailAccountStorageLimits.bytes,
    })
    .from(instances)
    .leftJoin(
      mailAccountStorageLimits,
      and(
        eq(mailAccountStorageLimits.instanceId, instances.id),
        eq(mailAccountStorageLimits.address, address),
      ),
    )
    .where(eq(instances.id, instanceId));
  if (settings === undefined) {
    return yield* new NotFound();
  }
  return { address, usageBytes, settings };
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
  instanceId: InstanceId,
  requestedAddress: string,
) {
  const { usageBytes, settings } = yield* mailAccountSettings(config, instanceId, requestedAddress);
  return mailAccountQuota(usageBytes, settings.defaultBytes, settings.override?.toString() ?? null);
});

const updateMailAccount = Effect.fn("updateMailAccountStorageQuota")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  requestedAddress: string,
  limitBytes: string | null,
) {
  const { address, usageBytes, settings } = yield* mailAccountSettings(
    config,
    instanceId,
    requestedAddress,
  );
  const registry = yield* Registry;
  if (limitBytes === null) {
    yield* registry
      .delete(mailAccountStorageLimits)
      .where(
        and(
          eq(mailAccountStorageLimits.instanceId, instanceId),
          eq(mailAccountStorageLimits.address, address),
        ),
      );
  } else {
    const bytes = BigInt(limitBytes);
    yield* registry
      .insert(mailAccountStorageLimits)
      .values({ instanceId, address, bytes })
      .onConflictDoUpdate({
        target: [mailAccountStorageLimits.instanceId, mailAccountStorageLimits.address],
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
    readInstance: (id: InstanceId) =>
      readInstance(config, id).pipe(Effect.catchTags(managementErrors)),
    /** Updates only the supplied Instance settings. */
    updateInstance: (id: InstanceId, settings: typeof instanceStorageQuotaUpdate.Type) =>
      updateInstance(config, id, settings).pipe(Effect.catchTags(managementErrors)),
    /** Reports Mail Account usage, its override and its effective limit. */
    readMailAccount: (id: InstanceId, address: string) =>
      readMailAccount(config, id, address).pipe(Effect.catchTags(managementErrors)),
    /** Sets a Mail Account override. Null restores the Instance default. */
    updateMailAccount: (id: InstanceId, address: string, limitBytes: string | null) =>
      updateMailAccount(config, id, address, limitBytes).pipe(Effect.catchTags(managementErrors)),
  };
}

/** Implements the Storage Quota management endpoints. */
export function storageQuotaHandlers(config: ComputeConfig) {
  const quotas = storageQuotas(config);
  return HttpApiBuilder.group(managementApi, "storageQuotas", (handlers) =>
    handlers
      .handle("readInstance", ({ params }) => quotas.readInstance(params.instanceId))
      .handle("updateInstance", ({ params, payload }) =>
        quotas.updateInstance(params.instanceId, payload),
      )
      .handle("readMailAccount", ({ params }) =>
        quotas.readMailAccount(params.instanceId, params.address),
      )
      .handle("updateMailAccount", ({ params, payload }) =>
        quotas.updateMailAccount(params.instanceId, params.address, payload.limitBytes),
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
