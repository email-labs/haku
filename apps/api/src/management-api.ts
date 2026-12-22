/** Builds the web handler that serves the management and billing APIs. */

import { STATUS_CODES } from "node:http";

import { managementApi as contract } from "@haku/contract/management-api";
import { NotFound, ServerError, Unavailable } from "@haku/contract/problems";
import { RequestId } from "@haku/id";
import { ByteSize, Cause, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import {
  FetchHttpClient,
  HttpBody,
  type HttpClient,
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

import { type Auth, authRoutes, isAuthPath } from "./auth";
import { authorizeBilling, billingStorageQuotaHandlers } from "./billing-storage-quotas";
import { billingStorageQuotaApi } from "./billing-storage-quotas-contract";
import { consoleRoutes } from "./console";
import { authorizeCallers } from "./caller";
import type { ComputeConfig } from "./compute";
import type { Registry } from "./database";
import { domainHandlers, domainsLayer } from "./domains";
import type { EmailedLinks } from "./emailed-sign-in-links";
import { instanceHandlers } from "./instances";
import { mailAccountHandlers } from "./mail-accounts";
import { organizationHandlers } from "./organizations";
import { setupHandlers } from "./setup-http";
import { signInLinkHandlers } from "./sign-in-links-http";
import { type SignInMethod, statusHandlers } from "./status";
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

/** Whether Better Auth answered with its own error body, which its browser client reads. */
const isAuthError = (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse,
) =>
  isAuthPath(request.url) &&
  response.headers["content-type"]?.startsWith("application/json") === true;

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
export const requestBoundary = HttpRouter.middleware(
  Effect.succeed((httpEffect) =>
    Effect.gen(function* () {
      const requestId = yield* Effect.sync(RequestId.make);
      yield* HttpEffect.appendPreResponseHandler((request, response) =>
        (isAuthError(request, response) ? Effect.succeed(response) : toProblem(response)).pipe(
          Effect.map(HttpServerResponse.setHeader(requestIdHeader, requestId)),
        ),
      );
      return yield* httpEffect.pipe(
        Effect.provideService(HttpServerRequest.MaxBodySize, maxRequestSize),
        Effect.tapCause(logFailure),
        Effect.annotateLogs({ request_id: requestId }),
      );
    }),
  ),
  { global: true },
);

/** Builds the handler, which owns the registry connections until it is disposed. */
export function managementApi<E, AuthE>({
  compute,
  registry,
  auth,
  publicUrl,
  billingSecret,
  signInMethods,
  emailedLinks,
}: {
  readonly compute: ComputeConfig;
  readonly registry: Layer.Layer<Registry, E>;
  readonly auth: Layer.Layer<Auth, AuthE, HttpClient.HttpClient>;
  readonly publicUrl: Option.Option<URL>;
  readonly billingSecret: Option.Option<Redacted.Redacted<string>>;
  readonly signInMethods: readonly SignInMethod[];
  readonly emailedLinks: Option.Option<EmailedLinks>;
}) {
  const routes = Layer.mergeAll(
    HttpApiBuilder.layer(contract, { openapiPath: "/openapi.json" }).pipe(
      Layer.provide(
        Layer.mergeAll(
          statusHandlers(signInMethods),
          setupHandlers(compute, publicUrl),
          signInLinkHandlers(publicUrl, emailedLinks),
          organizationHandlers,
          instanceHandlers(compute),
          domainHandlers,
          mailAccountHandlers(compute),
          storageQuotaHandlers(compute),
        ),
      ),
    ),
    HttpApiBuilder.layer(billingStorageQuotaApi, { openapiPath: "/billing/openapi.json" }).pipe(
      Layer.provide(billingStorageQuotaHandlers),
    ),
    authRoutes,
    HttpRouter.add("GET", "/healthz", HttpServerResponse.text("ok")),
    consoleRoutes,
    requestBoundary,
  ).pipe(
    Layer.provide(authorizeCallers(publicUrl)),
    Layer.provideMerge(domainsLayer(compute)),
    Layer.provideMerge(
      Layer.mergeAll(
        registry,
        auth.pipe(Layer.provide(FetchHttpClient.layer)),
        FetchHttpClient.layer,
        SecureRandom.layerWebCrypto,
        HttpApiMiddleware.layerProblemDetails({ includeDetails: true }),
        authorizeBilling(billingSecret),
        HttpServer.layerServices,
      ),
    ),
  );
  return HttpRouter.toWebHandler(routes, { disableLogger: true });
}
