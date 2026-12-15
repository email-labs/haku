/** Transport shared by every management API client: authorization, redirects, timeout. */

import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

/** How long one management request may take before the client gives up. */
const requestTimeout = "30 seconds";

/**
 * Runs a management API call with the given authorization layer.
 * Redirects are refused, so a bearer token is never replayed to another origin.
 */
export function overManagementTransport<A, E, R, Authorization>(
  call: Effect.Effect<A, E, R>,
  authorize: Layer.Layer<Authorization>,
) {
  return call.pipe(
    Effect.timeout(requestTimeout),
    Effect.provide(authorize),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provide(FetchHttpClient.layer),
  );
}
