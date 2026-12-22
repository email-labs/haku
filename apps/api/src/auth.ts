/** Better Auth: Users' sessions and API Keys, and the rules that fix Organization owners. */

import { apiKey } from "@better-auth/api-key";
import type { BetterAuthPlugin } from "@better-auth/core";
import {
  getCurrentAdapter,
  getCurrentAuthEndpointContext,
  runWithTransaction,
} from "@better-auth/core/context";
import type { DBAdapter } from "@better-auth/core/db/adapter";
import {
  ApiKeyId,
  CredentialId,
  InvitationId,
  MembershipId,
  OrganizationId,
  SessionId,
  UserId,
  VerificationId,
} from "@haku/id";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { betterAuth } from "better-auth/minimal";
import { organization } from "better-auth/plugins";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { Context, Data, Effect, Layer, Option, Redacted, Schema } from "effect";
import {
  Cookies,
  HttpEffect,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { promiseRegistry, Registry, transactionRegistry } from "./database";
import { operationFailed } from "./failures";
import { type GitHubApp, gitHubSignIn } from "./github";
import * as tables from "./schema";

/** Better Auth could not complete an operation. */
export class AuthFailed extends Data.TaggedError("AuthFailed")<{ readonly cause: unknown }> {}

const basePath = "/api/auth";

/**
 * The only Better Auth routes that are served. Each one left out is `NotFound`, so a route a
 * plugin or an upgrade adds, such as sign-up, stays closed until it is listed here. Changing an
 * Organization is never listed: that belongs to the management API.
 */
const routes = [
  ["GET", "/get-session"],
  ["POST", "/sign-out"],
  ["POST", "/sign-in/social"],
  ["GET", "/callback/github"],
  ["POST", "/api-key/create"],
  ["GET", "/api-key/list"],
  ["POST", "/api-key/delete"],
] as const;

/** Whether a request path belongs to Better Auth, whose clients read its own error bodies. */
export const isAuthPath = (path: string) => path.startsWith(`${basePath}/`);

/** The access of a User's API Key, by the plugin configuration that issued it. */
export const userKeyAccess: ReadonlyMap<string, "read" | "full"> = new Map([
  // The plugin falls back to `default` for a key requested without a known configuration.
  ["default", "read"],
  ["user-full", "full"],
]);

const idTypes: Readonly<Record<string, { readonly make: () => string }>> = {
  user: UserId,
  session: SessionId,
  account: CredentialId,
  verification: VerificationId,
  organization: OrganizationId,
  member: MembershipId,
  invitation: InvitationId,
  apikey: ApiKeyId,
};

function makeId({ model }: { readonly model: string }) {
  const type = idTypes[model];
  if (type === undefined) {
    throw new Error(`Better Auth model ${model} has no ID type`);
  }
  return type.make();
}

const ownersAreFixed = () =>
  new APIError("FORBIDDEN", { message: "An Organization's owners cannot change" });

/** The adapter of the running endpoint, inside its transaction when it has one. */
const currentAdapter = () => getCurrentAdapter(getCurrentAuthEndpointContext().context.adapter);

/** The plugin's hooks fix who owns an Organization from its creation on (ADR 0018). */
const organizations = organization({
  disableOrganizationDeletion: true,
  organizationHooks: {
    beforeCreateOrganization: ({ organization: { slug } }) =>
      Promise.resolve({ data: { id: slug, slug } }),
    // Also runs for the User an Organization is created for, its first owner.
    beforeAddMember: async ({ member: { organizationId } }) => {
      const adapter = await currentAdapter();
      const where = [{ field: "organizationId", value: organizationId }];
      if ((await adapter.count({ model: "member", where })) > 0) {
        throw ownersAreFixed();
      }
    },
    afterCreateOrganization: async ({ organization: { id: organizationId, createdAt }, user }) => {
      const adapter = await currentAdapter();
      const administrators = await adapter.findMany<{ id: string }>({
        model: "user",
        where: [{ field: "isAdministrator", value: true }],
      });
      for (const { id: userId } of administrators) {
        if (userId !== user.id) {
          await adapter.create({
            model: "member",
            data: { organizationId, userId, role: "owner", createdAt },
          });
        }
      }
    },
  },
});

/**
 * Refuses every Organization route but creation, also when called in-process. The plugin's own
 * hooks miss some of them, such as leaving an Organization.
 */
const refuseOrganizationChanges = createAuthMiddleware(({ path }) =>
  path?.startsWith("/organization/") && path !== "/organization/create"
    ? Promise.reject(ownersAreFixed())
    : Promise.resolve(),
);

/** What `startSession` takes. Without an Organization, the session opens the User's last one. */
const newSession = Schema.toStandardSchemaV1(
  Schema.Struct({
    userId: Schema.String,
    organizationId: Schema.optionalKey(OrganizationId.schema),
  }),
);

/**
 * Lets Haku sign a User in: `auth.api.startSession` sets the session cookie of a User it has
 * already authenticated. No request can reach it.
 */
const startedSessions = {
  id: "haku-started-sessions",
  endpoints: {
    startSession: createAuthEndpoint.serverOnly(
      { method: "POST", requireHeaders: true, body: newSession },
      async (ctx) => {
        const { internalAdapter } = ctx.context;
        const user = await internalAdapter.findUserById(ctx.body.userId);
        if (user === null) {
          return ctx.json({ started: false });
        }
        const { organizationId } = ctx.body;
        const session = await internalAdapter.createSession(
          user.id,
          false,
          organizationId === undefined ? {} : { activeOrganizationId: organizationId },
        );
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ started: true });
      },
    ),
  },
} satisfies BetterAuthPlugin;

