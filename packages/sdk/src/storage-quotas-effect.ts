/** Effect client derived from the grouped management API declaration. */

import { StorageQuotaAuthorization, storageQuotaApi } from "@haku/contract/storage-quotas";
import { Effect, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import { managementTransport } from "./management-transport";

/** Builds the authenticated Effect client for every management API group. */
export function storageQuotaEffects(origin: URL, token: Redacted.Redacted<string>) {
  return HttpApiClient.make(storageQuotaApi, {
    baseUrl: origin,
    transformClient: managementTransport,
  }).pipe(
    Effect.provide(
      HttpApiMiddleware.layerClientSecurity(
        StorageQuotaAuthorization,
        "bearer",
        Effect.succeed(token),
      ),
    ),
    Effect.provide(FetchHttpClient.layer),
  );
}
