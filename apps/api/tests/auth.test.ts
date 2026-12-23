/** Exercises Better Auth through the management API: credentials, closed routes, fixed owners. */

import { afterAll, describe, expect, test } from "bun:test";
import { OrganizationId, RequestId, SessionId } from "@haku/id";
import { eq } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";

import { callAuth } from "../src/auth";
import { Registry } from "../src/database";
import { apiKeys, memberships, organizations, sessions, users } from "../src/schema";
import {
  type Credentials,
  expectProblem,
  origin,
  startManagementApi,
  type TestUser,
} from "./management";

const api = await startManagementApi();
afterAll(api.dispose);

const list = (credentials: Credentials) => api.request({ path: "/v1/organizations" }, credentials);

const auth = (path: string, credentials: Credentials, payload?: object) =>
  api.request(
    { path: `/api/auth${path}`, ...(payload === undefined ? {} : { payload }) },
    credentials,
  );

const createdKey = Schema.Struct({ id: Schema.String, key: Schema.String });

async function createKey(user: TestUser, body: object) {
  const response = await auth("/api-key/create", user.session, body);
  expect(response.status).toBe(200);
  const { id, key } = Schema.decodeUnknownSync(createdKey)(await response.json());
  return { id, bearer: { authorization: `Bearer ${key}` } };
}

const owners = (organizationId: OrganizationId) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ userId: memberships.userId, role: memberships.role })
        .from(memberships)
        .where(eq(memberships.organizationId, organizationId)),
    ),
  );

describe("sessions", () => {
  test("an expired session and one signed out are refused", async () => {
    const user = await api.createUser();
    expect((await list(user.session)).status).toBe(200);
    expect((await auth("/sign-out", user.session, {})).status).toBe(200);
    await expectProblem(await list(user.session), 401, "unauthorized");

    const other = await api.createUser();
    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry
          .update(sessions)
          .set({ expiresAt: new Date(0) })
          .where(eq(sessions.userId, other.id)),
      ),
    );
    await expectProblem(await list(other.session), 401, "unauthorized");
  });

  test("a management request does not extend a session whose cookie it cannot renew", async () => {
    const user = await api.createUser();
    // Old enough that Better Auth would refresh it.
    const expiresAt = new Date(Date.now() + 60_000);
    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.update(sessions).set({ expiresAt }).where(eq(sessions.userId, user.id)),
      ),
    );
    const response = await list(user.session);
    expect(response.status).toBe(200);
    const renewed = await auth("/get-session", user.session);
    expect(renewed.headers.getSetCookie().join()).toContain("session_token");
  });

  test("a public URL is the only origin a session may make changes from", async () => {
    const deployed = await startManagementApi({
      publicUrl: Option.some(new URL("https://haku.example.test")),
    });
    try {
      const user = await deployed.createUser();
      const id = await deployed.createOrganization(user);
      expect(user.session.cookie).toStartWith("__Secure-");
      const rename = (from: string) =>
        deployed.request(
          { path: `/v1/organizations/${id}`, method: "PATCH", payload: { name: "Renamed" } },
          { ...user.session, origin: from },
        );
      await expectProblem(await rename(origin), 403, "forbidden");
      expect((await rename("https://haku.example.test")).status).toBe(200);
      const signOut = (from: string) =>
        deployed.request(
          { path: "/api/auth/sign-out", payload: {} },
          { ...user.session, origin: from },
        );
      expect((await signOut(origin)).status).toBe(403);
      expect((await signOut("https://haku.example.test")).status).toBe(200);
    } finally {
      await deployed.dispose();
    }
  });
});

