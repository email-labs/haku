/** Better Auth: Users' sessions, Sign-in Links and API Keys, and the rules that fix Organization owners. */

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
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  dispatchAuthEndpoint,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { betterAuth } from "better-auth/minimal";
import { magicLink, organization } from "better-auth/plugins";
import { and, asc, eq } from "drizzle-orm";
import { Context, Data, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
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

/** The route that sets which Organization a session has open. */
const setActivePath = "/organization/set-active";

/**
 * The only Better Auth routes that are served, besides those of GitHub sign-in. Each one left out is
 * `NotFound`, so a route a plugin or an upgrade adds, such as sign-up, stays closed until it is
 * listed here. Changing an Organization is never listed: that belongs to the management API.
 */
const routes = [
  ["GET", "/get-session"],
  ["POST", setActivePath],
  ["POST", "/sign-out"],
  ["POST", "/api-key/create"],
  ["GET", "/api-key/list"],
  ["POST", "/api-key/delete"],
] as const;

/** The routes of GitHub sign-in, served only when the deployment has a GitHub OAuth app. */
const gitHubRoutes = [
  ["POST", "/sign-in/social"],
  ["GET", "/callback/github"],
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

const decodeUserId = Schema.decodeUnknownSync(UserId.schema);

type AuthDatabase = Effect.Success<ReturnType<typeof promiseRegistry>>;

const isActiveChoice = Schema.is(Schema.Struct({ organizationId: OrganizationId.schema }));

/**
 * Lets a session open only an Organization that its User owns. Better Auth's own route also takes a
 * slug or nothing, and closes the open Organization when it refuses another. Here every refusal is
 * the same and changes nothing.
 */
async function requireOwnedOrganization(
  database: AuthDatabase,
  ctx: Parameters<typeof getSessionFromCtx>[0],
) {
  // Not refreshed here, where the browser's cookie could not be renewed with it.
  const session = await getSessionFromCtx(ctx, { disableRefresh: true });
  if (session === null) {
    throw new APIError("UNAUTHORIZED");
  }
  const body: unknown = ctx.body;
  const { memberships } = tables;
  const owned = isActiveChoice(body)
    ? await database
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, decodeUserId(session.user.id)),
            eq(memberships.organizationId, body.organizationId),
            eq(memberships.role, "owner"),
          ),
        )
    : [];
  if (owned.length === 0) {
    throw new APIError("NOT_FOUND", {
      code: "ORGANIZATION_NOT_FOUND",
      message: "Organization not found",
    });
  }
}

/**
 * Refuses every Organization route but creation and choosing the open one, also when called
 * in-process. The plugin's own hooks miss some of them, such as leaving an Organization.
 */
const guardOrganizations = (database: AuthDatabase) =>
  createAuthMiddleware(async (ctx) => {
    if (ctx.path === setActivePath) {
      await requireOwnedOrganization(database, ctx);
    } else if (ctx.path?.startsWith("/organization/") && ctx.path !== "/organization/create") {
      throw ownersAreFixed();
    }
  });

/** How long every Sign-in Link works. */
export const signInLinkLifetime = Duration.minutes(10);

/**
 * Issues and redeems Sign-in Links. Its routes are not served: its verify route is a GET, so any
 * link on the web could sign a browser in. `createSignInLink` and `spendSignInLink` call them.
 */
const signInLinks = magicLink({
  expiresIn: Duration.toSeconds(signInLinkLifetime),
  storeToken: "hashed",
  disableSignUp: true,
  sendMagicLink: ({ token, metadata }) => {
    const deliver: unknown = metadata?.["deliver"];
    if (typeof deliver !== "function") {
      throw new Error("A Sign-in Link was issued with nobody to give it to");
    }
    deliver(token);
  },
});

const newSignInLink = Schema.toStandardSchemaV1(
  Schema.Struct({ email: Schema.String, origin: Schema.String }),
);

/**
 * Lets Haku issue a Sign-in Link and get its token: `auth.api.issueSignInLink`. No request can
 * reach it. The plugin also builds a URL, which Haku ignores, and fails without a base URL, which
 * is unset when there is no public URL. So it gets `origin`.
 */