/** Ends the session a browser had before it signed in, and no other session of its User. */
const replaceSession = createAuthMiddleware(async (ctx) => {
  const { newSession, authCookies, secret, internalAdapter } = ctx.context;
  if (newSession === null) {
    return;
  }
  const previous = await ctx.getSignedCookie(authCookies.sessionToken.name, secret);
  if (previous && previous !== newSession.session.token) {
    await internalAdapter.deleteSession(previous);
  }
});

/** Maps Better Auth's models to the registry's tables. */
const adapterSettings = {
  provider: "pg",
  schema: {
    user: tables.users,
    session: tables.sessions,
    account: tables.credentials,
    verification: tables.verifications,
    organization: tables.organizations,
    member: tables.memberships,
    invitation: tables.invitations,
    apikey: tables.apiKeys,
  },
} as const;

const decodeUserId = Schema.decodeUnknownSync(UserId.schema);

/** The Organization a User had open last, or else their first one. */
async function organizationToOpen(
  database: Effect.Success<ReturnType<typeof promiseRegistry>>,
  userId: UserId,
) {
  const { sessions, memberships } = tables;
  const [last] = await database
    .select({ id: sessions.activeOrganizationId })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNotNull(sessions.activeOrganizationId)))
    .orderBy(desc(sessions.updatedAt))
    .limit(1);
  if (last !== undefined) {
    return last.id;
  }
  const [first] = await database
    .select({ id: memberships.organizationId })
    .from(memberships)
    .where(eq(memberships.userId, userId))
    .orderBy(asc(memberships.organizationId))
    .limit(1);
  return first?.id ?? null;
}

const makeAuth = Effect.fn("makeAuth")(function* ({
  registryUrl,
  secret,
  publicUrl,
  github,
}: AuthSettings) {
  const database = yield* promiseRegistry(registryUrl);
  const run = Effect.runForkWith(yield* Effect.context<never>());
  return betterAuth({
    secret: Redacted.value(secret),
    ...(Option.isSome(publicUrl) ? { baseURL: publicUrl.value.origin } : {}),
    basePath,
    telemetry: { enabled: false },
    // No served route checks a password or a code. Limits arrive with #331.
    rateLimit: { enabled: false },
    logger: {
      // Only an error's name is logged: messages and errors can carry request data and query
      // parameters. Without an error, Better Auth refused a request, such as one's origin.
      log: (level, _message, ...details: unknown[]) => {
        const failure = details.find((detail) => detail instanceof Error);
        if (level !== "error" || failure === undefined || isAPIError(failure)) {
          return;
        }
        run(
          Effect.logError("Better Auth reported a failure").pipe(
            Effect.annotateLogs({ event: "better_auth_failure", failure: failure.name }),
          ),
        );
      },
    },
    database: drizzleAdapter(database, { ...adapterSettings, transaction: true }),
    advanced: {
      // Stated because Better Auth skips both checks by itself when NODE_ENV is `test`.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      // Its default follows NODE_ENV, and would break sign-in over plain HTTP.
      useSecureCookies: Option.exists(publicUrl, ({ protocol }) => protocol === "https:"),
      database: { generateId: makeId },
    },
    user: {
      additionalFields: {
        // `input: false` refuses the field from any client.
        isAdministrator: { type: "boolean", required: true, defaultValue: false, input: false },
      },
    },
    hooks: { before: refuseOrganizationChanges, after: replaceSession },
    databaseHooks: {
      session: {
        create: {
          before: async ({ userId, activeOrganizationId }) => ({
            data: {
              activeOrganizationId:
                activeOrganizationId ?? (await organizationToOpen(database, decodeUserId(userId))),
            },
          }),
        },
      },
    },
    plugins: [
      organizations,
      startedSessions,
      ...(Option.isSome(github) ? [yield* gitHubSignIn(github.value, database)] : []),
      apiKey(
        [...userKeyAccess.keys()].map((configId) => ({
          configId,
          references: "user" as const,
          // Never a session, so a leaked key cannot create another (ADR 0023).
          enableSessionForAPIKeys: false,
          // The plugin allows 10 requests a day by default. Limits arrive with #331.
          rateLimit: { enabled: false },
        })),
      ),
    ],
  });
});

