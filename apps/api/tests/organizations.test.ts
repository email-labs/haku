/** Lists, reads, creates and renames Organizations as Users, with sessions and API Keys. */

import { afterAll, expect, test } from "bun:test";
import { organization } from "@haku/contract/organizations";
import { OrganizationId, UserId } from "@haku/id";
import { Schema } from "effect";

import { Registry } from "../src/database";
import { deploymentSettings } from "../src/schema";
import { accessTests } from "./access";
import { expectProblem, startManagementApi, type TestUser } from "./management";

const api = await startManagementApi();
afterAll(api.dispose);

accessTests(
  api,
  "GET /v1/organizations",
  async (owner) => {
    await api.createOrganization(owner);
    return { path: "/v1/organizations" };
  },
  { anyCaller: true },
);
accessTests(
  api,
  "POST /v1/organizations",
  async (owner) => {
    await api.createOrganization(owner);
    return { path: "/v1/organizations", payload: { name: "Acme" } };
  },
  { anyCaller: true },
);
accessTests(api, "GET /v1/organizations/{id}", async (owner) => ({
  path: `/v1/organizations/${await api.createOrganization(owner)}`,
}));
accessTests(api, "PATCH /v1/organizations/{id}", async (owner) => ({
  path: `/v1/organizations/${await api.createOrganization(owner)}`,
  method: "PATCH",
  payload: { name: "Renamed" },
}));

const organizationList = Schema.Struct({
  data: Schema.Array(organization),
  nextCursor: Schema.NullOr(Schema.String),
});

const decodeOrganization = (body: unknown) =>
  Schema.decodeUnknownSync(organization, { onExcessProperty: "error" })(body);

async function list(user: TestUser, query = "") {
  const response = await api.request({ path: `/v1/organizations${query}` }, user.session);
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(organizationList, { onExcessProperty: "error" })(
    await response.json(),
  );
}

test("a User creates an Organization owned by themselves and the Administrator", async () => {
  const owner = await api.createUser();
  const other = await api.createUser();
  const created = await api.request(
    { path: "/v1/organizations", payload: { name: "Acme" } },
    owner.session,
  );
  expect(created.status).toBe(201);
  const body = decodeOrganization(await created.json());
  expect(body.name).toBe("Acme");

  const asOwner = await api.request({ path: `/v1/organizations/${body.id}` }, owner.session);
  expect(asOwner.status).toBe(200);
  expect(await asOwner.json()).toEqual(body);

  const asAdmin = await api.request(
    { path: `/v1/organizations/${body.id}` },
    api.administrator.session,
  );
  expect(asAdmin.status).toBe(200);
  expect(await asAdmin.json()).toEqual(body);

  await expectProblem(
    await api.request({ path: `/v1/organizations/${body.id}` }, other.session),
    404,
    "not-found",
  );
});

test("the Administrator can create an Organization for another User, and nobody else can", async () => {
  const target = await api.createUser();
  const other = await api.createUser();

  const forTarget = await api.request(
    { path: "/v1/organizations", payload: { name: "For Target", userId: target.id } },
    api.administrator.session,
  );
  expect(forTarget.status).toBe(201);
  const created = decodeOrganization(await forTarget.json());
  expect(created.name).toBe("For Target");
  expect((await list(target)).data).toEqual([created]);
  expect(
    (await api.request({ path: `/v1/organizations/${created.id}` }, api.administrator.session))
      .status,
  ).toBe(200);
  await expectProblem(
    await api.request({ path: `/v1/organizations/${created.id}` }, other.session),
    404,
    "not-found",
  );

  const forSelf = await api.request(
    { path: "/v1/organizations", payload: { name: "Admin Own", userId: api.administrator.id } },
    api.administrator.session,
  );
  expect(forSelf.status).toBe(201);
  expect(decodeOrganization(await forSelf.json()).name).toBe("Admin Own");

  await expectProblem(
    await api.request(
      { path: "/v1/organizations", payload: { name: "Ghost", userId: UserId.make() } },
      api.administrator.session,
    ),
    404,
    "not-found",
  );

  for (const userId of [target.id, other.id, UserId.make()]) {
    await expectProblem(
      await api.request(
        { path: "/v1/organizations", payload: { name: "Refused", userId } },
        other.session,
      ),
      403,
      "forbidden",
    );
  }
  expect((await list(other)).data).toEqual([]);
  expect((await list(target)).data).toEqual([created]);
});

test("turning off User Organization creation takes effect at once while the Administrator can still create", async () => {
  const user = await api.createUser();
  const setAllowed = (usersCanCreateOrganizations: boolean) =>
    api.runtime.runPromise(
      Registry.use((registry) =>
        registry
          .insert(deploymentSettings)
          .values({ singleton: true, usersCanCreateOrganizations })
          .onConflictDoUpdate({
            target: deploymentSettings.singleton,
            set: { usersCanCreateOrganizations },
          }),
      ),
    );
  try {
    await setAllowed(false);
    for (const credentials of [user.session, user.fullKey]) {
      await expectProblem(
        await api.request({ path: "/v1/organizations", payload: { name: "Blocked" } }, credentials),
        403,
        "forbidden",
      );
    }
    expect((await list(user)).data).toEqual([]);

    const adminOwn = await api.request(
      { path: "/v1/organizations", payload: { name: "Admin While Off" } },
      api.administrator.session,
    );
    expect(adminOwn.status).toBe(201);
    expect(decodeOrganization(await adminOwn.json()).name).toBe("Admin While Off");

    const adminForUser = await api.request(
      { path: "/v1/organizations", payload: { name: "For User While Off", userId: user.id } },
      api.administrator.session,
    );
    expect(adminForUser.status).toBe(201);
    const createdForUser = decodeOrganization(await adminForUser.json());
    expect((await list(user)).data).toEqual([createdForUser]);

    await setAllowed(true);
    const allowedAgain = await api.request(
      { path: "/v1/organizations", payload: { name: "Allowed Again" } },
      user.session,
    );
    expect(allowedAgain.status).toBe(201);
    expect(decodeOrganization(await allowedAgain.json()).name).toBe("Allowed Again");
  } finally {
    await api.runtime.runPromise(Registry.use((registry) => registry.delete(deploymentSettings)));
  }
});

