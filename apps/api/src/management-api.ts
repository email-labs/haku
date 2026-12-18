/** Builds the web handler that serves the management and billing APIs. */

import { STATUS_CODES } from "node:http";

import { NotFound, ServerError, Unavailable } from "@haku/contract/problems";
import { StorageQuotaAuthorization, storageQuotaApi } from "@haku/contract/storage-quotas";
import { ByteSize, Cause, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  FetchHttpClient,
  HttpBody,
  HttpEffect,
  HttpRouter,
  HttpServer,
  HttpServerError,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
  ProblemDetails,
} from "effect/http";
import { HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";

import { bearerCheck } from "./authorization";
import { authorizeBilling, billingStorageQuotaHandlers } from "./billing-storage-quotas";
import { billingStorageQuotaApi } from "./billing-storage-quotas-contract";
import type { controlPlaneConfig } from "./config";
import type { Registry } from "./database";
import { storageQuotaHandlers } from "./storage-quotas";

/** The response header that carries the Request ID. */
export const requestIdHeader = "x-request-id";

/** Enforced here and not by Bun, whose own refusal carries no problem or Request ID. */
const maxRequestSize = ByteSize.kibibytes(4);

/** The problem for an error response that no declared problem produced, such as an unknown path. */
function toProblem(response: HttpServerResponse.HttpServerResponse) {
  if (
    response.status < 400 ||
    response.headers["content-type"]?.startsWith(ProblemDetails.contentType)
  ) {
    return Effect.succeed(response);
  }
  switch (response.status) {
    case 404:
      return HttpServerRespondable.toResponse(new NotFound());
    case 500:
      return HttpServerRespondable.toResponse(new ServerError());
    case 503:
      return HttpServerRespondable.toResponse(new Unavailable());
    default:
      return Effect.succeed(
        HttpServerResponse.setBody(
          response,
          HttpBody.jsonUnsafe(
            {
              type: ProblemDetails.blankType,
              status: response.status,
              title: STATUS_CODES[response.status] ?? "Request failed",
            },
            ProblemDetails.contentType,
          ),
        ),
      );
  }
}

/**
 * Logs a failure that escaped the handlers, unless the request itself caused it. Only the
 * failure's name is logged: its message can carry request data.
 */
const logFailure = Effect.fn("logManagementApiFailure")(function* (cause: Cause.Cause<unknown>) {
  const [{ status }] = yield* HttpServerError.causeResponse(cause);
  if (status < 500) {
    return;
  }
  const failure = Cause.squash(cause);
  yield* Effect.logError("Management API request failed").pipe(
    Effect.annotateLogs({
      event: "management_api_request_failed",
      failure: failure instanceof Error ? failure.name : typeof failure,
    }),
  );
});

/**
 * Gives every request a Request ID, returned in `X-Request-Id` and attached to its logs, and
 * turns every error response into a problem. The pre-response handler sees the final response,
 * so unknown paths, refused bodies and defects are covered too.
 */
const requestBoundary = HttpRouter.middleware(
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    return (httpEffect) =>
      Effect.gen(function* () {
        const requestId = yield* random.uuidV4();
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          toProblem(response).pipe(
            Effect.map(HttpServerResponse.setHeader(requestIdHeader, requestId)),
          ),
        );
        return yield* httpEffect.pipe(
          Effect.provideService(HttpServerRequest.MaxBodySize, maxRequestSize),
          Effect.tapCause(logFailure),
          Effect.annotateLogs({ request_id: requestId }),
        );
      });
  }),
  { global: true },
);

/** Builds the handler, which owns the Registry connection until it is disposed. */
export function managementApi<E>({
  compute,
  registry,
  billingSecret,
}: {
  readonly compute: Effect.Success<typeof controlPlaneConfig>;
  readonly registry: Layer.Layer<Registry, E>;
  readonly billingSecret: Option.Option<Redacted.Redacted<string>>;
}) {
  const routes = Layer.mergeAll(
    HttpApiBuilder.layer(storageQuotaApi, { openapiPath: "/openapi.json" }).pipe(
      Layer.provide(storageQuotaHandlers(compute)),
    ),
    HttpApiBuilder.layer(billingStorageQuotaApi, { openapiPath: "/billing/openapi.json" }).pipe(
      Layer.provide(billingStorageQuotaHandlers),
    ),
    requestBoundary,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        registry,
        FetchHttpClient.layer,
        HttpApiMiddleware.layerProblemDetails({ includeDetails: true }),
        Layer.succeed(StorageQuotaAuthorization, {
          bearer: bearerCheck(Option.some(compute.secret)),
        }),
        authorizeBilling(billingSecret),
        SecureRandom.layerWebCrypto,
        HttpServer.layerServices,
      ),
    ),
  );
  return HttpRouter.toWebHandler(routes, { disableLogger: true });
}
