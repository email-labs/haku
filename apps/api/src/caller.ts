/** Identifies the caller of a management API request, and says what it owns. */

import { defaultKeyHasher } from "@better-auth/api-key";
import { Authorization, type Caller, CurrentCaller } from "@haku/contract/authorization";
import { Forbidden, NotFound, Unauthorized } from "@haku/contract/problems";
import { type InstanceId, UserId } from "@haku/id";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { type AnyPgColumn, QueryBuilder } from "drizzle-orm/pg-core";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpServerRequest } from "effect/http";

import { Auth, callAuth, userKeyAccess } from "./auth";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { apiKeys, instances, memberships, users } from "./schema";

const queries = new QueryBuilder();

/**
 * The one ownership check: a condition that holds when the caller owns the Organization in
 * `organizationId`. Put it in the query that finds a resource, so one the caller does not own is
 * `NotFound` exactly like one that does not exist. The Administrator owns every Organization, so
 * it needs no case of its own.
 */
export const ownedByCaller = (organizationId: AnyPgColumn) =>
  CurrentCaller.useSync((caller) => {
    switch (caller.kind) {
      case "user":
        return inArray(
          organizationId,
          queries
            .select({ organizationId: memberships.organizationId })
            .from(memberships)
            .where(and(eq(memberships.userId, caller.userId), eq(memberships.role, "owner"))),
        );
    }
  });

/**
 * The ownership condition of Server Commands, which reach every Organization: shell access to the
 * container authorizes them.
 */
export const everyOrganization = sql`true`;

/** Reads an Instance that `ownership` holds for, or fails with `NotFound`. */
export const readInstanceWhere = Effect.fn("readInstanceWhere")(function* (
  id: InstanceId,
  ownership: SQL,
) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select()
    .from(instances)
    .where(and(eq(instances.id, id), ownership));
  return found ?? (yield* new NotFound());
});

/** Reads an Instance, or fails with `NotFound` unless the caller owns it. */
export const readOwnedInstance = (id: InstanceId) =>
  ownedByCaller(instances.organizationId).pipe(
    Effect.flatMap((ownership) => readInstanceWhere(id, ownership)),
  );

const userCaller = ({ id, isAdministrator }: { id: UserId; isAdministrator: boolean }): Caller => ({
  kind: "user",
  userId: id,
  isAdministrator,
});

/** Methods that change nothing (RFC 9110, section 9.2.1). */
const safeMethods: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

const keyCaller = Effect.fn("identifyApiKey")(function* (key: string, changes: boolean) {
  const registry = yield* Registry;
  // The plugin reports a failed query as an invalid key, so the key is looked up here first.
  const [found] = yield* registry
    .select({
      configId: apiKeys.configId,
      user: { id: users.id, isAdministrator: users.isAdministrator },
    })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.referenceId))
    .where(eq(apiKeys.key, yield* Effect.promise(() => defaultKeyHasher(key))));
  const access = found === undefined ? undefined : userKeyAccess.get(found.configId);
  if (found === undefined || access === undefined) {
    return yield* new Unauthorized();
  }
  // Refuses a key that is disabled or has expired.
  const { valid } = yield* callAuth((auth) => auth.api.verifyApiKey({ body: { key } }));
  if (!valid) {
    return yield* new Unauthorized();
  }
  if (changes && access === "read") {
    return yield* new Forbidden();
  }
  return userCaller(found.user);
});

/**
 * Fails with `Forbidden` unless a browser sent the request from the console: `publicUrl`, or
 * without it the origin the request was sent to. Every change a cookie authorizes, or that sets
 * one, needs this.
 */
const requireSameOrigin = (request: Request, publicUrl: Option.Option<URL>) => {
  const { origin } = Option.getOrElse(publicUrl, () => new URL(request.url));
  return request.headers.get("origin") === origin ? Effect.void : Effect.fail(new Forbidden());
};

/** Reads the running request, or fails with `Forbidden` unless a browser sent it from the console. */
export const consoleRequest = Effect.fn("consoleRequest")(function* (
  publicUrl: Option.Option<URL>,
) {
  const request = yield* Effect.orDie(
    HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest),
  );
  yield* requireSameOrigin(request, publicUrl);
  return request;
});

const sessionUser = Schema.Struct({ id: UserId.schema, isAdministrator: Schema.Boolean });

const sessionCaller = Effect.fn("identifySession")(function* (
  request: Request,
  changes: boolean,
  publicUrl: Option.Option<URL>,
) {
  const headers = new Headers({ cookie: request.headers.get("cookie") ?? "" });
  // A refresh here would extend the session but not the browser's cookie, which only the
  // `/get-session` route can renew.
  const session = yield* callAuth((auth) =>
    auth.api.getSession({ headers, query: { disableRefresh: true } }),
  );
  if (session === null) {
    return yield* new Unauthorized();
  }
  if (changes) {
    yield* requireSameOrigin(request, publicUrl);
  }
  return userCaller(yield* Schema.decodeUnknownEffect(sessionUser)(session.user));
});

/**
 * Provides the `CurrentCaller` of each request. An `Authorization` header always wins over a
 * cookie, so a refused key never falls back to a session. `publicUrl` is the origin a session may
 * make changes from; without it, the one the request was sent to.
 */
export const authorizeCallers = (publicUrl: Option.Option<URL>) =>
  Layer.effect(
    Authorization,
    Effect.gen(function* () {
      const services = yield* Effect.context<Auth | Registry>();
      return {
        bearer: (response, { credential }) =>
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest;
            const web = yield* Effect.orDie(HttpServerRequest.toWeb(request));
            const changes = !safeMethods.has(request.method);
            return yield* web.headers.has("authorization")
              ? keyCaller(Redacted.value(credential), changes)
              : sessionCaller(web, changes, publicUrl);
          }).pipe(
            Effect.catchTags({
              AuthFailed: operationFailed,
              EffectDrizzleQueryError: operationFailed,
              SchemaError: operationFailed,
            }),
            Effect.provideContext(services),
            Effect.flatMap((caller) => Effect.provideService(response, CurrentCaller, caller)),
          ),
      };
    }),
  );