describe("API Keys", () => {
  test("a User creates read and full keys, lists them and revokes one at once", async () => {
    const user = await api.createUser();
    const read = await createKey(user, { name: "read" });
    const full = await createKey(user, { name: "full", configId: "user-full" });
    expect((await list(read.bearer)).status).toBe(200);
    expect((await list(full.bearer)).status).toBe(200);

    const keys = await (await auth("/api-key/list", user.session)).text();
    expect(keys).toContain(full.id);
    expect(keys).not.toContain(full.bearer.authorization.slice("Bearer ".length));

    const revoke = { keyId: full.id, configId: "user-full" };
    expect((await auth("/api-key/delete", user.session, revoke)).status).toBe(200);
    await expectProblem(await list(full.bearer), 401, "unauthorized");
    expect((await list(read.bearer)).status).toBe(200);
  });

  test("an expired key and a disabled one are refused", async () => {
    for (const state of [{ expiresAt: new Date(0) }, { enabled: false }]) {
      const user = await api.createUser();
      await api.runtime.runPromise(
        Registry.use((registry) =>
          registry.update(apiKeys).set(state).where(eq(apiKeys.referenceId, user.id)),
        ),
      );
      await expectProblem(await list(user.fullKey), 401, "unauthorized");
    }
  });

  test("a key issued for another kind of owner is refused", async () => {
    const user = await api.createUser();
    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry
          .update(apiKeys)
          .set({ configId: "organization" })
          .where(eq(apiKeys.referenceId, user.id)),
      ),
    );
    await expectProblem(await list(user.readKey), 401, "unauthorized");
  });

  test("a key is not limited to the plugin's 10 requests a day", async () => {
    const user = await api.createUser();
    for (let count = 0; count < 12; count += 1) {
      expect((await list(user.readKey)).status).toBe(200);
    }
  });

  test("a refused key does not fall back to the session sent with it", async () => {
    const user = await api.createUser();
    for (const authorization of ["Bearer unknown", "Basic dXNlcjpwYXNz", ""]) {
      await expectProblem(await list({ ...user.session, authorization }), 401, "unauthorized");
    }
  });
});

describe("a read key cannot obtain more access", () => {
  test("no key acts as a session on Better Auth's routes", async () => {
    const user = await api.createUser();
    for (const { authorization = "" } of [user.readKey, user.fullKey]) {
      const key = authorization.slice("Bearer ".length);
      for (const credentials of [
        { authorization },
        { "x-api-key": key },
        { cookie: `better-auth.session_token=${key}`, origin },
      ]) {
        const create = { configId: "user-full" };
        expect((await auth("/api-key/create", credentials, create)).status).toBe(401);
        expect((await auth("/api-key/list", credentials)).status).toBe(401);
        expect((await auth("/api-key/delete", credentials, { keyId: "key" })).status).toBe(401);
        expect(await (await auth("/get-session", credentials)).json()).toBeNull();
      }
    }
  });

  test("keys cannot be changed, and take no access, owner or limits from a client", async () => {
    const user = await api.createUser();
    const other = await api.createUser();
    const read = await createKey(user, { name: "read" });
    for (const credentials of [user.session, read.bearer]) {
      const response = await auth("/api-key/update", credentials, {
        keyId: read.id,
        configId: "user-full",
        permissions: { management: ["write"] },
      });
      await expectProblem(response, 404, "not-found");
    }
    for (const [body, status] of [
      [{ permissions: { management: ["write"] } }, 400],
      [{ rateLimitMax: 1 }, 400],
      [{ userId: other.id }, 401],
    ] as const) {
      expect((await auth("/api-key/create", user.session, body)).status).toBe(status);
    }
  });

  test("an unknown configuration gives a read key", async () => {
    const user = await api.createUser();
    const path = `/v1/organizations/${await api.createOrganization(user)}`;
    const { bearer } = await createKey(user, { configId: "administrator" });
    await expectProblem(
      await api.request({ path, method: "PATCH", payload: { name: "Renamed" } }, bearer),
      403,
      "forbidden",
    );
  });

  test("a User cannot revoke another User's key or create one from another origin", async () => {
    const user = await api.createUser();
    const other = await api.createUser();
    const key = await createKey(other, {});
    expect((await auth("/api-key/delete", user.session, { keyId: key.id })).status).toBe(404);
    expect((await list(key.bearer)).status).toBe(200);
    for (const from of [{}, { origin: "https://evil.example" }]) {
      const { cookie = "" } = user.session;
      expect((await auth("/api-key/create", { cookie, ...from }, {})).status).toBe(403);
    }
  });
});

