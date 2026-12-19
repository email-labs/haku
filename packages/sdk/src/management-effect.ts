/** Effect client derived from the grouped management API declaration. */

import { Authorization } from "@haku/contract/authorization";
import { managementApi } from "@haku/contract/management-api";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import { managementTransport } from "./management-transport";

/** Builds the authenticated Effect client for every management API group, using an API Key. */
export function managementEffects(origin: URL, token: Redacted.Redacted<string>) {
  const credential = Effect.succeed(token);
  return HttpApiClient.make(managementApi, {
    baseUrl: origin,
    transformClient: managementTransport,
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        HttpApiMiddleware.layerClientSecurity(Authorization, "bearer", credential),
        FetchHttpClient.layer,
      ),
    ),
  );
}
