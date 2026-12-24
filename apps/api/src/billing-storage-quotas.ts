/** Serves the billing endpoint, which sets a plan's Instance limit or releases it to Users. */

import {
  BillingAuthorization,
  billingStorageQuotaApi,
  type billingStorageQuotaRequest,
} from "./billing-storage-quotas-contract";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { bearerCheck } from "./authorization";
import { operationFailed } from "./failures";
import { releasePlanLimit, setPlanLimit } from "./instance-storage-quota";

const execute = (request: typeof billingStorageQuotaRequest.Type) => {
  switch (request.action) {
    case "setPlanLimit":
      return setPlanLimit(request.instanceId, request.limitBytes);
    case "releasePlanLimit":
      return releasePlanLimit(request.instanceId);
  }
};

/** Implements the billing endpoint. */
export const billingStorageQuotaHandlers = HttpApiBuilder.group(
  billingStorageQuotaApi,
  "billingStorageQuotas",
  (handlers) =>
    handlers.handle("manage", ({ payload }) =>
      execute(payload).pipe(
        Effect.as({ updated: true } as const),
        Effect.catchTags({
          EffectDrizzleQueryError: operationFailed,
        }),
      ),
    ),
);

/** Accepts only the billing secret. Without one configured, every request is refused. */
export const authorizeBilling = (secret: Option.Option<Redacted.Redacted<string>>) =>
  Layer.succeed(BillingAuthorization, { bearer: bearerCheck(secret) });