/** The routes of Better Auth that are served. A test that needs one more must justify it here. */
const servedRoutes = [
  "/get-session",
  "/sign-out",
  // Signing in with GitHub, which `github-sign-in.test.ts` covers.
  "/sign-in/social",
  "/callback/:id",
  "/api-key/create",
  "/api-key/list",
  "/api-key/delete",
  // Which Organization `/` opens, for one the User owns.
  "/organization/set-active",
];

describe("Better Auth's other routes", () => {
  test("every route it defines is closed unless it is served on purpose", async () => {
    const { session } = api.administrator;
    const paths = await api.runtime.runPromise(
      callAuth(({ api: endpoints }) =>
        Promise.resolve(
          Object.values(endpoints).flatMap(({ path }: { path?: string }) =>
            path === undefined ? [] : [path],
          ),
        ),
      ),
    );
    expect(paths).toEqual(
      expect.arrayContaining([...servedRoutes, "/sign-up/email", "/magic-link/verify"]),
    );
    for (const path of paths.filter((defined) => !servedRoutes.includes(defined))) {
      await expectProblem(await auth(path, session), 404, "not-found");
      await expectProblem(await auth(path, session, {}), 404, "not-found");
    }
  });

  test("another spelling or method of an Organization route opens nothing", async () => {
    const owner = await api.createUser();
    const organizationId = await api.createOrganization(owner);
    const paths = await api.runtime.runPromise(
      callAuth(({ api: endpoints }) =>
        Promise.resolve(
          Object.values(endpoints).flatMap(({ path }: { path?: string }) =>
            path?.startsWith("/organization/") ? [path] : [],
          ),
        ),
      ),
    );
    expect(paths).toContain("/organization/set-active");
    const spellings = (path: string) => [
      `${path}/`,
      `/${path}`,
      path.replace("/organization/", "/organization//"),
      path.replace("/organization/", "/organization%2F"),
      path.replace("/organization/", "/%6Frganization/"),
      path.toUpperCase(),
      path.replace("/organization/", "/Organization/"),
      `${path};`,
      `${path}%00`,
    ];
    const request = (path: string, method: string) =>
      api.request(
        {
          path: `/api/auth${path}`,
          method,
          ...(method === "GET" ? {} : { payload: { organizationId } }),
        },
        owner.session,
      );
    const refused: [string, string][] = paths.flatMap((path) => {
      const served = path === "/organization/set-active";
      return [
        ...spellings(path).flatMap((spelling): [string, string][] => [
          [spelling, "GET"],
          [spelling, "POST"],
        ]),
        ...["GET", "PUT", "PATCH", "DELETE", ...(served ? [] : ["POST"])].map(
          (method): [string, string] => [path, method],
        ),
      ];
    });
    const answers = await Promise.all(
      refused.map(async ([path, method]) => {
        const response = await request(path, method);
        return `${method} ${path}: ${response.status}`;
      }),
    );
    expect(answers.filter((answer) => !answer.endsWith(": 404"))).toEqual([]);
    const session = await (await auth("/get-session", owner.session)).json();
    expect(session).toMatchObject({ session: { activeOrganizationId: null } });
  });

  test("nobody signs up, with or without a session", async () => {
    const email = `${crypto.randomUUID()}@example.test`;
    const body = {
      email,
      password: "correct horse battery",
      name: "Mallory",
      isAdministrator: true,
    };
    const { session } = await api.createUser();
    for (const path of [
      "/sign-up/email",
      "/sign-up/email/",
      "//sign-up/email",
      "/sign-up%2Femail",
      "/get-session/../sign-up/email",
      "/sign-in/email",
    ]) {
      for (const credentials of [{}, { origin }, session]) {
        await expectProblem(await auth(path, credentials, body), 404, "not-found");
      }
    }
    const found = await api.runtime.runPromise(
      Registry.use((registry) => registry.select().from(users).where(eq(users.email, email))),
    );
    expect(found).toEqual([]);
  });

  test("GitHub signs nobody in unless it is configured", async () => {
    const body = { provider: "github", callbackURL: "/sign-in", errorCallbackURL: "/sign-in" };
    expect((await auth("/sign-in/social", { origin }, body)).status).toBe(404);
    await expectProblem(await auth("/callback/google", {}), 404, "not-found");
  });

  test("a body over the server's limit is refused", async () => {
    const { session } = await api.createUser();
    const response = await auth("/api-key/create", session, { name: "a".repeat(5000) });
    expect(response.status).toBe(413);
  });

  test("a refusal keeps Better Auth's own body, with a Request ID", async () => {
    const { session } = await api.createUser();
    const response = await auth("/api-key/delete", session, { keyId: "unknown" });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "KEY_NOT_FOUND" });
    expect(RequestId.is(response.headers.get("x-request-id"))).toBe(true);
  });
});

