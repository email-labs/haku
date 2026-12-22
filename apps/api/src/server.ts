/** Hosts the console, Better Auth and Management API on one listener. */

import { serve } from "bun";
import { ServerError } from "@haku/contract/problems";
import { RequestId } from "@haku/id";
import { Data, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpServerRespondable, HttpServerResponse } from "effect/http";

import { authLayer } from "./auth";
import { runCommand } from "./command";
import { constantTimeEqual } from "./authorization";
import {
  authSecretSetting,
  billingSecretSetting,
  consoleOrigin,
  consoleSettings,
  controlPlaneConfig,
  publicUrlSetting,
  registryUrl,
} from "./config";
import { registryLayer } from "./database";
import { smtpMailer } from "./mailer";
import { managementApi, requestIdHeader } from "./management-api";
import { issueSetupLink } from "./setup";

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
      const requestId = yield* Effect.sync(RequestId.make);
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
    }),
  );
}

/**
 * Until Haku is set up, replaces the setup link and writes it on a line of its own, where the
 * Administrator finds it with `docker compose logs api`. It is the one credential ever logged.
 */
const announceSetupLink = Effect.fn("announceSetupLink")(function* (origin: URL) {
  const link = yield* issueSetupLink(origin);
  yield* Effect.logInfo("Haku is not set up yet. Open this link to set it up:");
  process.stderr.write(`${link.href}\n`);
});

await runCommand(
  Effect.gen(function* () {
    const config = yield* controlPlaneConfig;
    const { bind, email, github } = yield* consoleSettings;
    const registry = yield* registryUrl;
    const billingSecret = yield* billingSecretSetting;
    const authSecret = yield* authSecretSetting;
    const publicUrl = yield* publicUrlSetting;
    const origin = yield* consoleOrigin;
    const secrets = [
      ["HAKU_CONTROL_PLANE_SECRET", config.secret],
      ["HAKU_AUTH_SECRET", authSecret],
      ...Option.match(billingSecret, {
        onNone: () => [],
        onSome: (secret) => [["HAKU_BILLING_SECRET", secret] as const],
      }),
    ] as const;
    for (const [index, [name, secret]] of secrets.entries()) {
      for (const [, otherSecret] of secrets.slice(0, index)) {
        if (constantTimeEqual(Redacted.value(secret), Redacted.value(otherSecret))) {
          return yield* new ManagementApiFailed({
            message: `Missing or invalid setting ${name}`,
            cause: undefined,
          });
        }
      }
    }
    const app = managementApi({
      compute: config,
      registry: registryLayer(registry),
      auth: authLayer({ registryUrl: registry, secret: authSecret, publicUrl, github }),
      publicUrl,
      billingSecret,
      signInMethods: [
        ...(Option.isSome(email) ? (["email"] as const) : []),
        ...(Option.isSome(github) ? (["github"] as const) : []),
      ],
      emailedLinks: Option.map(email, (settings) => ({ send: smtpMailer(settings), origin })),
    });
    yield* Effect.tryPromise({
      try: app.ready,
      catch: (cause) =>
        new ManagementApiFailed({ message: "Could not initialize the management API", cause }),
    });
    yield* announceSetupLink(origin).pipe(
      Effect.catchTags({
        // Haku is already set up, so there is no link to announce.
        Conflict: () => Effect.void,
        EffectDrizzleQueryError: (cause) =>
          Effect.fail(new ManagementApiFailed({ message: "Could not issue a setup link", cause })),
      }),
      Effect.provide(Layer.merge(registryLayer(registry), SecureRandom.layerWebCrypto)),
    );
    yield* Effect.try({
      try: () =>
        serve({
          hostname: bind.hostname.replace(/^\[|\]$/g, ""),
          port: Number(bind.port || 80),
          fetch: (request) => app.handler(request),
          error: reportRequestFailure,
        }),
      catch: (cause) =>
        new ManagementApiFailed({ message: "Could not bind the management API", cause }),
    });
  }),
);
