/** Promise client for the billing integration to set an Instance's plan limit. */

import { Effect, Redacted, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import {
  BillingAuthorization,
  billingStorageQuotaApi,
  billingStorageQuotaRequest,
} from "./billing-storage-quotas-contract";
import { storageQuotaUpdated } from "./storage-quotas-contract";

type BillingRequest = typeof billingStorageQuotaRequest.Type;

/** Creates a client that authenticates with the billing secret. */
export function billingStorageQuotaClient(origin: URL, token: string) {
  const authorize = HttpApiMiddleware.layerClientSecurity(
    BillingAuthorization,
    "bearer",
    Effect.succeed(Redacted.make(token)),
  );

  function send(payload: BillingRequest) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(billingStorageQuotaApi, { baseUrl: origin });
        const response = yield* client.billingStorageQuotas.manage({ payload });
        return yield* Schema.decodeUnknownEffect(storageQuotaUpdated)(response);
      }).pipe(
        Effect.timeout("30 seconds"),
        Effect.provide(authorize),
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provide(FetchHttpClient.layer),
      ),
    );
  }

  return {
    /** Sets the plan's Instance limit, where null is unlimited, and marks it billing-managed. */
    setPlanLimit: (instanceId: string, limitBytes: string | null) =>
      send({ action: "setPlanLimit", instanceId, limitBytes }),
    /** Hands the Instance limit back to Users, keeping its current value. */
    releasePlanLimit: (instanceId: string) => send({ action: "releasePlanLimit", instanceId }),
  };
}