describe("the active Organization", () => {
  const path = "/organization/set-active";
  const activeIn = async (credentials: Credentials) => {
    const response = await auth("/get-session", credentials);
    return Schema.decodeUnknownSync(
      Schema.Struct({
        session: Schema.Struct({ activeOrganizationId: Schema.NullOr(Schema.String) }),
      }),
    )(await response.json()).session.activeOrganizationId;
  };
  const setUp = async () => {
    const owner = await api.createUser();
    const other = await api.createUser();
    const first = await api.createOrganization(owner, "First");
    const second = await api.createOrganization(owner, "Second");
    const foreign = await api.createOrganization(other, "Foreign");
    expect((await auth(path, owner.session, { organizationId: second })).status).toBe(200);
    return { owner, other, first, second, foreign };
  };

  test("is one its User owns, in that session alone, and what their next session opens", async () => {
    const { owner, first, second } = await setUp();
    const elsewhere = await api.createSession(owner.id);
    expect(await activeIn(elsewhere)).toBe(second);
    expect((await auth(path, elsewhere, { organizationId: first })).status).toBe(200);
    expect(await activeIn(elsewhere)).toBe(first);
    expect(await activeIn(owner.session)).toBe(second);
    expect(await activeIn(await api.createSession(owner.id))).toBe(first);
  });

  test("is what the User opens again after signing out everywhere", async () => {
    const { owner, second } = await setUp();
    expect((await auth("/sign-out", owner.session, {})).status).toBe(200);
    expect(await activeIn(await api.createSession(owner.id))).toBe(second);
  });

  test("is never another User's, and a missing one is refused alike", async () => {
    const { owner, second, foreign } = await setUp();
    const answers = await Promise.all(
      [foreign, OrganizationId.make()].map(async (organizationId) => {
        const response = await auth(path, owner.session, { organizationId });
        return { status: response.status, body: await response.json() };
      }),
    );
    expect(answers[0]).toMatchObject({ status: 404, body: { code: "ORGANIZATION_NOT_FOUND" } });
    expect(answers[1]).toEqual(answers[0]);
    expect(await activeIn(owner.session)).toBe(second);
    expect(await activeIn(await api.createSession(owner.id))).toBe(second);
  });

  test("is set only by its ID, and never unset", async () => {
    const { owner, first, second, foreign } = await setUp();
    for (const body of [
      {},
      { organizationId: null },
      { organizationId: [first] },
      { organizationId: "first" },
      { organizationSlug: first },
      { organizationSlug: foreign },
    ]) {
      expect((await auth(path, owner.session, body)).status).toBe(404);
    }
    expect(await activeIn(owner.session)).toBe(second);
  });

  test("is not set from another origin, or without a session", async () => {
    const { owner, first, second } = await setUp();
    const { cookie = "" } = owner.session;
    for (const from of [{}, { origin: "https://evil.example" }]) {
      expect((await auth(path, { cookie, ...from }, { organizationId: first })).status).toBe(403);
    }
    for (const credentials of [{ origin }, { ...owner.fullKey, origin }]) {
      expect((await auth(path, credentials, { organizationId: first })).status).toBe(401);
    }
    expect((await auth(path, owner.session)).status).toBe(404);
    expect(await activeIn(owner.session)).toBe(second);
  });

  test.each(["sessions", "users"])(
    "changes for this session and the next one, or for neither when %s cannot be written",
    async (table) => {
      const { owner, first, second } = await setUp();
      const run = (statement: string) =>
        api.runtime.runPromise(Registry.use((registry) => registry.execute(statement)));
      const column = table === "sessions" ? "user_id" : "id";
      await run(`CREATE FUNCTION refuse_switch() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.${column} = '${owner.id}' THEN RAISE 'refused'; END IF;
          RETURN NEW;
        END $$`);
      await run(`CREATE TRIGGER refuse_switch BEFORE UPDATE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION refuse_switch()`);
      try {
        const response = await auth(path, owner.session, { organizationId: first });
        expect(response.status).toBe(500);
      } finally {
        await run(`DROP TRIGGER refuse_switch ON ${table}`);
        await run("DROP FUNCTION refuse_switch");
      }
      expect(await activeIn(owner.session)).toBe(second);
      expect(await activeIn(await api.createSession(owner.id))).toBe(second);
    },
  );

  test("ends as the same one for the session and the next, whatever is asked at once", async () => {
    const { owner, first, second } = await setUp();
    for (let round = 0; round < 10; round += 1) {
      const answers = await Promise.all(
        [first, second, first, second].map((organizationId) =>
          auth(path, owner.session, { organizationId }),
        ),
      );
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect(await activeIn(await api.createSession(owner.id))).toBe(await activeIn(owner.session));
    }
  });

  test("is refused alike when the API's own code asks for it", async () => {
    const { owner, second, foreign } = await setUp();
    const attempt = (organizationId: string) =>
      api.runtime.runPromise(
        callAuth((b) =>
          b.api.setActiveOrganization({
            headers: new Headers(owner.session),
            body: { organizationId },
          }),
        ).pipe(
          Effect.match({
            onFailure: ({ cause }) => (cause instanceof Error ? cause.message : "unknown"),
            onSuccess: () => "allowed",
          }),
        ),
      );
    expect(await attempt(second)).toBe("allowed");
    expect(await attempt(foreign)).toBe("Organization not found");
    expect(await attempt(OrganizationId.make())).toBe("Organization not found");
  });
});

