/** Hosts the administrator management API on a private listener. */

import { serve } from "bun";
import { ServerError } from "@haku/contract/problems";
import { Data, Effect, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpServerRespondable, HttpServerResponse } from "effect/http";

import { runCommand } from "./command";
import { constantTimeEqual } from "./authorization";
import { billingSecretSetting, controlPlaneConfig, registryUrl, storageApiBind } from "./config";
import { registryLayer } from "./database";
import { managementApi, requestIdHeader } from "./management-api";

class ManagementApiFailed extends Data.TaggedError("ManagementApiFailed")<{
  message: string;
  cause: unknown;
}> {}

/**
 * Answers a request whose handler itself broke, and logs only the failure's name:
 * the error's message can carry request data.
 */
function reportRequestFailure(error: unknown) {
  return Effect.runSync(
    Effect.gen(function* () {
      const requestId = yield* SecureRandom.SecureRandom.use((random) => random.uuidV4());
      yield* Effect.logError("Management API request failed").pipe(
        Effect.annotateLogs({
          event: "management_api_request_failed",
          failure: error instanceof Error ? error.name : typeof error,
          request_id: requestId,
        }),
      );
      const response = yield* HttpServerRespondable.toResponse(new ServerError());
      return HttpServerResponse.toWeb(
        HttpServerResponse.setHeader(response, requestIdHeader, requestId),
      );
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );
}

await runCommand(
  Effect.gen(function* () {
    const config = yield* controlPlaneConfig;
    const bind = yield* storageApiBind;
    const registry = yield* registryUrl;
    const billingSecret = yield* billingSecretSetting;
    if (
      Option.isSome(billingSecret) &&
      constantTimeEqual(Redacted.value(billingSecret.value), Redacted.value(config.secret))
    ) {
      return yield* new ManagementApiFailed({
        message: "HAKU_BILLING_SECRET must differ from HAKU_CONTROL_PLANE_SECRET",
        cause: undefined,
      });
    }
    const app = managementApi({
      compute: config,
      registry: registryLayer(registry),
      billingSecret,
    });
    yield* Effect.tryPromise({
      try: app.ready,
      catch: (cause) =>
        new ManagementApiFailed({ message: "Could not initialize the management API", cause }),
    });
    yield* Effect.try({
      try: () =>
        serve({
          hostname: bind.hostname.replace(/^\[|\]$/g, ""),
          port: Number(bind.port),
          fetch: (request) => app.handler(request),
          error: reportRequestFailure,
        }),
      catch: (cause) =>
        new ManagementApiFailed({ message: "Could not bind the management API", cause }),
    });
  }),
);
