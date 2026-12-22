/** Issues, reads and redeems Sign-in Links, which only ever sign in a User who already exists. */

import { managementApi } from "@haku/contract/management-api";
import { NotFound } from "@haku/contract/problems";
import { eq } from "drizzle-orm";
import { Data, DateTime, Effect, type Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { callAuth, createSignInLink, signInLinkLifetime, spendSignInLink } from "./auth";
import { requireSameOrigin } from "./caller";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { hashLinkToken } from "./link-tokens";
import { users } from "./schema";

/** No User has the address a Sign-in Link was asked for. */
export class UnknownUser extends Data.TaggedError("UnknownUser")<{ readonly message: string }> {}

/** What Better Auth's magic link plugin stores beside a link. */
const storedLink = Schema.fromJsonString(
  Schema.Struct({ type: Schema.Literal("magic-link"), email: Schema.String }),
);

const findUser = Effect.fn("findUserByEmail")(function* (email: string) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, email.toLowerCase()));
  return found;
});

/**
 * Issues a Sign-in Link to the console at `origin`, or fails with `UnknownUser`. Earlier links
 * stay valid. The URL carries the token and the address in its fragment, which browsers never
 * send, so neither reaches the log of a server or proxy. Never log it.
 */
export const issueSignInLink = Effect.fn("issueSignInLink")(function* ({
  email,
  origin,
}: {
  readonly email: string;
  readonly origin: URL;
}) {
  const user = yield* findUser(email);
  if (user === undefined) {
    return yield* new UnknownUser({ message: "No User has this email address" });
  }
  // Read before the link is created, so that it never expires earlier than stated.
  const expiresAt = DateTime.addDuration(yield* DateTime.now, signInLinkLifetime);
  const token = yield* createSignInLink(user.email, origin);
  yield* Effect.logInfo("Issued a Sign-in Link").pipe(
    Effect.annotateLogs({ event: "sign_in_link_issued", user_id: user.id }),
  );
  const url = new URL("/sign-in/link", origin);
  url.hash = new URLSearchParams({ token, email: user.email }).toString();
  return { url, expiresAt };
});

/**
 * Reads whose link a token belongs to without spending it, or fails with `NotFound`. The plugin
 * cannot do this, so it reads what the plugin stored.
 */
const lookUpSignInLink = Effect.fn("lookUpSignInLink")(function* (token: string) {
  const identifier = `magic-link:${yield* hashLinkToken(token)}`;
  const stored = yield* callAuth(async ({ $context }) =>
    (await $context).internalAdapter.findVerificationValue(identifier),
  );
  const now = yield* DateTime.now;
  if (stored === null || stored.expiresAt.getTime() <= DateTime.toEpochMillis(now)) {
    return yield* new NotFound();
  }
  const { email } = yield* Schema.decodeUnknownEffect(storedLink)(stored.value);
  const user = yield* findUser(email);
  if (user === undefined) {
    return yield* new NotFound();
  }
  return { name: user.name, email: user.email };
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
          if (!(yield* spendSignInLink(payload.token, request))) {
            return yield* new NotFound();
          }
        }).pipe(Effect.catchTag("AuthFailed", operationFailed)),
      ),
  );