describe("an Organization's owners", () => {
  const setUp = async () => {
    const { administrator } = api;
    const owner = await api.createUser();
    const other = await api.createUser();
    const organizationId = await api.createOrganization(owner);
    return { administrator, owner, other, organizationId };
  };

  test("are its User and the Administrator", async () => {
    const { administrator, owner, organizationId } = await setUp();
    const rows = await owners(organizationId);
    expect(rows).toContainEqual({ userId: owner.id, role: "owner" });
    expect(rows).toContainEqual({ userId: administrator.id, role: "owner" });

    const own = await api.createOrganization(administrator);
    expect((await owners(own)).filter(({ userId }) => userId === administrator.id)).toHaveLength(1);
  });

  test("are all added, or the Organization is not created", async () => {
    const { owner } = await setUp();
    const name = `Refused ${crypto.randomUUID()}`;
    const trigger = (statement: string) =>
      api.runtime.runPromise(Registry.use((registry) => registry.execute(statement)));
    // Refuses the Administrator's row, which is added after the Organization and its User's row.
    await trigger(`CREATE FUNCTION refuse_second_owner() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF (SELECT name FROM organizations WHERE id = NEW.organization_id) = '${name}'
          AND EXISTS (SELECT FROM memberships WHERE organization_id = NEW.organization_id)
        THEN RAISE 'refused'; END IF;
        RETURN NEW;
      END $$`);
    await trigger(`CREATE TRIGGER refuse_second_owner BEFORE INSERT ON memberships
      FOR EACH ROW EXECUTE FUNCTION refuse_second_owner()`);
    try {
      const outcome = await api.createOrganization(owner, name).then(
        () => "created",
        () => "refused",
      );
      expect(outcome).toBe("refused");
      const left = await api.runtime.runPromise(
        Registry.use((registry) =>
          registry.select().from(organizations).where(eq(organizations.name, name)),
        ),
      );
      expect(left).toEqual([]);
    } finally {
      await trigger("DROP TRIGGER refuse_second_owner ON memberships");
      await trigger("DROP FUNCTION refuse_second_owner");
    }
  });

  test("no route changes them, the slug or the Organization's existence", async () => {
    const { administrator, owner, other, organizationId } = await setUp();
    const before = await owners(organizationId);
    const requests: [string, object][] = [
      ["/organization/create", { name: "Second", slug: "second" }],
      ["/organization/update", { organizationId, data: { slug: "acme", name: "Renamed" } }],
      ["/organization/delete", { organizationId }],
      ["/organization/leave", { organizationId }],
      ["/organization/invite-member", { organizationId, email: other.email, role: "owner" }],
      ["/organization/accept-invitation", { invitationId: "inv" }],
      ["/organization/add-member", { organizationId, userId: other.id, role: "owner" }],
      ["/organization/remove-member", { organizationId, memberIdOrEmail: administrator.email }],
      ["/organization/update-member-role", { organizationId, memberId: "mem", role: "member" }],
      ["/delete-user", {}],
    ];
    for (const { session } of [owner, administrator, other]) {
      for (const [path, body] of requests) {
        await expectProblem(await auth(path, session, body), 404, "not-found");
      }
    }
    expect(await owners(organizationId)).toEqual(before);
    const response = await api.request(
      { path: `/v1/organizations/${organizationId}` },
      owner.session,
    );
    expect(await response.json()).toEqual({ id: organizationId, name: "Acme" });
  });

  test("the hooks refuse the same changes when the API's own code asks for them", async () => {
    const { administrator, owner, other, organizationId } = await setUp();
    const before = await owners(organizationId);
    const headers = new Headers(owner.session);
    const [administratorMembership] = await api.runtime.runPromise(
      Registry.use((registry) =>
        registry
          .select({ id: memberships.id })
          .from(memberships)
          .where(eq(memberships.userId, administrator.id)),
      ),
    );
    const memberId = administratorMembership?.id ?? "";
    const attempt = (call: Parameters<typeof callAuth<unknown>>[0]) =>
      api.runtime.runPromise(
        callAuth(call).pipe(
          Effect.match({
            onFailure: ({ cause }) => (cause instanceof Error ? cause.message : "unknown"),
            onSuccess: () => "allowed",
          }),
        ),
      );
    const role = "owner" as const;
    const refusals = await Promise.all([
      attempt((b) => b.api.leaveOrganization({ headers, body: { organizationId } })),
      attempt((b) => b.api.addMember({ body: { organizationId, userId: other.id, role } })),
      attempt((b) =>
        b.api.removeMember({ headers, body: { organizationId, memberIdOrEmail: memberId } }),
      ),
      attempt((b) =>
        b.api.updateMemberRole({ headers, body: { organizationId, memberId, role: "member" } }),
      ),
      attempt((b) =>
        b.api.createInvitation({ headers, body: { organizationId, email: other.email, role } }),
      ),
      attempt((b) => b.api.deleteOrganization({ headers, body: { organizationId } })),
      attempt((b) =>
        b.api.updateOrganization({ headers, body: { organizationId, data: { slug: "acme" } } }),
      ),
      attempt((b) => b.api.listOrganizations({ headers })),
      attempt((b) => b.api.getFullOrganization({ headers, query: { organizationId } })),
    ]);
    expect(new Set(refusals)).toEqual(new Set(["An Organization's owners cannot change"]));
    expect(await owners(organizationId)).toEqual(before);
  });
});

test("a session's ID and User are Haku IDs, and no client makes itself Administrator", async () => {
  const user = await api.createUser();
  const read = async () =>
    Schema.decodeUnknownSync(
      Schema.Struct({
        session: Schema.Struct({ id: SessionId.schema }),
        user: Schema.Struct({ id: Schema.Literal(user.id), isAdministrator: Schema.Boolean }),
      }),
    )(await (await auth("/get-session", user.session)).json());
  expect((await read()).user.isAdministrator).toBe(false);
  const promoted = await auth("/update-user", user.session, { isAdministrator: true });
  expect(promoted.status).toBe(404);
  expect((await read()).user.isAdministrator).toBe(false);
});
