/** Signs Users in with GitHub through the management API's handler, against a stand-in for GitHub. */

import { afterAll, describe, expect, spyOn, test } from "bun:test";
import type { UserId } from "@haku/id";
import { eq, inArray } from "drizzle-orm";
import { Option, Schema } from "effect";

import { Registry } from "../src/database";
import { credentials, users } from "../src/schema";
import { type GitHubAccount, gitHubApp, startGitHub } from "./github";
import { expectProblem, origin, startManagementApi } from "./management";

const gitHub = startGitHub();
const api = await startManagementApi({ github: Option.some(gitHubApp) });
afterAll(async () => {
  await api.dispose();
  gitHub.stop();
});

const signInPage = "/sign-in?returnTo=%2Fdomains%3Fpage%3D2";

let accountIds = 1000;

/** A GitHub account with one address for each argument, the first of them primary and public. */
function account(...emails: { readonly email: string; readonly verified: boolean }[]) {
  accountIds += 1;
  return {
    id: accountIds,
    publicEmail: emails[0]?.email ?? null,
    emails: emails.map((email, index) => ({ ...email, primary: index === 0 })),
  } satisfies GitHubAccount;
}
const verified = (email: string) => ({ email, verified: true });
const unverified = (email: string) => ({ email, verified: false });
const newEmail = () => `${crypto.randomUUID()}@example.test`;

const start = (body: object = {}, headers: Record<string, string> = { origin }) =>
  api.request(
    {
      path: "/api/auth/sign-in/social",
      payload: {
        provider: "github",
        callbackURL: signInPage,
        errorCallbackURL: signInPage,
        ...body,
      },
    },
    headers,
  );

/** The cookies a browser sends after `response`, on top of those it had. */
function cookiesAfter(response: Response, had = "") {
  const jar = new Map(had === "" ? [] : had.split("; ").map((pair) => [pair.split("=")[0], pair]));
  for (const cookie of response.headers.getSetCookie()) {
    const [pair = ""] = cookie.split(";");
    if (/max-age=0/i.test(cookie)) {
      jar.delete(pair.split("=")[0]);
    } else {
      jar.set(pair.split("=")[0], pair);
    }
  }
  return [...jar.values()].join("; ");
}

const started = Schema.Struct({ url: Schema.String, redirect: Schema.Literal(true) });

/** Starts signing in and returns where GitHub sends the browser back to, and with what cookies. */
async function leave(had = "") {
  const response = await start({}, { origin, ...(had === "" ? {} : { cookie: had }) });
  expect(response.status).toBe(200);
  const { url } = Schema.decodeUnknownSync(started)(await response.json());
  const authorization = new URL(url);
  const back = new URL(authorization.searchParams.get("redirect_uri") ?? "");
  back.searchParams.set("state", authorization.searchParams.get("state") ?? "");
  return { authorization, back, cookie: cookiesAfter(response, had) };
}

const comeBack = (back: URL, cookie: string) =>
  api.request({ path: `${back.pathname}${back.search}` }, { cookie });

/** Signs in with a GitHub account, as a browser that has the cookies `had`. */
async function signIn(gitHubAccount: GitHubAccount, had = "") {
  const { back, cookie } = await leave(had);
  back.searchParams.set("code", gitHub.authorize(gitHubAccount));
  const response = await comeBack(back, cookie);
  expect(response.status).toBe(302);
  return { location: response.headers.get("location"), cookie: cookiesAfter(response, cookie) };
}

const session = Schema.NullOr(
  Schema.Struct({ user: Schema.Struct({ id: Schema.String, email: Schema.String }) }),
);

/** The ID of the User a browser with these cookies is signed in as. */
async function signedInAs(cookie: string) {
  const response = await api.request({ path: "/api/auth/get-session" }, { cookie });
  return Schema.decodeUnknownSync(session)(await response.json())?.user.id;
}

const usersWith = (...emails: string[]) =>
  api.runtime.runPromise(
    Registry.use((registry) => registry.select().from(users).where(inArray(users.email, emails))),
  );

