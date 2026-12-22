/** Serves the Sign-in Links group, which the console's sign-in pages call. */

import { managementApi } from "@haku/contract/management-api";
import { NotFound, TooManyRequests } from "@haku/contract/problems";
import { Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { spendSignInLink } from "./auth";
import { requireSameOrigin } from "./caller";
import { type EmailedLinks, emailSignInLink, makeRequestLimits } from "./emailed-sign-in-links";
import { operationFailed } from "./failures";
import { lookUpSignInLink } from "./sign-in-links";

/** Reads the running request, or fails with `Forbidden` unless the console sent it. */
const consoleRequest = Effect.fn("consoleRequest")(function* (publicUrl: Option.Option<URL>) {
  const request = yield* Effect.orDie(
    HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest),
  );
  yield* requireSameOrigin(request, publicUrl);
  return request;
});

/**
 * Serves the Sign-in Links group. `publicUrl` is the origin a link may be asked for and redeemed
 * from. Without `emailedLinks`, none can be asked for.
 */
export const signInLinkHandlers = (
  publicUrl: Option.Option<URL>,
  emailedLinks: Option.Option<EmailedLinks>,
) =>
  HttpApiBuilder.group(managementApi, "signInLinks", (handlers) =>
    Effect.gen(function* () {
      const server = yield* Effect.scope;
      const limits = makeRequestLimits();
      return handlers
        .handle("request", ({ payload }) =>
          Effect.gen(function* () {
            const { headers } = yield* consoleRequest(publicUrl);
            if (Option.isNone(emailedLinks)) {
              return yield* new NotFound();
            }
            const forwardedFor = headers.get("x-forwarded-for") ?? undefined;
            if (!(yield* limits.allow({ email: payload.email, forwardedFor }))) {
              return yield* new TooManyRequests();
            }
            // Never awaited: the time it takes would say whether the address has an account.
            yield* emailSignInLink(emailedLinks.value, payload).pipe(Effect.forkIn(server));
          }),
        )
        .handle("lookUp", ({ payload }) =>
          lookUpSignInLink(payload.token).pipe(
            Effect.catchTags({
              AuthFailed: operationFailed,
              EffectDrizzleQueryError: operationFailed,
              SchemaError: operationFailed,
            }),
          ),
        )
        .handle("redeem", ({ payload }) =>
          Effect.gen(function* () {
            const request = yield* consoleRequest(publicUrl);
            if (!(yield* spendSignInLink(payload.token, request))) {
              return yield* new NotFound();
            }
          }).pipe(Effect.catchTag("AuthFailed", operationFailed)),
        );
    }),
  );
