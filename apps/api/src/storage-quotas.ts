/** Manages registry Storage Quota settings and reports usage from Compute. */

import {
  BillingManaged,
  instanceStorageQuotaUpdate,
  storageBytes,
  storageQuotaApi,
  storageQuotaRequest,
} from "@haku/sdk/storage-quotas-contract";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { controlPlaneConfig, emailAddress } from "./config";
import { Registry } from "./database";
import { instances, mailAccountStorageLimits } from "./schema";

type StorageQuotaRequest = typeof storageQuotaRequest.Type;
type ComputeConfig = Effect.Success<typeof controlPlaneConfig>;

const readUsage = Effect.fn("readStorageUsage")(function* (
  config: ComputeConfig,
  instanceId: string,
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
    return yield* new HttpApiError.NotFound();
  }
  if (response.status !== 200) {
    return yield* new HttpApiError.ServiceUnavailable();
  }
  const usage = yield* HttpClientResponse.schemaBodyJson(
    Schema.Struct({ usage_bytes: storageBytes }),
  )(response);
  return usage.usage_bytes;
});

const readSettings = Effect.fn("readStorageQuotaSettings")(function* (instanceId: string) {
  const registry = yield* Registry;
  const [settings] = yield* registry.select().from(instances).where(eq(instances.id, instanceId));
  if (settings === undefined) {
    return yield* new HttpApiError.NotFound();
  }
  return settings;
});

const updateInstance = Effect.fn("updateInstanceStorageQuota")(function* (
  instanceId: string,
  settings: typeof instanceStorageQuotaUpdate.Type,
) {
  const registry = yield* Registry;
  const { limitBytes, mailAccountDefaultBytes } = settings;
  if (limitBytes === undefined && mailAccountDefaultBytes === undefined) {
    return yield* HttpApiError.BadRequest.singleton;
  }
  const owner = eq(instances.id, instanceId);
  const writable =
    limitBytes === undefined ? owner : and(owner, eq(instances.storageLimitBillingManaged, false));
  const updated = yield* registry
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
    .returning({ id: instances.id });
  if (updated.length === 0) {
    yield* readSettings(instanceId);
    return yield* new BillingManaged({
      message: "The billing plan manages this Instance storage limit",
    });
  }
  return { updated: true } as const;
});

const mailAccountSettings = Effect.fn("mailAccountStorageQuota")(function* (
  config: ComputeConfig,
  request: Extract<StorageQuotaRequest, { action: "readMailAccount" | "updateMailAccount" }>,
) {
  const registry = yield* Registry;
  const validated = yield* Schema.decodeUnknownEffect(emailAddress)(request.address).pipe(
    Effect.mapError(() => HttpApiError.BadRequest.singleton),
  );
  const separator = validated.lastIndexOf("@") + 1;
  const address = validated.slice(0, separator) + validated.slice(separator).toLowerCase();
  const instanceId = request.instanceId;
  const usageBytes = yield* readUsage(config, instanceId, address);

  if (request.action === "updateMailAccount") {
    yield* updateMailAccount(instanceId, address, request.limitBytes);
    return { updated: true } as const;
  }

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
    return yield* new HttpApiError.NotFound();
  }
  return {
    limitBytes: settings.override?.toString() ?? null,
    effectiveLimitBytes: (settings.override ?? settings.defaultBytes)?.toString() ?? null,
    usageBytes,
  };
});

const updateMailAccount = Effect.fn("updateMailAccountStorageQuota")(function* (
  instanceId: string,
  address: string,
  limitBytes: string | null,
) {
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
});

const execute = Effect.fn("executeStorageQuotaRequest")(function* (
  config: ComputeConfig,
  request: StorageQuotaRequest,
) {
  switch (request.action) {
    case "readInstance": {
      const settings = yield* readSettings(request.instanceId);
      const usageBytes = yield* readUsage(config, request.instanceId);
      return {
        limitBytes: settings.storageLimitBytes?.toString() ?? null,
        mailAccountDefaultBytes: settings.mailAccountStorageDefaultBytes?.toString() ?? null,
        billingManaged: settings.storageLimitBillingManaged,
        usageBytes,
      };
    }
    case "updateInstance":
      return yield* updateInstance(request.instanceId, request.settings);
    case "readMailAccount":
    case "updateMailAccount":
      return yield* mailAccountSettings(config, request);
  }
});

/** Implements the Storage Quota management endpoint. */
export const storageQuotaHandlers = (config: ComputeConfig) =>
  HttpApiBuilder.group(storageQuotaApi, "storageQuotas", (handlers) =>
    handlers.handle("manage", ({ payload }) =>
      execute(config, payload).pipe(
        Effect.catchTags({
          EffectDrizzleQueryError: () => storageQuotaOperationFailed,
          HttpClientError: () => storageQuotaOperationFailed,
          HttpBodyError: () => storageQuotaOperationFailed,
          SchemaError: () => storageQuotaOperationFailed,
          TimeoutError: () => Effect.fail(new HttpApiError.ServiceUnavailable()),
        }),
      ),
    ),
  );

/** Logs and reports an unexpected Storage Quota failure without exposing its cause. */
export const storageQuotaOperationFailed = Effect.logError("Storage Quota operation failed").pipe(
  Effect.andThen(Effect.fail(new HttpApiError.InternalServerError())),
);
