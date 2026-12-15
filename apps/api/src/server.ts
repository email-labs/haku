/** Hosts the administrator management API on a private listener. */

import { serve } from "bun";
import { billingStorageQuotaApi } from "@haku/sdk/billing-storage-quotas-contract";
import { StorageQuotaAuthorization, storageQuotaApi } from "@haku/sdk/storage-quotas-contract";
import { Data, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { runCommand } from "./command";
import { constantTimeEqual } from "./authorization";
import { authorizeBilling, billingStorageQuotaHandlers } from "./billing-storage-quotas";
import { billingSecretSetting, controlPlaneConfig, registryUrl, storageApiBind } from "./config";
import { registryLayer } from "./database";
import { storageQuotaHandlers } from "./storage-quotas";

const maxRequestBytes = 4096;

class ManagementApiFailed extends Data.TaggedError("ManagementApiFailed")<{
  message: string;
  cause: unknown;
}> {}

const authorize = (secret: Redacted.Redacted<string>) =>
  Layer.succeed(StorageQuotaAuthorization, {
    bearer: (response, { credential }) =>
      constantTimeEqual(Redacted.value(credential), Redacted.value(secret))
        ? response
        : Effect.fail(new HttpApiError.Unauthorized()),
  });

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
    const routes = Layer.mergeAll(
      HttpApiBuilder.layer(storageQuotaApi, { openapiPath: "/openapi.json" }).pipe(
        Layer.provide(storageQuotaHandlers(config)),
      ),
      HttpApiBuilder.layer(billingStorageQuotaApi, {
        openapiPath: "/billing/openapi.json",
      }).pipe(Layer.provide(billingStorageQuotaHandlers)),
    ).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          registryLayer(registry),
          FetchHttpClient.layer,
          authorize(config.secret),
          authorizeBilling(billingSecret),
          HttpServer.layerServices,
        ),
      ),
    );
    const app = HttpRouter.toWebHandler(routes, { disableLogger: true });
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
          maxRequestBodySize: maxRequestBytes,
          fetch: (request) => app.handler(request),
          error: () => Response.json({ error: "Storage Quota request failed" }, { status: 500 }),
        }),
      catch: (cause) =>
        new ManagementApiFailed({ message: "Could not bind the management API", cause }),
    });
  }),
);
