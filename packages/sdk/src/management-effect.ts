/** Effect client derived from the grouped management API declaration. */

import { Authorization } from "@haku/contract/authorization";
import { managementApi } from "@haku/contract/management-api";
import { StorageQuotaAuthorization } from "@haku/contract/storage-quotas";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import { managementTransport } from "./management-transport";

/**
 * Builds the authenticated Effect client for every management API group. The token is an API Key,
 * except for Storage Quotas, which still take the deployment secret.
 */
export function managementEffects(origin: URL, token: Redacted.Redacted<string>) {
  const credential = Effect.succeed(token);
  return HttpApiClient.make(managementApi, {
    baseUrl: origin,
    transformClient: managementTransport,
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        HttpApiMiddleware.layerClientSecurity(Authorization, "bearer", credential),
        HttpApiMiddleware.layerClientSecurity(StorageQuotaAuthorization, "bearer", credential),
        FetchHttpClient.layer,
      ),
    ),
  );
}
