/** Exercises Better Auth through the management API: credentials, closed routes, fixed owners. */

import { afterAll, describe, expect, test } from "bun:test";
import { OrganizationId, RequestId, SessionId } from "@haku/id";
import { eq } from "drizzle-orm";
import { Authorization } from "@haku/contract/authorization";
import { organization } from "@haku/contract/organizations";
import { NotFound, ServerError } from "@haku/contract/problems";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
} from "effect/http-api";

import { callAuth } from "../src/auth";
import { authorizeCallers } from "../src/caller";
import { Registry } from "../src/database";
import { operationFailed } from "../src/failures";
import { requestBoundary } from "../src/management-api";
import { readOrganization } from "../src/organizations";
import { apiKeys, memberships, organizations, sessions, users } from "../src/schema";
import { accessTests } from "./access";
import {
  type Credentials,
  expectProblem,
  origin,
  requester,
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

/** An endpoint that changes something, declared as a management API resource would be. */
const changeApi = HttpApi.make("change")
  .add(
    HttpApiGroup.make("organizations")
      .add(
        HttpApiEndpoint.post("change", "/v1/organizations/:organizationId/change", {
          params: { organizationId: OrganizationId.schema },
          success: organization,
          error: [NotFound, ServerError],
        }),
      )
      .middleware(Authorization),
  )
  .middleware(HttpApiMiddleware.ProblemDetails);

const changing = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(changeApi).pipe(
    Layer.provide(
      HttpApiBuilder.group(changeApi, "organizations", (handlers) =>
        handlers.handle("change", ({ params }) =>
          readOrganization(params.organizationId).pipe(
            Effect.catchTag("EffectDrizzleQueryError", operationFailed),
          ),
        ),
      ),
    ),
    Layer.provide(authorizeCallers(Option.none())),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeedContext(await api.runtime.context()),
        HttpApiMiddleware.layerProblemDetails({ includeDetails: true }),
        requestBoundary,
        HttpServer.layerServices,
      ),
    ),
  ),
  { disableLogger: true },
);
afterAll(changing.dispose);
const changeRequest = requester((request) => changing.handler(request));

accessTests(
  { ...api, request: changeRequest },
  "an endpoint that changes something",
  async (owner) => ({
    path: `/v1/organizations/${await api.createOrganization(owner)}/change`,
    payload: {},
  }),
);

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
      expect(user.session.cookie).toStartWith("__Secure-");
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
    const path = `/v1/organizations/${await api.createOrganization(user)}/change`;
    const { bearer } = await createKey(user, { configId: "administrator" });
    await expectProblem(await changeRequest({ path, payload: {} }, bearer), 403, "forbidden");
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
  "/api-key/create",
  "/api-key/list",
  "/api-key/delete",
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
    expect(paths).toEqual(expect.arrayContaining([...servedRoutes, "/sign-up/email"]));
    for (const path of paths.filter((defined) => !servedRoutes.includes(defined))) {
      await expectProblem(await auth(path, session), 404, "not-found");
      await expectProblem(await auth(path, session, {}), 404, "not-found");
    }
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
      "/sign-in/social",
      "/callback/github",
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
