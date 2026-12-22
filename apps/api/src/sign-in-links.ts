/** Issues, reads and redeems Sign-in Links, which only ever sign in a User who already exists. */

import { managementApi } from "@haku/contract/management-api";
import { NotFound } from "@haku/contract/problems";
import { UserId } from "@haku/id";
import { eq, type SQL } from "drizzle-orm";
import { Data, DateTime, type Duration, Effect, type Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { Cookies, HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { callAuth } from "./auth";
import { requireSameOrigin } from "./caller";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { users } from "./schema";

/** No User has the address a Sign-in Link was asked for. */
export class UnknownUser extends Data.TaggedError("UnknownUser")<{ readonly message: string }> {}

const tokenBytes = 32;

/** Finds a link in Better Auth's verifications, which hold only a hash of its token. */
const identifierOf = (token: string) =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))),
    (hash) => `sign-in-link:${Base64Url.encode(new Uint8Array(hash))}`,
  );

const findUser = Effect.fn("findUser")(function* (where: SQL) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(where);
  return found;
});

/**
 * Issues a Sign-in Link to the console at `origin`, or fails with `UnknownUser`. Earlier links
 * stay valid. The URL carries the token and the address in its fragment, which browsers never
 * send, so neither reaches the log of a server or proxy. Never log it.
 *
 * Better Auth's magic link plugin is not used: it refuses addresses that Haku accepts, has one
 * lifetime for every link and is redeemed by a GET, which any link on the web could make.
 */
export const issueSignInLink = Effect.fn("issueSignInLink")(function* ({
  email,
  origin,
  lifetime,
}: {
  readonly email: string;
  readonly origin: URL;
  readonly lifetime: Duration.Duration;
}) {
  const user = yield* findUser(eq(users.email, email.toLowerCase()));
  if (user === undefined) {
    return yield* new UnknownUser({ message: "No User has this email address" });
  }
  const random = yield* SecureRandom.SecureRandom;
  const token = Base64Url.encode(yield* random.randomBytes(tokenBytes));
  const identifier = yield* identifierOf(token);
  const expiresAt = DateTime.addDuration(yield* DateTime.now, lifetime);
  yield* callAuth(async ({ $context }) =>
    (await $context).internalAdapter.createVerificationValue({
      identifier,
      value: user.id,
      expiresAt: DateTime.toDate(expiresAt),
    }),
  );
  yield* Effect.logInfo("Issued a Sign-in Link").pipe(
    Effect.annotateLogs({ event: "sign_in_link_issued", user_id: user.id }),
  );
  const url = new URL("/sign-in/link", origin);
  url.hash = new URLSearchParams({ token, email: user.email }).toString();
  return { url, expiresAt };
});

/** Reads whose link a token belongs to without spending it, or fails with `NotFound`. */
const lookUpSignInLink = Effect.fn("lookUpSignInLink")(function* (token: string) {
  const identifier = yield* identifierOf(token);
  const stored = yield* callAuth(async ({ $context }) =>
    (await $context).internalAdapter.findVerificationValue(identifier),
  );
  const now = yield* DateTime.now;
  if (stored === null || stored.expiresAt.getTime() <= DateTime.toEpochMillis(now)) {
    return yield* new NotFound();
  }
  const userId = yield* Schema.decodeUnknownEffect(UserId.schema)(stored.value);
  const user = yield* findUser(eq(users.id, userId));
  if (user === undefined) {
    return yield* new NotFound();
  }
  return { name: user.name, email: user.email };
});

/**
 * Spends a Sign-in Link and returns the cookies that sign its User in, or fails with `NotFound`.
 * `headers` are the browser's, whose current session the new one replaces.
 */
const redeemSignInLink = Effect.fn("redeemSignInLink")(function* (token: string, headers: Headers) {
  const identifier = yield* identifierOf(token);
  // Deletes the link as it reads it, so of simultaneous requests only one gets it.
  const spent = yield* callAuth(async ({ $context }) =>
    (await $context).internalAdapter.consumeVerificationValue(identifier),
  );
  if (spent === null) {
    return yield* new NotFound();
  }
  const session = yield* callAuth((auth) =>
    auth.api.startSession({ body: { userId: spent.value }, headers, returnHeaders: true }),
  );
  if (!session.response.started) {
    return yield* new NotFound();
  }
  return Cookies.fromSetCookie(session.headers.getSetCookie());
});

/** Serves the Sign-in Links group. `publicUrl` is the origin a link may be redeemed from. */
export const signInLinkHandlers = (publicUrl: Option.Option<URL>) =>
  HttpApiBuilder.group(managementApi, "signInLinks", (handlers) =>
    handlers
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
          const request = yield* Effect.orDie(
            HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest),
          );
          yield* requireSameOrigin(request, publicUrl);
          const cookies = yield* redeemSignInLink(payload.token, request.headers);
          yield* HttpEffect.appendPreResponseHandler((_request, response) =>
            Effect.succeed(HttpServerResponse.mergeCookies(response, cookies)),
          );
        }).pipe(Effect.catchTag("AuthFailed", operationFailed)),
      ),
  );
