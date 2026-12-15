/** Hosts the administrator management API on a private listener. */

import { timingSafeEqual } from "node:crypto";
import { serve } from "bun";
import { StorageQuotaAuthorization, storageQuotaApi } from "@haku/sdk/storage-quotas-contract";
import { Data, Effect, Layer, Redacted } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { runCommand } from "./command";
import { controlPlaneConfig, registryUrl, storageApiBind } from "./config";
import { registryLayer } from "./database";
import { storageQuotaHandlers } from "./storage-quotas";

const maxRequestBytes = 4096;

class ManagementApiFailed extends Data.TaggedError("ManagementApiFailed")<{
  message: string;
  cause: unknown;
}> {}

const authorize = (secret: Redacted.Redacted<string>) => {
  const expected = Buffer.from(Redacted.value(secret));
  return Layer.succeed(StorageQuotaAuthorization, {
    bearer: (response, { credential }) => {
      const supplied = Buffer.from(Redacted.value(credential));
      return supplied.length === expected.length && timingSafeEqual(supplied, expected)
        ? response
        : Effect.fail(new HttpApiError.Unauthorized());
    },
  });
};

await runCommand(
  Effect.gen(function* () {
    const config = yield* controlPlaneConfig;
    const bind = yield* storageApiBind;
    const registry = yield* registryUrl;
    const routes = HttpApiBuilder.layer(storageQuotaApi, { openapiPath: "/openapi.json" }).pipe(
      Layer.provide(storageQuotaHandlers(config)),
      Layer.provideMerge(
        Layer.mergeAll(
          registryLayer(registry),
          FetchHttpClient.layer,
          authorize(config.secret),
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