const linksOf = (userId: UserId) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry.select().from(credentials).where(eq(credentials.userId, userId)),
    ),
  );

describe("a GitHub account", () => {
  test("signs in the User who has its verified address, and returns to sign-in's page", async () => {
    const user = await api.createUser();
    const { authorization } = await leave();
    expect(`${authorization.origin}${authorization.pathname}`).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(authorization.searchParams.get("client_id")).toBe(gitHubApp.clientId);
    expect(authorization.searchParams.get("redirect_uri")).toBe(
      `${origin}/api/auth/callback/github`,
    );
    const { location, cookie } = await signIn(account(verified(user.email)));
    expect(location).toBe(signInPage);
    expect(await signedInAs(cookie)).toBe(user.id);
  });

  test("signs in by any verified address, whichever GitHub shows first", async () => {
    const user = await api.createUser();
    const several = account(
      unverified(newEmail()),
      verified(newEmail()),
      verified(user.email.toUpperCase()),
    );
    for (const gitHubAccount of [
      several,
      { ...several, id: several.id + 1e6, publicEmail: null },
    ]) {
      const { location, cookie } = await signIn(gitHubAccount);
      expect(location).toBe(signInPage);
      expect(await signedInAs(cookie)).toBe(user.id);
    }
  });

  test("is refused and creates no User when no verified address belongs to one", async () => {
    const user = await api.createUser();
    const unknown = [newEmail(), newEmail()] as const;
    for (const gitHubAccount of [
      account(verified(unknown[0]), verified(unknown[1])),
      account(unverified(user.email)),
      account(verified(unknown[0]), unverified(user.email)),
      account(),
    ]) {
      const { location, cookie } = await signIn(gitHubAccount);
      expect(location).toBe(`${signInPage}&error=email_not_found`);
      expect(await signedInAs(cookie)).toBeUndefined();
    }
    expect(await usersWith(...unknown)).toEqual([]);
    expect(await linksOf(user.id)).toEqual([]);
  });

  test("is refused when its verified addresses belong to two Users", async () => {
    const first = await api.createUser();
    const second = await api.createUser();
    const { location, cookie } = await signIn(
      account(verified(first.email), verified(second.email)),
    );
    expect(location).toBe(`${signInPage}&error=email_not_found`);
    expect(await signedInAs(cookie)).toBeUndefined();
    expect(await linksOf(first.id)).toEqual([]);
    expect(await linksOf(second.id)).toEqual([]);
  });

  test("stays linked to its User when its addresses change", async () => {
    const user = await api.createUser();
    const other = await api.createUser();
    const gitHubAccount = account(verified(user.email));
    await signIn(gitHubAccount);
    for (const emails of [
      [],
      [{ ...verified(other.email), primary: true }],
      [
        { ...verified(user.email), primary: true },
        { ...verified(other.email), primary: false },
      ],
    ]) {
      const { cookie } = await signIn({ ...gitHubAccount, publicEmail: null, emails });
      expect(await signedInAs(cookie)).toBe(user.id);
    }
    expect(await linksOf(user.id)).toHaveLength(1);
  });

  test("leaves no token of GitHub in the registry", async () => {
    const user = await api.createUser();
    const gitHubAccount = account(verified(user.email));
    await signIn(gitHubAccount);
    await signIn(gitHubAccount);
    const links = await linksOf(user.id);
    expect(links).toMatchObject([
      {
        accountId: String(gitHubAccount.id),
        accessToken: null,
        refreshToken: null,
        idToken: null,
      },
    ]);
  });

  test("replaces the browser's session and leaves the User's others alone", async () => {
    const user = await api.createUser();
    const before = await signIn(account(verified((await api.createUser()).email)));
    const { cookie } = await signIn(account(verified(user.email)), before.cookie);
    expect(await signedInAs(cookie)).toBe(user.id);
    expect(await signedInAs(before.cookie)).toBeUndefined();
    expect(await signedInAs(user.session["cookie"] ?? "")).toBe(user.id);
  });
});

