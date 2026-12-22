/** Issues Sign-in Links with `haku sign-in-link` and spends them through the management API. */

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { setupAnswers } from "@haku/contract/setup";
import { OrganizationId } from "@haku/id";
import { eq, like, sql } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";

import { Registry } from "../src/database";
import { users, verifications } from "../src/schema";
import { issueSignInLink } from "../src/sign-in-links";
import { type Credentials, expectProblem, origin, startManagementApi } from "./management";

// Starting the command takes a while on a busy machine.
setDefaultTimeout(30_000);

const api = await startManagementApi();
afterAll(api.dispose);

/** Runs `haku sign-in-link` as its own process. Nothing listens, as after a crash of `api`. */
async function signInLink(email: string, settings: Record<string, string> = {}) {
  const command = Bun.spawn([process.execPath, "src/haku.ts", "sign-in-link", email], {
    cwd: `${import.meta.dir}/..`,
    env: { ...process.env, HAKU_AUTH_SECRET: "c".repeat(64), ...settings },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

const tokenIn = (url: URL) => new URLSearchParams(url.hash.slice(1)).get("token") ?? "";

/** Issues a link as the command does, without starting it, and returns the link's token. */
const issue = async (email: string) =>
  tokenIn(
    await api.runtime.runPromise(
      issueSignInLink({ email, origin: new URL(origin), returnTo: undefined }).pipe(
        Effect.map(({ url }) => url),
      ),
    ),
  );

const lookUp = (token: string) =>
  api.request({ path: "/v1/sign-in-links/lookups", payload: { token } });

const redeem = (token: string, credentials: Credentials = { origin }) =>
  api.request({ path: "/v1/sign-in-links/redemptions", payload: { token } }, credentials);

/** The credentials a browser holds after a response that signed it in. */
function signedIn(response: Response): Credentials {
  expect(response.status).toBe(204);
  const cookie = response.headers.getSetCookie().find((value) => value.includes("session_token="));
  expect(cookie).toContain("HttpOnly");
  return { cookie: cookie?.split(";")[0] ?? "", origin };
}

const session = Schema.NullOr(
  Schema.Struct({
    session: Schema.Struct({ activeOrganizationId: Schema.NullOr(OrganizationId.schema) }),
    user: Schema.Struct({ email: Schema.String }),
  }),
);

async function sessionOf(credentials: Credentials) {
  const response = await api.request({ path: "/api/auth/get-session" }, credentials);
  return Schema.decodeUnknownSync(session)(await response.json());
}

describe("haku sign-in-link", () => {
  test("prints only the URL to stdout, and its expiry in 10 minutes to stderr", async () => {
    const user = await api.createUser();
    const before = Date.now();
    const { code, stdout, stderr } = await signInLink(user.email.toUpperCase(), {
      HAKU_CONSOLE_PORT: "9123",
    });
    expect(code, stderr).toBe(0);
    const [printed = "", ...rest] = stdout.split("\n");
    expect(rest).toEqual([""]);
    const url = new URL(printed);
    expect(`${url.origin}${url.pathname}${url.search}`).toBe("http://localhost:9123/sign-in/link");
    const details = new URLSearchParams(url.hash.slice(1));
    expect(details.get("email")).toBe(user.email);

    const expiry = Date.parse(/^Expires (\S+)$/m.exec(stderr)?.[1] ?? "");
    const lifetime = 10 * 60 * 1000;
    expect(expiry).toBeGreaterThanOrEqual(before + lifetime - 1000);
    expect(expiry).toBeLessThanOrEqual(Date.now() + lifetime);
  });

  test("uses the public URL when one is set", async () => {
    const user = await api.createUser();
    const { stdout } = await signInLink(user.email, {
      HAKU_PUBLIC_URL: "https://haku.example.test",
    });
    expect(stdout).toStartWith("https://haku.example.test/sign-in/link#");
  });

  test("logs whose link it issued, and keeps the token out of the log and the registry", async () => {
    const user = await api.createUser();
    const { stdout, stderr } = await signInLink(user.email);
    const token = tokenIn(new URL(stdout.trim()));
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(stderr).toContain(user.id);
    expect(stderr).not.toContain(token);
    expect(stderr).not.toContain(user.email);
    const stored = await api.runtime.runPromise(
      Registry.use((registry) => registry.select().from(verifications)),
    );
    expect(stored.length).toBeGreaterThan(0);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  test("refuses an unknown address and creates no User", async () => {
    const email = `${crypto.randomUUID()}@example.test`;
    const { code, stdout, stderr } = await signInLink(email);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("No User has this email address");
    const found = await api.runtime.runPromise(
      Registry.use((registry) => registry.select().from(users).where(eq(users.email, email))),
    );
    expect(found).toEqual([]);
  });
});

describe("a Sign-in Link", () => {
  test("is read any number of times, then signs its User in once", async () => {
    const user = await api.createUser();
    const token = await issue(user.email);
    for (let count = 0; count < 2; count += 1) {
      const response = await lookUp(token);
      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await response.json()).toEqual({ name: "Test User", email: user.email });
    }
    expect((await sessionOf(signedIn(await redeem(token))))?.user.email).toBe(user.email);

    await expectProblem(await redeem(token), 404, "not-found");
    await expectProblem(await lookUp(token), 404, "not-found");
  });

  test("signs in a User at any address setup accepts", async () => {
    const unique = crypto.randomUUID();
    for (const email of [`o'b_c-d.${unique}+@xn--bcher-kva.example`, `${unique}-@a.b.test`]) {
      expect(Schema.is(setupAnswers.fields.administrator.fields.email)(email)).toBe(true);
      const user = await api.createUser({ email });
      const token = await issue(user.email);
      expect(await (await lookUp(token)).json()).toEqual({ name: "Test User", email });
      expect((await sessionOf(signedIn(await redeem(token))))?.user.email).toBe(email);
    }
  });

  test("signs in only one of several simultaneous confirmations", async () => {
    const token = await issue((await api.createUser()).email);
    const responses = await Promise.all(Array.from({ length: 5 }, () => redeem(token)));
    expect(responses.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      204, 404, 404, 404, 404,
    ]);
  });

  test("leaves the User's earlier links valid", async () => {
    const user = await api.createUser();
    const tokens = [await issue(user.email), await issue(user.email)];
    for (const token of tokens) {
      signedIn(await redeem(token));
    }
  });

  test("is refused once it expires, or when it never existed", async () => {
    const user = await api.createUser();
    const token = await issue(user.email);
    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry
          .update(verifications)
          .set({ expiresAt: new Date(0) })
          .where(like(verifications.value, `%${user.email}%`)),
      ),
    );
    for (const refused of [token, "unknown"]) {
      await expectProblem(await lookUp(refused), 404, "not-found");
      await expectProblem(await redeem(refused), 404, "not-found");
    }
  });

  test("replaces the browser's session and leaves other browsers signed in", async () => {
    const user = await api.createUser();
    const other = await api.createUser();
    const elsewhere = signedIn(await redeem(await issue(user.email)));
    const first = signedIn(await redeem(await issue(user.email)));

    const second = signedIn(await redeem(await issue(user.email), first));
    expect(await sessionOf(first)).toBeNull();
    expect((await sessionOf(second))?.user.email).toBe(user.email);

    // Also when the browser was signed in as someone else.
    const switched = signedIn(await redeem(await issue(other.email), second));
    expect(await sessionOf(second)).toBeNull();
    expect((await sessionOf(switched))?.user.email).toBe(other.email);
    expect((await sessionOf(elsewhere))?.user.email).toBe(user.email);
  });

  test("is not spent by a request from another origin", async () => {
    const user = await api.createUser();
    const token = await issue(user.email);
    for (const credentials of [{}, { origin: "https://evil.example" }]) {
      await expectProblem(await redeem(token, credentials), 403, "forbidden");
    }
    signedIn(await redeem(token));
  });

  test("opens the User's Organization, and after that the one they last had open", async () => {
    const user = await api.createUser();
    const nothing = signedIn(await redeem(await issue(user.email)));
    expect((await sessionOf(nothing))?.session.activeOrganizationId).toBeNull();

    const first = await api.createOrganization(user, "First");
    const second = await api.createOrganization(user, "Second");
    const opened = signedIn(await redeem(await issue(user.email)));
    expect((await sessionOf(opened))?.session.activeOrganizationId).toBe(first);

    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.execute(
          sql`UPDATE sessions SET active_organization_id = ${second}, updated_at = now() + interval '1 minute' WHERE active_organization_id = ${first}`,
        ),
      ),
    );
    const again = signedIn(await redeem(await issue(user.email)));
    expect((await sessionOf(again))?.session.activeOrganizationId).toBe(second);
  });
});

describe("GET /v1/status", () => {
  test("says without credentials which sign-in methods are on, and nothing else", async () => {
    const configured = await startManagementApi({ signInMethods: ["email", "github"] });
    try {
      const response = await configured.request({ path: "/v1/status" });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        setupComplete: expect.any(Boolean),
        signInMethods: ["email", "github"],
      });
    } finally {
      await configured.dispose();
    }
  });
});

test("a deployment with a public URL accepts a link only from there", async () => {
  const publicUrl = new URL("https://haku.example.test");
  const deployed = await startManagementApi({ publicUrl: Option.some(publicUrl) });
  try {
    const token = await issue((await deployed.createUser()).email);
    const from = (at: string) =>
      deployed.request(
        { path: "/v1/sign-in-links/redemptions", payload: { token } },
        { origin: at },
      );
    await expectProblem(await from(origin), 403, "forbidden");
    const response = await from(publicUrl.origin);
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie().join()).toContain("__Secure-");
  } finally {
    await deployed.dispose();
  }
});
