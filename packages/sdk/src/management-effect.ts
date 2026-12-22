/** Effect client derived from the grouped management API declaration. */

import { Authorization } from "@haku/contract/authorization";
import { managementApi } from "@haku/contract/management-api";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import { managementTransport } from "./management-transport";

const managementApiClient = (origin: URL) =>
  HttpApiClient.make(managementApi, {
    baseUrl: origin,
    transformClient: managementTransport,
  });

/** Builds the authenticated Effect client for every management API group, using an API Key. */
export function managementEffects(origin: URL, token: Redacted.Redacted<string>) {
  const credential = Effect.succeed(token);
  return managementApiClient(origin).pipe(
    Effect.provide(
      Layer.mergeAll(
        HttpApiMiddleware.layerClientSecurity(Authorization, "bearer", credential),
        FetchHttpClient.layer,
      ),
    ),
  );
}

/**
 * Builds the Effect client in session mode: it sends no credential of its own, and the browser
 * adds the session cookie to requests for its page's own origin.
 */
export function managementSessionEffects(origin: URL) {
  return managementApiClient(origin).pipe(
    Effect.provide(
      Layer.mergeAll(
        HttpApiMiddleware.layerClient(Authorization, ({ next, request }) => next(request)),
        FetchHttpClient.layer,
      ),
    ),
  );
}