/** What Better Auth needs from the deployment's settings. */
export type AuthSettings = {
  readonly registryUrl: Redacted.Redacted<string>;
  readonly secret: Redacted.Redacted<string>;
  readonly publicUrl: Option.Option<URL>;
  /** Without it, nobody signs in with GitHub. */
  readonly github: Option.Option<GitHubApp>;
};

/** The deployment's Better Auth instance. */
export class Auth extends Context.Service<Auth, Effect.Success<ReturnType<typeof makeAuth>>>()(
  "haku/Auth",
) {}

/** Builds Better Auth with its own registry connections. */
export const authLayer = (settings: AuthSettings) => Layer.effect(Auth, makeAuth(settings));

/** The adapter of the running `withAuthTransaction`, if any. */
const AuthTransaction = Context.Reference<DBAdapter | undefined>("haku/AuthTransaction", {
  defaultValue: () => undefined,
});

/** Runs a call to Better Auth's API in-process, in the transaction of `withAuthTransaction`. */
export const callAuth = <A>(
  call: (auth: Auth["Service"]) => Promise<A>,
): Effect.Effect<A, AuthFailed, Auth> =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const adapter = yield* AuthTransaction;
    const failed = (cause: unknown) => new AuthFailed({ cause });
    if (adapter === undefined) {
      return yield* Effect.tryPromise({ try: () => call(auth), catch: failed });
    }
    // Better Auth cannot be interrupted, so the transaction must not end while it still writes.
    return yield* Effect.uninterruptible(
      Effect.tryPromise({
        try: async (): Promise<A> =>
          await runWithTransaction(adapter, async () => await call(auth)),
        catch: failed,
      }),
    );
  });

/**
 * Runs `effect` in one registry transaction, which `callAuth` joins inside it. Otherwise Better
 * Auth writes through connections of its own, which a rollback here would not undo.
 */
export const withAuthTransaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Registry.use((registry) =>
    registry.transaction(() =>
      Effect.gen(function* () {
        const database = yield* transactionRegistry;
        const { options } = yield* callAuth((auth) => auth.$context);
        const adapter = drizzleAdapter(database, { ...adapterSettings, transaction: false })(
          options,
        );
        return yield* Effect.provideService(effect, AuthTransaction, adapter);
      }),
    ),
  );

/**
 * Signs in a User that Haku has authenticated, by setting the session cookie on the response to
 * `request`, whose browser's current session the new one replaces. Returns whether the User exists.
 */
export const signIn = Effect.fn("signIn")(function* (
  request: Request,
  owner: { readonly userId: string; readonly organizationId?: OrganizationId },
) {
  const { response, headers } = yield* callAuth((auth) =>
    auth.api.startSession({ body: owner, headers: request.headers, returnHeaders: true }),
  );
  const cookies = Cookies.fromSetCookie(headers.getSetCookie());
  yield* HttpEffect.appendPreResponseHandler((_request, answer) =>
    Effect.succeed(HttpServerResponse.mergeCookies(answer, cookies)),
  );
  return response.started;
});

/** Hands a request to Better Auth, with its body read under the server's own size limit. */
const serve = Effect.fn("serveAuthRoute")(function* (request: HttpServerRequest.HttpServerRequest) {
  const { url, method, headers } = yield* HttpServerRequest.toWeb(request);
  const body = method === "POST" ? yield* request.text : undefined;
  const response = yield* callAuth((auth) =>
    auth.handler(new Request(url, { method, headers, ...(body === undefined ? {} : { body }) })),
  ).pipe(Effect.catchTag("AuthFailed", operationFailed));
  return HttpServerResponse.fromWeb(response);
});

/** Serves the listed Better Auth routes. */
export const authRoutes = HttpRouter.addAll(
  Effect.gen(function* () {
    const services = yield* Effect.context<Auth>();
    return routes.map(([method, path]) =>
      HttpRouter.route(method, `${basePath}${path}`, (request) =>
        Effect.provideContext(serve(request), services),
      ),
    );
  }),
);
