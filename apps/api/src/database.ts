/** Shared Effect layers for the control plane's Drizzle clients. */

import { PgClient } from "@effect/sql-pg";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { makeWithDefaults } from "drizzle-orm/effect-postgres";
import { Context, Data, Effect, Layer, Redacted } from "effect";

class RegistryUnavailable extends Data.TaggedError("RegistryUnavailable")<{
  message: string;
  cause: unknown;
}> {}

/** The PostgreSQL client used by control-plane commands. */
export class Registry extends Context.Service<
  Registry,
  Effect.Success<ReturnType<typeof makeWithDefaults>>
>()("haku/Registry") {}

/** Builds one Drizzle client with a scoped PostgreSQL pool. */
export const registryLayer = (url: Redacted.Redacted<string>) =>
  Layer.effect(Registry, makeWithDefaults()).pipe(
    Layer.provide(PgClient.layer({ url })),
    Layer.catch((cause) =>
      Layer.effect(
        Registry,
        Effect.fail(
          new RegistryUnavailable({
            cause,
            message: "Could not connect to PostgreSQL using HAKU_REGISTRY_URL",
          }),
        ),
      ),
    ),
  );

/** Connections Better Auth may hold: it reads a session or API Key on each request. */
const authConnections = 5;

/**
 * A Drizzle client that returns Promises, in a scoped pool of its own, for Better Auth alone: its
 * adapter awaits queries, which the Effect client never runs on its own.
 */
export const promiseRegistry = (url: Redacted.Redacted<string>) =>
  Effect.acquireRelease(
    Effect.sync(() => new SQL({ url: Redacted.value(url), max: authConnections })),
    (client) =>
      Effect.tryPromise(() => client.close()).pipe(
        Effect.catchTag("UnknownError", (failure) =>
          Effect.logWarning("Could not close the Better Auth registry connections").pipe(
            Effect.annotateLogs({ event: "registry_close_failed", failure: failure._tag }),
          ),
        ),
      ),
  ).pipe(Effect.map((client) => drizzle({ client })));
