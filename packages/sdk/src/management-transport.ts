/** HTTP transport policy shared by the management and billing clients. */

import { Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";

/** How long one management request may take before the client gives up. */
export const requestTimeout = "30 seconds";

/** Applies the request deadline and prevents redirects from replaying a bearer token. */
export function managementTransport(client: HttpClient.HttpClient): HttpClient.HttpClient {
  return HttpClient.transform(client, (response, request) =>
    response.pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeoutOrElse({
        duration: requestTimeout,
        orElse: () =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                description: "The API did not answer in time",
              }),
            }),
          ),
      }),
    ),
  );
}
