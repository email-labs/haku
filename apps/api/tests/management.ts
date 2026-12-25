/** Serves the management API in-process for tests, with real Users, sessions and API Keys. */

import { RequestId, UserId } from "@haku/id";
import { expect } from "bun:test";
import { makeSignature } from "better-auth/crypto";
import { inArray, sql } from "drizzle-orm";
import { Effect, Layer, ManagedRuntime, Option, Redacted, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { authLayer, callAuth } from "../src/auth";
import { DEFAULT_COMPUTE_TIMEOUT_SECONDS, registryUrl } from "../src/config";
import { Registry, registryLayer } from "../src/database";
import { managementApi } from "../src/management-api";
import { createOrganization } from "../src/organizations";
import {
  apiKeys,
  domains,
  instances,
  mailAccounts,
  memberships,
  organizations,
  users,
} from "../src/schema";

/** The origin requests are sent to, and so the only one a session may make changes from. */
export const origin = "http://localhost";

/** The internal control-plane secret, which the management API never accepts. */
export const deploymentSecret = Redacted.make("a".repeat(64));

/** Request headers that carry a credential. */
export type Credentials = Readonly<Record<string, string>>;

/** A request to the management API. One with a payload defaults to `POST`. */
export type ManagementRequest = {
  readonly path: string;
  readonly method?: string;
  readonly payload?: object;
};

/** Sends requests to a web handler as a client would. */
export const requester =
  (handler: (request: Request) => Promise<Response>) =>
  (
    { path, payload, method = payload === undefined ? "GET" : "POST" }: ManagementRequest,
    credentials: Credentials = {},
  ) =>
    handler(
      new Request(`${origin}${path}`, {
        method,
        headers: {
          ...(payload === undefined ? {} : { "content-type": "application/json" }),
          ...credentials,
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      }),
    );

/** A User with one credential of each kind. */
export type TestUser = {
  readonly id: UserId;
  readonly email: string;
  /** The session cookie, sent from the API's own origin. */
  readonly session: Credentials;
  readonly fullKey: Credentials;
  readonly readKey: Credentials;
};

/** The management API under test, and ways to fill its registry. */
export type TestManagementApi = Awaited<ReturnType<typeof startManagementApi>>;

/**
 * Starts the management API against the migrated registry in `HAKU_REGISTRY_URL`. Call `dispose`
 * after the tests: it deletes the Users and Organizations they made.
 */
export async function startManagementApi({
  computeUrl = new URL("http://127.0.0.1:1"),
  billingSecret = Option.none(),
  publicUrl = Option.none(),
  signInMethods = [],
  github = Option.none(),
  emailedLinks = Option.none(),
}: {
  readonly computeUrl?: URL;
  readonly billingSecret?: Option.Option<Redacted.Redacted<string>>;
  readonly publicUrl?: Option.Option<URL>;
  readonly signInMethods?: Parameters<typeof managementApi>[0]["signInMethods"];
  readonly emailedLinks?: Parameters<typeof managementApi>[0]["emailedLinks"];
  readonly github?: Parameters<typeof authLayer>[0]["github"];
} = {}) {
  const url = await Effect.runPromise(registryUrl);
  const auth = authLayer({
    registryUrl: url,
    secret: Redacted.make("c".repeat(64)),
    publicUrl,
    github,
  }).pipe(Layer.provide(FetchHttpClient.layer));
  const runtime = ManagedRuntime.make(Layer.merge(registryLayer(url), auth));
  const app = managementApi({
    compute: {
      computeUrl,
      secret: deploymentSecret,
      timeoutSeconds: DEFAULT_COMPUTE_TIMEOUT_SECONDS,
    },
    registry: registryLayer(url),
    auth,
    publicUrl,
    billingSecret,
    signInMethods,
    emailedLinks,
  });
  await app.ready();
  const madeUsers: UserId[] = [];

  const request = requester(app.handler);

  /** Creates an API Key directly, since creating one over HTTP takes a session. */
  const createKey = (userId: UserId, configId: "default" | "user-full") =>
    runtime.runPromise(
      callAuth((instance) => instance.api.createApiKey({ body: { userId, configId } })),
    );

  /** Starts a session for a User, without the sign-in a browser would go through. */
  const createSession = (userId: string): Promise<Credentials> =>
    runtime.runPromise(
      callAuth(async ({ $context }) => {
        const { internalAdapter, secret, authCookies } = await $context;
        const { token } = await internalAdapter.createSession(userId);
        const value = encodeURIComponent(`${token}.${await makeSignature(token, secret)}`);
        return { cookie: `${authCookies.sessionToken.name}=${value}`, origin };
      }),
    );

  async function createUser({
    isAdministrator = false,
    email = `${crypto.randomUUID()}@example.test`,
  } = {}): Promise<TestUser> {
    const { id } = await runtime.runPromise(
      callAuth(async ({ $context }) =>
        (await $context).internalAdapter.createUser(
          { name: "Test User", email, emailVerified: true, isAdministrator },
          { method: "test" },
        ),
      ),
    );
    const userId = Schema.decodeUnknownSync(UserId.schema)(id);
    madeUsers.push(userId);
    const bearer = ({ key }: { readonly key: string }) => ({ authorization: `Bearer ${key}` });
    return {
      id: userId,
      email,
      session: await createSession(userId),
      fullKey: bearer(await createKey(userId, "user-full")),
      readKey: bearer(await createKey(userId, "default")),
    };
  }

  return {
    handler: app.handler,
    request,
    runtime,
    /** The deployment's Administrator, made first so every Organization gets it as an owner. */
    administrator: await createUser({ isAdministrator: true }),
    createUser,
    createSession,
    createOrganization: async ({ id: userId }: TestUser, name = "Acme") =>
      (await runtime.runPromise(createOrganization({ name, userId }))).id,
    dispose: async () => {
      await runtime.runPromise(
        Effect.gen(function* () {
          const registry = yield* Registry;
          const owned = yield* registry
            .select({ id: memberships.organizationId })
            .from(memberships)
            .where(inArray(memberships.userId, madeUsers));
          const organizationIds = owned.map(({ id }) => id);
          if (organizationIds.length > 0) {
            const ownedInstances = yield* registry
              .select({ id: instances.id })
              .from(instances)
              .where(inArray(instances.organizationId, organizationIds));
            const instanceIds = ownedInstances.map(({ id }) => id);
            if (instanceIds.length > 0) {
              yield* registry
                .delete(mailAccounts)
                .where(inArray(mailAccounts.instanceId, instanceIds));
              yield* registry.delete(domains).where(inArray(domains.instanceId, instanceIds));
              yield* registry.delete(instances).where(inArray(instances.id, instanceIds));
            }
            yield* registry.delete(organizations).where(inArray(organizations.id, organizationIds));
          }
          yield* registry.delete(apiKeys).where(inArray(apiKeys.referenceId, madeUsers));
          yield* registry.delete(users).where(inArray(users.id, madeUsers));
        }),
      );
      await app.dispose();
      await runtime.dispose();
    },
  };
}

/** Asserts that `response` is the problem with this name, with a Request ID. */
export async function expectProblem(response: Response, status: number, name: string) {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(RequestId.is(response.headers.get("x-request-id"))).toBe(true);
  expect(await response.json()).toMatchObject({
    status,
    type: `https://haku.example/problems/${name}`,
  });
  expect(response.status).toBe(status);
}

/** Resolves once `count` registry connections wait for a lock another one holds. */
export async function registryLockWaits(api: TestManagementApi, count: number) {
  for (;;) {
    const { rows } = await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.execute(sql`SELECT pid FROM pg_locks WHERE NOT granted LIMIT ${count}`),
      ),
    );
    if (rows.length === count) return;
    await Bun.sleep(10);
  }
}
