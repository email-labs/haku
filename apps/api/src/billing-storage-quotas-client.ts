/** Promise client for the billing integration to set an Instance's plan limit. */

import type { InstanceId } from "@haku/id";
import { runAsPromise } from "@haku/sdk/errors";
import { managementTransport } from "@haku/sdk/management-transport";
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
        const client = yield* HttpApiClient.make(billingStorageQuotaApi, {
          baseUrl: origin,
          transformClient: managementTransport,
        });
        return yield* client.billingStorageQuotas.manage({ payload });
      }).pipe(Effect.provide(authorize), Effect.provide(FetchHttpClient.layer)),
    );
  }

  return {
    /** Sets the plan's Instance limit, where null is unlimited, and marks it billing-managed. */
    setPlanLimit: (instanceId: InstanceId, limitBytes: string | null) =>
      send({ action: "setPlanLimit", instanceId, limitBytes }),
    /** Hands the Instance limit back to Users, keeping its current value. */
    releasePlanLimit: (instanceId: InstanceId) => send({ action: "releasePlanLimit", instanceId }),
  };
}
