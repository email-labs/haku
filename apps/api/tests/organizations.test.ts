/** Lists and reads Organizations as Users, with sessions and API Keys. */

import { afterAll, expect, test } from "bun:test";
import { OrganizationId } from "@haku/id";
import { Schema } from "effect";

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
accessTests(api, "GET /v1/organizations/{id}", async (owner) => ({
  path: `/v1/organizations/${await api.createOrganization(owner)}`,
}));

const organizationList = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: OrganizationId.schema, name: Schema.String })),
  nextCursor: Schema.NullOr(Schema.String),
});

async function list(user: TestUser, query = "") {
  const response = await api.request({ path: `/v1/organizations${query}` }, user.session);
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(organizationList, { onExcessProperty: "error" })(
    await response.json(),
  );
}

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