test("renaming an Organization changes only its name and keeps its ID", async () => {
  const owner = await api.createUser();
  const id = await api.createOrganization(owner, "Before");

  const renamed = await api.request(
    { path: `/v1/organizations/${id}`, method: "PATCH", payload: { name: "After" } },
    owner.session,
  );
  expect(renamed.status).toBe(200);
  expect(decodeOrganization(await renamed.json())).toEqual({ id, name: "After" });

  const read = await api.request({ path: `/v1/organizations/${id}` }, owner.session);
  expect(await read.json()).toEqual({ id, name: "After" });
  expect((await list(owner)).data).toEqual([{ id, name: "After" }]);

  const byAdmin = await api.request(
    { path: `/v1/organizations/${id}`, method: "PATCH", payload: { name: "By Admin" } },
    api.administrator.session,
  );
  expect(byAdmin.status).toBe(200);
  expect(decodeOrganization(await byAdmin.json())).toEqual({ id, name: "By Admin" });
});

test("invalid create or rename payloads are bad requests that name the field", async () => {
  const owner = await api.createUser();
  const id = await api.createOrganization(owner);
  const cases: readonly [
    { readonly path: string; readonly method?: string; readonly payload: object },
    string,
  ][] = [
    [{ path: "/v1/organizations", payload: { name: "" } }, "payload.name"],
    [{ path: "/v1/organizations", payload: { name: "   " } }, "payload.name"],
    [{ path: "/v1/organizations", payload: { name: " Acme " } }, "payload.name"],
    [{ path: "/v1/organizations", payload: { name: "a".repeat(201) } }, "payload.name"],
    [{ path: "/v1/organizations", payload: { name: "Acme", userId: id } }, "payload.userId"],
    [{ path: `/v1/organizations/${id}`, method: "PATCH", payload: { name: "" } }, "payload.name"],
    [
      { path: `/v1/organizations/${id}`, method: "PATCH", payload: { name: "   " } },
      "payload.name",
    ],
  ];
  for (const [request, field] of cases) {
    const response = await api.request(request, owner.session);
    expect(response.status).toBe(400);
    const problem = Schema.decodeUnknownSync(
      Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
    )(await response.json());
    expect(problem.errors.map((error) => error.path.join("."))).toEqual([field]);
  }
});

test("an Organization is its ID and name, without the plugin's slug", async () => {
  const owner = await api.createUser();
  const id = await api.createOrganization(owner, "Acme");
  const response = await api.request({ path: `/v1/organizations/${id}` }, owner.session);
  expect(await response.json()).toEqual({ id, name: "Acme" });
  expect(await list(owner)).toEqual({ data: [{ id, name: "Acme" }], nextCursor: null });
});

test("pages follow each other without repeating or skipping an Organization", async () => {
  const owner = await api.createUser();
  const made: OrganizationId[] = [];
  for (let count = 0; count < 5; count += 1) {
    made.push(await api.createOrganization(owner));
  }
  const first = await list(owner, "?limit=2");
  const second = await list(owner, `?limit=2&cursor=${first.nextCursor}`);
  const third = await list(owner, `?limit=2&cursor=${second.nextCursor}`);
  expect([first, second, third].map(({ data }) => data.length)).toEqual([2, 2, 1]);
  expect(third.nextCursor).toBeNull();
  expect([first, second, third].flatMap(({ data }) => data.map(({ id }) => id))).toEqual(
    made.toSorted(),
  );
  expect((await list(owner, "?limit=5")).nextCursor).toBeNull();
});

test("a page holds 50 Organizations unless asked, and 100 at most", async () => {
  const owner = await api.createUser();
  await Promise.all(Array.from({ length: 101 }, () => api.createOrganization(owner)));
  expect((await list(owner)).data).toHaveLength(50);
  const largest = await list(owner, "?limit=100");
  expect(largest.data).toHaveLength(100);
  expect((await list(owner, `?limit=100&cursor=${largest.nextCursor}`)).data).toHaveLength(1);
});

test("an invalid limit, cursor or ID is a bad request that names the field", async () => {
  const { session } = await api.createUser();
  const cursor = (text: string) => Buffer.from(text).toString("base64url");
  for (const [path, field] of [
    ["?limit=0", "query.limit"],
    ["?limit=101", "query.limit"],
    ["?limit=1.5", "query.limit"],
    ["?cursor=*", "query.cursor"],
    [`?cursor=${cursor("org_1")}`, "query.cursor"],
    [`?cursor=${cursor("\0")}`, "query.cursor"],
    ["/acme", "params.organizationId"],
  ]) {
    const response = await api.request({ path: `/v1/organizations${path}` }, session);
    expect(response.status).toBe(400);
    const problem = Schema.decodeUnknownSync(
      Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
    )(await response.json());
    expect(problem.errors.map((error) => error.path.join("."))).toEqual([field ?? ""]);
  }
});

test("a caller without credentials is refused before its request is validated", async () => {
  await expectProblem(await api.request({ path: "/v1/organizations/acme" }), 401, "unauthorized");
});