const issuedSignInLinks = {
  id: "haku-issued-sign-in-links",
  endpoints: {
    issueSignInLink: createAuthEndpoint.serverOnly(
      { method: "POST", body: newSignInLink },
      async (ctx) => {
        const { email, origin } = ctx.body;
        const tokens: string[] = [];
        const deliver = (token: string) => tokens.push(token);
        await dispatchAuthEndpoint(signInLinks.endpoints.signInMagicLink, {
          headers: new Headers(),
          body: { email, metadata: { deliver } },
          context: { ...ctx.context, baseURL: `${origin}${basePath}` },
        });
        const [token] = tokens;
        if (token === undefined) {
          throw new Error("The magic link plugin issued no link");
        }
        return ctx.json({ token });
      },
    ),
  },
} satisfies BetterAuthPlugin;

/** What `startSession` takes. Without an Organization, the session opens the User's last one. */
const newSession = Schema.toStandardSchemaV1(
  Schema.Struct({
    userId: UserId.schema,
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

/** The Organization a User opened last, or else their first one. */
async function organizationToOpen(database: AuthDatabase, userId: UserId) {
  const { users, memberships } = tables;
  const [last] = await database
    .select({ id: users.lastOrganizationId })
    .from(users)
    .where(eq(users.id, userId));
  if (last?.id) {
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
    hooks: { before: guardOrganizations(database), after: replaceSession },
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
      signInLinks,
      issuedSignInLinks,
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

/** Builds Better Auth with its own registry connections. It asks GitHub over the `HttpClient`. */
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

/** Creates a Sign-in Link for the User with this address and returns its token. */
export const createSignInLink = Effect.fn("createSignInLink")(function* (
  email: string,
  origin: URL,
) {
  const { token } = yield* callAuth((auth) =>
    auth.api.issueSignInLink({ body: { email, origin: origin.origin } }),
  );
  return token;
});

/** The plugin's refusals that are about the link: used, expired, unknown or of a removed User. */
const linkRefusals: ReadonlySet<string | null> = new Set([
  "INVALID_TOKEN",
  "new_user_signup_disabled",
  "user_not_found",
]);

/**
 * Spends a Sign-in Link and signs its User in on the response to `request`, whose browser's
 * current session the new one replaces. Returns whether the link was valid.
 */
export const spendSignInLink = Effect.fn("spendSignInLink")(function* (
  token: string,
  request: Request,
) {
  const url = new URL(`${basePath}/magic-link/verify`, request.url);
  url.searchParams.set("token", token);
  // The body, which this request leaves out, is what these describe.
  const headers = new Headers(request.headers);
  headers.delete("content-type");
  headers.delete("content-length");
  const response = yield* callAuth((auth) => auth.handler(new Request(url, { headers })));
  if (response.ok) {
    yield* setCookies(response.headers);
    return true;
  }
  // The plugin refuses with a redirect that names the reason.
  const reason = URL.parse(response.headers.get("location") ?? "", url)?.searchParams.get("error");
  if (linkRefusals.has(reason ?? null)) {
    return false;
  }
  return yield* new AuthFailed({
    cause: new Error(`Redeeming a link answered ${response.status}`),
  });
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

/** Copies the cookies Better Auth set onto the response to the running request. */
const setCookies = (headers: Headers) => {
  const cookies = Cookies.fromSetCookie(headers.getSetCookie());
  return HttpEffect.appendPreResponseHandler((_request, answer) =>
    Effect.succeed(HttpServerResponse.mergeCookies(answer, cookies)),
  );
};

/**
 * Signs in a User that Haku has authenticated, by setting the session cookie on the response to
 * `request`, whose browser's current session the new one replaces. Returns whether the User exists.
 */
export const signIn = Effect.fn("signIn")(function* (
  request: Request,
  owner: { readonly userId: UserId; readonly organizationId?: OrganizationId },
) {
  const { response, headers } = yield* callAuth((auth) =>
    auth.api.startSession({ body: owner, headers: request.headers, returnHeaders: true }),
  );
  yield* setCookies(headers);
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
    const { socialProviders } = yield* callAuth((auth) => auth.$context);
    return [...routes, ...(socialProviders.length > 0 ? gitHubRoutes : [])].map(([method, path]) =>
      HttpRouter.route(method, `${basePath}${path}`, (request) =>
        Effect.provideContext(serve(request), services),
      ),
    );
  }),
);
