/** Signs in the User who has a verified address of a GitHub account, and never creates one. */

import type { BetterAuthPlugin } from "@better-auth/core";
import type { OAuthProvider } from "@better-auth/core/oauth2";
import { github } from "@better-auth/core/social-providers";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { and, eq, inArray } from "drizzle-orm";
import { Data, Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { promiseRegistry } from "./database";
import { credentials, users } from "./schema";

/** The OAuth app that a deployment registered with GitHub. */
export type GitHubApp = {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
};

/** GitHub did not say whose account an access token is for. */
class GitHubUnavailable extends Data.TaggedError("GitHubUnavailable")<{
  readonly cause: unknown;
}> {}

const profile = Schema.Struct({ id: Schema.Int });
const emails = Schema.Array(Schema.Struct({ email: Schema.String, verified: Schema.Boolean }));

const read = <A, I>(accessToken: string, path: string, answer: Schema.Codec<A, I>) =>
  HttpClient.execute(
    HttpClientRequest.get(new URL(path, "https://api.github.com")).pipe(
      HttpClientRequest.bearerToken(accessToken),
      HttpClientRequest.setHeader("user-agent", "haku"),
    ),
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(answer)),
  );

/** Reads the ID of a GitHub account and the addresses GitHub has verified, in lower case. */
const readAccount = (accessToken: string) =>
  Effect.all(
    {
      profile: read(accessToken, "/user", profile),
      // The most GitHub puts on one page.
      emails: read(accessToken, "/user/emails?per_page=100", emails),
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.timeout("10 seconds"),
    Effect.mapError((cause) => new GitHubUnavailable({ cause })),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.map(({ profile: { id }, emails: all }) => ({
      id: String(id),
      verified: all.filter((email) => email.verified).map(({ email }) => email.toLowerCase()),
    })),
  );

/**
 * The address of the User a GitHub account signs in: the User it is linked to, or else the only
 * one who has a verified address of it. Better Auth asks GitHub for one address and would miss a
 * User who has another. If several Users match, none is chosen.
 */
async function findUserEmail(
  database: Effect.Success<ReturnType<typeof promiseRegistry>>,
  { id, verified }: Effect.Success<ReturnType<typeof readAccount>>,
) {
  const linked = await database
    .select({ email: users.email })
    .from(credentials)
    .innerJoin(users, eq(users.id, credentials.userId))
    .where(and(eq(credentials.providerId, "github"), eq(credentials.accountId, id)));
  const found =
    linked.length > 0
      ? linked
      : await database
          .select({ email: users.email })
          .from(users)
          .where(inArray(users.email, verified))
          .limit(2);
  return found.length === 1 ? found[0]?.email : undefined;
}

/** The console's page for signing in, which alone decides where a User returns to. */
const signInPage = Schema.String.check(Schema.isPattern(/^\/sign-in(?:\?[^#\\\s]*)?$/));

/** All that the console asks for. Better Auth would take more, such as scopes or a sign-up. */
const decodeSignInRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    provider: Schema.Literal("github"),
    callbackURL: signInPage,
    errorCallbackURL: signInPage,
  }),
  { onExcessProperty: "error" },
);

/** Adds GitHub sign-in to Better Auth. A refusal leads to sign-in's page with an `error`. */
export const gitHubSignIn = Effect.fn("gitHubSignIn")(function* (
  { clientId, clientSecret }: GitHubApp,
  database: Effect.Success<ReturnType<typeof promiseRegistry>>,
) {
  const run = Effect.runPromiseWith(yield* Effect.context<HttpClient.HttpClient>());
  const standard = github({
    clientId,
    clientSecret: Redacted.value(clientSecret),
    disableSignUp: true,
  });
  const provider: OAuthProvider<{ readonly id: string }> = {
    ...standard,
    validateAuthorizationCode: async (exchange) => {
      const tokens = await standard.validateAuthorizationCode(exchange);
      // Better Auth logs only what throws, and GitHub's answer could hold the code.
      if (tokens === null) {
        await run(
          Effect.logError(
            "GitHub did not accept a sign-in code. If this repeats, check HAKU_GITHUB_CLIENT_SECRET",
          ).pipe(Effect.annotateLogs({ event: "github_code_refused" })),
        );
      }
      return tokens;
    },
    accountSubject: ({ profile: { id } }) => id,
    getUserInfo: ({ accessToken = "" }) =>
      run(
        readAccount(accessToken).pipe(
          Effect.tapError(({ cause }) =>
            Effect.logError("GitHub did not identify an account").pipe(
              Effect.annotateLogs({
                event: "github_unavailable",
                failure: cause instanceof Error ? cause.name : typeof cause,
              }),
            ),
          ),
          Effect.option,
        ),
      ).then(async (account) => {
        if (Option.isNone(account)) {
          return null;
        }
        const { id, verified } = account.value;
        const email = await findUserEmail(database, account.value);
        return {
          user: { email, emailVerified: email !== undefined && verified.includes(email) },
          data: { id },
        };
      }),
  };
  return {
    id: "haku-github-sign-in",
    init: ({ socialProviders }) => ({
      context: { socialProviders: [...socialProviders, provider] },
      options: {
        onAPIError: { errorURL: "/sign-in" },
        // The account is only read while signing in, so none of its tokens is kept.
        account: { updateAccountOnSignIn: false },
        databaseHooks: {
          account: {
            create: {
              before: () =>
                Promise.resolve({
                  data: {
                    accessToken: null,
                    accessTokenExpiresAt: null,
                    refreshToken: null,
                    refreshTokenExpiresAt: null,
                    idToken: null,
                  },
                }),
            },
          },
        },
      },
    }),
    hooks: {
      before: [
        {
          matcher: ({ path }) => path === "/sign-in/social",
          handler: createAuthMiddleware(({ body }) =>
            Option.isSome(decodeSignInRequest(body))
              ? Promise.resolve()
              : Promise.reject(new APIError("BAD_REQUEST", { message: "Invalid sign-in request" })),
          ),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
});
