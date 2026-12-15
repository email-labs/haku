/** Lets the billing integration set an Instance limit and its billing-managed marker together. */

import {
  BillingAuthorization,
  billingStorageQuotaApi,
  billingStorageQuotaRequest,
} from "@haku/sdk/billing-storage-quotas-contract";
import { eq } from "drizzle-orm";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { Registry } from "./database";
import { instances } from "./schema";
import { constantTimeEqual } from "./authorization";
import { storageQuotaOperationFailed } from "./storage-quotas";

type BillingRequest = typeof billingStorageQuotaRequest.Type;

const execute = Effect.fn("executeBillingStorageQuotaRequest")(function* (request: BillingRequest) {
  const registry = yield* Registry;
  const updated = yield* registry
    .update(instances)
    .set(
      request.action === "setPlanLimit"
        ? {
            storageLimitBytes: request.limitBytes === null ? null : BigInt(request.limitBytes),
            storageLimitBillingManaged: true,
          }
        : { storageLimitBillingManaged: false },
    )
    .where(eq(instances.id, request.instanceId))
    .returning({ id: instances.id });
  if (updated.length === 0) {
    return yield* new HttpApiError.NotFound();
  }
  return { updated: true } as const;
});

/** Implements the billing endpoint. */
export const billingStorageQuotaHandlers = HttpApiBuilder.group(
  billingStorageQuotaApi,
  "billingStorageQuotas",
  (handlers) =>
    handlers.handle("manage", ({ payload }) =>
      execute(payload).pipe(
        Effect.catchTags({
          EffectDrizzleQueryError: () => storageQuotaOperationFailed,
        }),
      ),
    ),
);

/** Accepts only the billing secret. Without one configured, every request is refused. */
export const authorizeBilling = (secret: Option.Option<Redacted.Redacted<string>>) =>
  Layer.succeed(BillingAuthorization, {
    bearer: (response, { credential }) =>
      Option.isSome(secret) &&
      constantTimeEqual(Redacted.value(credential), Redacted.value(secret.value))
        ? response
        : Effect.fail(new HttpApiError.Unauthorized()),
  });
