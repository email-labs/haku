/** Promise client for the billing integration to set an Instance's plan limit. */

import { runAsPromise } from "@haku/sdk/errors";
import { Effect, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import {
  BillingAuthorization,
  billingStorageQuotaApi,
  billingStorageQuotaRequest,
} from "./billing-storage-quotas-contract";

type BillingRequest = typeof billingStorageQuotaRequest.Type;

/** Creates a client that authenticates with the billing secret. Its errors are `@haku/sdk/errors`. */
export function billingStorageQuotaClient(origin: URL, token: string) {
  const authorize = HttpApiMiddleware.layerClientSecurity(
    BillingAuthorization,
    "bearer",
    Effect.succeed(Redacted.make(token)),
  );

  function send(payload: BillingRequest) {
    return runAsPromise(
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(billingStorageQuotaApi, { baseUrl: origin });
        return yield* client.billingStorageQuotas.manage({ payload });
      }).pipe(
        Effect.timeout("30 seconds"),
        Effect.provide(authorize),
        // Refusing redirects keeps the bearer token from being replayed to another origin.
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