describe("a sign-in that GitHub does not complete", () => {
  test("returns to sign-in's page with the reason", async () => {
    const { back, cookie } = await leave();
    back.searchParams.set("error", "access_denied");
    const response = await comeBack(back, cookie);
    expect(response.headers.get("location")).toBe(`${signInPage}&error=access_denied`);
  });

  test("returns there when GitHub refuses the code or does not name the account", async () => {
    for (const [code, error] of [
      ["unknown", "invalid_code"],
      [gitHub.authorize("unavailable"), "unable_to_get_user_info"],
    ] as const) {
      const { back, cookie } = await leave();
      back.searchParams.set("code", code);
      const response = await comeBack(back, cookie);
      expect(response.headers.get("location")).toBe(`${signInPage}&error=${error}`);
      expect(await signedInAs(cookiesAfter(response, cookie))).toBeUndefined();
    }
  });

  test("is logged when GitHub refuses the code, without the code", async () => {
    const lines: string[] = [];
    const record = (...line: unknown[]) => {
      lines.push(Bun.inspect(line));
    };
    const spies = [
      spyOn(console, "log").mockImplementation(record),
      spyOn(console, "error").mockImplementation(record),
    ];
    try {
      const { back, cookie } = await leave();
      back.searchParams.set("code", "spent-code");
      await comeBack(back, cookie);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const output = lines.join("\n");
    expect(output).toContain("github_code_refused");
    expect(output).not.toContain("spent-code");
  });

  test("signs in no other browser and works once", async () => {
    const user = await api.createUser();
    const { back, cookie } = await leave();
    back.searchParams.set("code", gitHub.authorize(account(verified(user.email))));
    const elsewhere = await comeBack(back, "");
    expect(elsewhere.headers.get("location")).toBe(`${signInPage}&error=state_mismatch`);
    expect(await signedInAs(cookiesAfter(elsewhere))).toBeUndefined();

    expect((await comeBack(back, cookie)).headers.get("location")).toBe(signInPage);
    const again = await comeBack(back, cookie);
    expect(again.headers.get("location")).toStartWith("/sign-in?error=");
    expect(await signedInAs(cookiesAfter(again))).toBeUndefined();
  });
});

test("without a GitHub app, neither route of GitHub sign-in exists", async () => {
  const without = await startManagementApi();
  try {
    const payload = {
      provider: "github",
      callbackURL: "/sign-in",
      errorCallbackURL: "/sign-in",
    };
    for (const request of [
      { path: "/api/auth/sign-in/social", payload },
      { path: "/api/auth/callback/github?code=code&state=state" },
    ]) {
      await expectProblem(await without.request(request, { origin }), 404, "not-found");
    }
  } finally {
    await without.dispose();
  }
});

describe("starting to sign in", () => {
  test("returns only to sign-in's page, also after an error", async () => {
    for (const url of [
      "https://evil.test/",
      "//evil.test/",
      "/\\evil.test/",
      "/.//evil.test/",
      "/sign-in/../..//evil.test/",
      "/sign-in@evil.test/",
      `${origin}/sign-in`,
      "javascript:alert(1)",
      "",
    ]) {
      for (const field of ["callbackURL", "errorCallbackURL"]) {
        const { status } = await start({ [field]: url });
        expect([field, url, status >= 400 && status < 500]).toEqual([field, url, true]);
      }
    }
  });

  test("takes nothing else, such as a sign-up", async () => {
    for (const extra of [
      { requestSignUp: true },
      { newUserCallbackURL: "/sign-in" },
      { idToken: { token: "token", accessToken: "gho_token" } },
      { scopes: ["repo"] },
      { additionalData: { requestSignUp: true } },
      { provider: "google" },
    ]) {
      expect((await start(extra)).status).toBe(400);
    }
  });

  test("is refused from another origin", async () => {
    const { session: browser } = await api.createUser();
    const response = await start({}, { ...browser, origin: "https://evil.test" });
    expect(response.status).toBe(403);
  });
});
