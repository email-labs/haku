/** Promise client for the billing integration to set an Instance's plan limit. */

import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import {
  BillingAuthorization,
  billingStorageQuotaApi,
  billingStorageQuotaRequest,
} from "./billing-storage-quotas-contract";
import { runAsPromise } from "./errors";
import { overManagementTransport } from "./management-transport";
import type { StorageQuotaUpdated } from "./storage-quotas";
import { storageQuotaUpdated } from "@haku/contract/storage-quotas";

type BillingRequest = typeof billingStorageQuotaRequest.Type;

/** Creates a client that authenticates with the billing secret. Its errors are in `./errors`. */
export function billingStorageQuotaClient(origin: URL, token: string) {
  const authorize: Layer.Layer<HttpApiMiddleware.ForClient<BillingAuthorization>> =
    HttpApiMiddleware.layerClientSecurity(
      BillingAuthorization,
      "bearer",
      Effect.succeed(Redacted.make(token)),
    );

  function send(payload: BillingRequest): Promise<StorageQuotaUpdated> {
    return runAsPromise(
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(billingStorageQuotaApi, { baseUrl: origin });
        const response = yield* client.billingStorageQuotas.manage({ payload });
        return yield* Schema.decodeUnknownEffect(storageQuotaUpdated)(response);
      }).pipe((call) => overManagementTransport(call, authorize)),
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
