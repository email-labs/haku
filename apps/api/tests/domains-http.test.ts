/** Exercises adding, listing, verifying and deleting Domains over the management API. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { domain as domainSchema } from "@haku/contract/domains";
import { instance as instanceSchema, instanceDetails } from "@haku/contract/instances";
import { listOf } from "@haku/contract/lists";
import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import { eq, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { Registry } from "../src/database";
import { deploymentSettings, domainRoutes } from "../src/schema";
import {
  answer,
  decodeRecordChecksRequest,
  edgeHostname,
  recordChecksOf,
  startCompute,
} from "./compute";
import { accessTests } from "./access";
import { expectProblem, registryLockWaits, startManagementApi, type TestUser } from "./management";

const ownershipOutcomes = new Map<string, "passes" | "missing" | "mismatched" | "unknown">();
const mxOutcomes = new Map<string, "passes" | "missing" | "mismatched" | "unknown">();
const invalidDomainNames = new Set<string>();
const unavailableCheckDomains = new Set<string>();
const beforeCheckReply = new Map<string, () => Promise<void>>();

const outcomeKey = (instanceId: string, domain: string) => `${instanceId}:${domain}`;

const compute = startCompute({
  "/internal/check-records": async (request) => {
    const body = decodeRecordChecksRequest(request);
    await beforeCheckReply.get(body.domain)?.();
    if (invalidDomainNames.has(body.domain)) return answer(400);
    if (unavailableCheckDomains.has(body.domain)) return answer(503);
    const key = outcomeKey(body.instance_id, body.domain);
    return Response.json(
      recordChecksOf(body, {
        ownership: ownershipOutcomes.get(key) ?? ownershipOutcomes.get(body.domain) ?? "missing",
        mx: mxOutcomes.get(key) ?? mxOutcomes.get(body.domain) ?? "missing",
      }),
    );
  },
  "/internal/storage-usage": () => Response.json({ usage_bytes: "0" }),
});

const api = await startManagementApi({ computeUrl: compute.url });

const newDomain = () => `${crypto.randomUUID()}.example.test`;

beforeAll(async () => {
  await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .insert(deploymentSettings)
        .values({
          singleton: true,
          defaultStorageQuotasConfigured: true,
          defaultInstanceStorageLimitBytes: 10_737_418_240n,
          defaultMailAccountStorageDefaultBytes: 1_073_741_824n,
        })
        .onConflictDoUpdate({
          target: deploymentSettings.singleton,
          set: {
            defaultStorageQuotasConfigured: true,
            defaultInstanceStorageLimitBytes: 10_737_418_240n,
            defaultMailAccountStorageDefaultBytes: 1_073_741_824n,
          },
        }),
    ),
  );
});

afterAll(async () => {
  try {
    await api.runtime.runPromise(Registry.use((registry) => registry.delete(deploymentSettings)));
  } finally {
    await api.dispose();
    await compute.stop(true);
  }
});

const domainList = Schema.Struct({
  data: Schema.Array(domainSchema),
  nextCursor: Schema.NullOr(Schema.String),
});

const decodeInstance = (body: unknown) =>
  Schema.decodeUnknownSync(instanceSchema, { onExcessProperty: "error" })(body);

const decodeDomain = (body: unknown) =>
  Schema.decodeUnknownSync(domainSchema, { onExcessProperty: "error" })(body);

async function createInstanceFor(
  owner: TestUser,
  organizationId: OrganizationId,
  domain = newDomain(),
) {
  const response = await api.request(
    { path: `/v1/organizations/${organizationId}/instances`, payload: { domain } },
    owner.session,
  );
  expect(response.status).toBe(201);
  return decodeInstance(await response.json());
}

async function addDomainFor(owner: TestUser, instanceId: InstanceId, name = newDomain()) {
  const response = await api.request(
    { path: `/v1/instances/${instanceId}/domains`, payload: { name } },
    owner.session,
  );
  expect(response.status).toBe(201);
  return decodeDomain(await response.json());
}

async function listDomains(owner: TestUser, instanceId: InstanceId, query = "") {
  const response = await api.request(
    { path: `/v1/instances/${instanceId}/domains${query}` },
    owner.session,
  );
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(domainList, { onExcessProperty: "error" })(await response.json());
}

accessTests(api, "GET /v1/instances/{id}/domains", async (owner) => {
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  return { path: `/v1/instances/${inst.id}/domains` };
});

accessTests(api, "POST /v1/instances/{id}/domains", async (owner) => {
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  return { path: `/v1/instances/${inst.id}/domains`, payload: { name: newDomain() } };
});

accessTests(api, "POST /v1/domains/{id}/record-checks", async (owner) => {
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  return { path: `/v1/domains/${inst.primaryDomain.id}/record-checks`, method: "POST" };
});

test("adding a Domain creates a pending non-primary Domain with its Required Records and does not route it", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const rawName = `Mixed.${newDomain()}`;
  const expectedName = rawName.toLowerCase();

  const added = await addDomainFor(owner, inst.id, rawName);
  expect(DomainId.is(added.id)).toBe(true);
  expect(added.instanceId).toBe(inst.id);
  expect(added.name).toBe(expectedName);
  expect(added.status).toBe("pending");
  expect(added.isPrimary).toBe(false);
  expect(added.requiredRecords).toHaveLength(2);
  expect(added.requiredRecords.find((record) => record.purpose === "ownership")).toMatchObject({
    purpose: "ownership",
    type: "TXT",
    name: `_haku.${expectedName}`,
    check: { foundValue: null, result: "missing" },
  });
  expect(added.requiredRecords.find((record) => record.purpose === "mx")).toMatchObject({
    purpose: "mx",
    type: "MX",
    name: expectedName,
    expectedValue: edgeHostname,
    check: { foundValue: null, result: "missing" },
  });

  // Not yet admitted to mail routing.
  const routed = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ domain: domainRoutes.domain })
        .from(domainRoutes)
        .where(eq(domainRoutes.domain, expectedName)),
    ),
  );
  expect(routed).toEqual([]);
});

test("listing Domains pages oldest first and filters by name", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const second = await addDomainFor(owner, inst.id);
  const third = await addDomainFor(owner, inst.id);

  const page1 = await listDomains(owner, inst.id, "?limit=2");
  expect(page1.data.map((item) => item.id)).toEqual([inst.primaryDomain.id, second.id]);
  expect(page1.data[0]?.isPrimary).toBe(true);
  expect(page1.data[1]?.isPrimary).toBe(false);
  expect(page1.nextCursor).not.toBeNull();

  const page2 = await listDomains(owner, inst.id, `?limit=2&cursor=${page1.nextCursor}`);
  expect(page2.data.map((item) => item.id)).toEqual([third.id]);
  expect(page2.nextCursor).toBeNull();

  // Filter by exact name (case-insensitive ASCII).
  const byName = await listDomains(
    owner,
    inst.id,
    `?name=${encodeURIComponent(second.name.toUpperCase())}`,
  );
  expect(byName.data.map((item) => item.id)).toEqual([second.id]);
  expect(byName.nextCursor).toBeNull();

  // Unknown name returns an empty page.
  const empty = await listDomains(owner, inst.id, `?name=${encodeURIComponent(newDomain())}`);
  expect(empty).toEqual({ data: [], nextCursor: null });
});

test("adding a Domain the Instance already has answers Conflict with existingId", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);

  // Repeat of pending Primary Domain.
  const repeatPending = await api.request(
    {
      path: `/v1/instances/${inst.id}/domains`,
      payload: { name: inst.primaryDomain.name.toUpperCase() },
    },
    owner.session,
  );
  expect(repeatPending.status).toBe(409);
  expect(await repeatPending.json()).toMatchObject({
    status: 409,
    type: "https://haku.example/problems/conflict",
    existingId: inst.primaryDomain.id,
  });

  // Admit the Domain, then repeat again: still returns Conflict with existingId.
  ownershipOutcomes.set(inst.primaryDomain.name, "passes");
  const checked = await api.request(
    { path: `/v1/domains/${inst.primaryDomain.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(checked.status).toBe(200);
  expect(decodeDomain(await checked.json()).status).toBe("admitted");

  const repeatAdmitted = await api.request(
    { path: `/v1/instances/${inst.id}/domains`, payload: { name: inst.primaryDomain.name } },
    owner.session,
  );
  expect(repeatAdmitted.status).toBe(409);
  expect(await repeatAdmitted.json()).toMatchObject({
    status: 409,
    type: "https://haku.example/problems/conflict",
    existingId: inst.primaryDomain.id,
  });
});

test("of two overlapping adds of one Domain, one succeeds and the other gets Conflict with its ID", async () => {
  const owner = await api.createUser();
  const inst = await createInstanceFor(owner, await api.createOrganization(owner));
  const name = newDomain();
  const add = () =>
    api.request({ path: `/v1/instances/${inst.id}/domains`, payload: { name } }, owner.session);

  // Neither add can insert the Domain until both have found it missing.
  const { both } = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry.transaction((transaction) =>
        Effect.gen(function* () {
          yield* transaction.execute(sql`LOCK TABLE domain_claims IN SHARE MODE`);
          const both = Promise.all([add(), add()]);
          yield* Effect.promise(() => registryLockWaits(api, 2));
          return { both };
        }),
      ),
    ),
  );

  const responses = await both;
  const added = responses.find(({ status }) => status === 201);
  const refused = responses.find(({ status }) => status !== 201);
  const domain = decodeDomain(await added?.json());
  expect(refused?.status).toBe(409);
  expect(await refused?.json()).toMatchObject({
    type: "https://haku.example/problems/conflict",
    existingId: domain.id,
  });
  expect((await listDomains(owner, inst.id, `?name=${name}`)).data).toEqual([domain]);
});

test("POST /v1/domains/{id}/record-checks admits on passing ownership TXT with same ID even when MX fails", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const added = await addDomainFor(owner, inst.id);

  // Failing ownership TXT keeps the Domain pending and saves the updated check.
  ownershipOutcomes.set(added.name, "mismatched");
  mxOutcomes.set(added.name, "mismatched");
  const failed = await api.request(
    { path: `/v1/domains/${added.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(failed.status).toBe(200);
  const failedBody = decodeDomain(await failed.json());
  expect(failedBody.id).toBe(added.id);
  expect(failedBody.status).toBe("pending");
  expect(failedBody.requiredRecords.find((r) => r.purpose === "ownership")?.check?.result).toBe(
    "mismatched",
  );

  // Passing ownership TXT admits in the same request even with a mismatched MX record.
  ownershipOutcomes.set(added.name, "passes");
  mxOutcomes.set(added.name, "mismatched");
  const admitted = await api.request(
    { path: `/v1/domains/${added.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(admitted.status).toBe(200);
  const admittedBody = decodeDomain(await admitted.json());
  expect(admittedBody.id).toBe(added.id);
  expect(admittedBody.status).toBe("admitted");
  expect(admittedBody.requiredRecords.find((r) => r.purpose === "ownership")?.check?.result).toBe(
    "passes",
  );
  expect(admittedBody.requiredRecords.find((r) => r.purpose === "mx")?.check?.result).toBe(
    "mismatched",
  );

  // Routed in domain_routes for this Instance.
  const routed = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ instanceId: domainRoutes.instanceId })
        .from(domainRoutes)
        .where(eq(domainRoutes.domain, added.name)),
    ),
  );
  expect(routed).toEqual([{ instanceId: inst.id }]);
});

test("when two Instances have a Domain pending, only the first to pass is admitted and the other gets Conflict", async () => {
  const ownerA = await api.createUser();
  const ownerB = await api.createUser();
  const orgA = await api.createOrganization(ownerA);
  const orgB = await api.createOrganization(ownerB);
  const instA = await createInstanceFor(ownerA, orgA);
  const instB = await createInstanceFor(ownerB, orgB);

  const shared = newDomain();
  const domA = await addDomainFor(ownerA, instA.id, shared);
  const domB = await addDomainFor(ownerB, instB.id, shared);
  expect(domA.status).toBe("pending");
  expect(domB.status).toBe("pending");

  // First Instance passes ownership TXT and is admitted.
  ownershipOutcomes.set(outcomeKey(instA.id, shared), "passes");
  const winResponse = await api.request(
    { path: `/v1/domains/${domA.id}/record-checks`, method: "POST" },
    ownerA.session,
  );
  expect(winResponse.status).toBe(200);
  expect(decodeDomain(await winResponse.json()).status).toBe("admitted");

  // Second Instance gets Conflict without existingId or naming the other Instance.
  ownershipOutcomes.set(outcomeKey(instB.id, shared), "passes");
  const loseResponse = await api.request(
    { path: `/v1/domains/${domB.id}/record-checks`, method: "POST" },
    ownerB.session,
  );
  expect(loseResponse.status).toBe(409);
  const loseProblem = await loseResponse.json();
  expect(loseProblem).toMatchObject({
    status: 409,
    type: "https://haku.example/problems/conflict",
  });
  expect(loseProblem).not.toHaveProperty("existingId");
  expect(JSON.stringify(loseProblem)).not.toContain(instA.id);
  expect(JSON.stringify(loseProblem)).not.toContain(domA.id);

  // Adding the already-admitted Domain to a third Instance also returns Conflict without existingId.
  const instC = await createInstanceFor(ownerB, orgB);
  const addAdmitted = await api.request(
    { path: `/v1/instances/${instC.id}/domains`, payload: { name: shared } },
    ownerB.session,
  );
  expect(addAdmitted.status).toBe(409);
  const addProblem = await addAdmitted.json();
  expect(addProblem).toMatchObject({
    status: 409,
    type: "https://haku.example/problems/conflict",
  });
  expect(addProblem).not.toHaveProperty("existingId");
});

test("creating an Instance with a Domain another Instance holds answers what adding it does, and writes nothing", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const holder = await createInstanceFor(owner, org);
  const other = await createInstanceFor(owner, org);
  const admit = async ({ id, name }: typeof domainSchema.Type) => {
    ownershipOutcomes.set(outcomeKey(holder.id, name), "passes");
    const checked = await api.request(
      { path: `/v1/domains/${id}/record-checks`, method: "POST" },
      owner.session,
    );
    expect(decodeDomain(await checked.json()).status).toBe("admitted");
  };
  const admitDuringNextCheck = (domain: typeof domainSchema.Type) => {
    beforeCheckReply.set(domain.name, async () => {
      // Admitting it asks Compute too, which must not wait for itself.
      beforeCheckReply.delete(domain.name);
      await admit(domain);
    });
  };
  const create = (domain: string) =>
    api.request({ path: `/v1/organizations/${org}/instances`, payload: { domain } }, owner.session);
  const add = (name: string) =>
    api.request({ path: `/v1/instances/${other.id}/domains`, payload: { name } }, owner.session);

  const heldBefore = await addDomainFor(owner, holder.id);
  await admit(heldBefore);
  const heldWhileCreating = await addDomainFor(owner, holder.id);
  admitDuringNextCheck(heldWhileCreating);
  const heldWhileAdding = await addDomainFor(owner, holder.id);
  admitDuringNextCheck(heldWhileAdding);

  for (const response of [
    await create(heldBefore.name),
    await add(heldBefore.name),
    await create(heldWhileCreating.name),
    await add(heldWhileAdding.name),
  ]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      type: "https://haku.example/problems/conflict",
      status: 409,
      title: "The request conflicts with the current state",
      detail: "This Domain is already admitted to another Instance",
    });
  }

  const listed = await api.request({ path: `/v1/organizations/${org}/instances` }, owner.session);
  const { data } = Schema.decodeUnknownSync(listOf(instanceSchema))(await listed.json());
  expect(data.map(({ id }) => id)).toEqual([holder.id, other.id]);
  expect((await listDomains(owner, other.id)).data.map(({ id }) => id)).toEqual([
    other.primaryDomain.id,
  ]);
});

test("creating an Instance leaves its first Domain pending even when the ownership record passes", async () => {
  const owner = await api.createUser();
  const name = newDomain();
  ownershipOutcomes.set(name, "passes");
  const created = await createInstanceFor(owner, await api.createOrganization(owner), name);
  expect(created.primaryDomain.status).toBe("pending");

  const { data } = await listDomains(owner, created.id);
  expect(data).toMatchObject([
    {
      status: "pending",
      requiredRecords: [{ purpose: "ownership", check: { result: "passes" } }, { purpose: "mx" }],
    },
  ]);
});

test("a Domain two Instances have reads as admitted for the one that holds it and pending for the other", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const shared = newDomain();
  const holder = await createInstanceFor(owner, org, shared);
  const other = await createInstanceFor(owner, org, shared);
  ownershipOutcomes.set(outcomeKey(holder.id, shared), "passes");
  const checked = await api.request(
    { path: `/v1/domains/${holder.primaryDomain.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(checked.status).toBe(200);

  const requestJson = async (request: Parameters<typeof api.request>[0]): Promise<unknown> => {
    const response = await api.request(request, owner.session);
    expect(response.status).toBe(200);
    return response.json();
  };
  const statusesFor = async ({ id, primaryDomain }: typeof instanceSchema.Type) => {
    const path = `/v1/instances/${id}`;
    const payload = { primaryDomainId: primaryDomain.id };
    const listedInstances = Schema.decodeUnknownSync(listOf(instanceSchema))(
      await requestJson({ path: `/v1/organizations/${org}/instances` }),
    );
    return {
      readDomain: decodeDomain(await requestJson({ path: `/v1/domains/${primaryDomain.id}` }))
        .status,
      listDomains: (await listDomains(owner, id)).data.map(({ status }) => status),
      readInstance: Schema.decodeUnknownSync(instanceDetails)(await requestJson({ path }))
        .primaryDomain.status,
      listInstances: listedInstances.data
        .filter((listed) => listed.id === id)
        .map((listed) => listed.primaryDomain.status),
      updateInstance: decodeInstance(await requestJson({ path, method: "PATCH", payload }))
        .primaryDomain.status,
    };
  };

  expect(await statusesFor(holder)).toEqual({
    readDomain: "admitted",
    listDomains: ["admitted"],
    readInstance: "admitted",
    listInstances: ["admitted"],
    updateInstance: "admitted",
  });
  expect(await statusesFor(other)).toEqual({
    readDomain: "pending",
    listDomains: ["pending"],
    readInstance: "pending",
    listInstances: ["pending"],
    updateInstance: "pending",
  });
});

test("concurrent record checks on two Instances admit only one and return Conflict to the other", async () => {
  const ownerA = await api.createUser();
  const ownerB = await api.createUser();
  const orgA = await api.createOrganization(ownerA);
  const orgB = await api.createOrganization(ownerB);
  const instA = await createInstanceFor(ownerA, orgA);
  const instB = await createInstanceFor(ownerB, orgB);

  const shared = newDomain();
  const domA = await addDomainFor(ownerA, instA.id, shared);
  const domB = await addDomainFor(ownerB, instB.id, shared);

  ownershipOutcomes.set(shared, "passes");
  let arrived = 0;
  let release: () => void = () => {};
  const bothAtCompute = new Promise<void>((resolve) => {
    release = resolve;
  });
  beforeCheckReply.set(shared, async () => {
    arrived += 1;
    if (arrived === 2) {
      release();
    }
    await bothAtCompute;
  });

  try {
    const [resA, resB] = await Promise.all([
      api.request({ path: `/v1/domains/${domA.id}/record-checks`, method: "POST" }, ownerA.session),
      api.request({ path: `/v1/domains/${domB.id}/record-checks`, method: "POST" }, ownerB.session),
    ]);
    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const loser = resA.status === 409 ? resA : resB;
    const loserBody = await loser.json();
    expect(loserBody).toMatchObject({
      status: 409,
      type: "https://haku.example/problems/conflict",
    });
    expect(loserBody).not.toHaveProperty("existingId");
  } finally {
    beforeCheckReply.delete(shared);
  }
});

test("when Compute is unavailable, record checks answer Unavailable and saved checks are unchanged", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const added = await addDomainFor(owner, inst.id);

  // Run one check so we have known saved results and timestamps.
  ownershipOutcomes.set(added.name, "mismatched");
  const initial = await api.request(
    { path: `/v1/domains/${added.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(initial.status).toBe(200);
  const savedBefore = decodeDomain(await initial.json());

  // Make Compute unavailable and run checks again.
  unavailableCheckDomains.add(added.name);
  try {
    const failed = await api.request(
      { path: `/v1/domains/${added.id}/record-checks`, method: "POST" },
      owner.session,
    );
    await expectProblem(failed, 503, "unavailable");

    // Saved checks are unchanged.
    const readAfter = await api.request({ path: `/v1/domains/${added.id}` }, owner.session);
    expect(readAfter.status).toBe(200);
    expect(decodeDomain(await readAfter.json())).toEqual(savedBefore);
  } finally {
    unavailableCheckDomains.delete(added.name);
  }

  // Adding a new Domain when Compute is unavailable returns 503 and saves nothing.
  const blocked = newDomain();
  unavailableCheckDomains.add(blocked);
  try {
    const addFailed = await api.request(
      { path: `/v1/instances/${inst.id}/domains`, payload: { name: blocked } },
      owner.session,
    );
    await expectProblem(addFailed, 503, "unavailable");
    const listed = await listDomains(owner, inst.id, `?name=${encodeURIComponent(blocked)}`);
    expect(listed.data).toEqual([]);
  } finally {
    unavailableCheckDomains.delete(blocked);
  }
});

test("Compute rejecting an invalid Domain name returns BadRequest naming payload.name", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const bad = newDomain();
  invalidDomainNames.add(bad);
  try {
    const response = await api.request(
      { path: `/v1/instances/${inst.id}/domains`, payload: { name: bad } },
      owner.session,
    );
    expect(response.status).toBe(400);
    const problem = Schema.decodeUnknownSync(
      Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
    )(await response.json());
    expect(problem.errors.map((error) => error.path.join("."))).toEqual(["payload.name"]);
  } finally {
    invalidDomainNames.delete(bad);
  }
});

test("invalid payloads, queries and IDs are bad requests; unknown valid IDs are not found", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const cursor = (text: string) => Buffer.from(text).toString("base64url");
  const cases: readonly [
    { readonly path: string; readonly method?: string; readonly payload?: object },
    string,
  ][] = [
    [{ path: `/v1/instances/${inst.id}/domains`, payload: { name: "" } }, "payload.name"],
    [{ path: `/v1/instances/${inst.id}/domains`, payload: { name: " a.test " } }, "payload.name"],
    [{ path: `/v1/instances/${inst.id}/domains?limit=0` }, "query.limit"],
    [{ path: `/v1/instances/${inst.id}/domains?limit=101` }, "query.limit"],
    [{ path: `/v1/instances/${inst.id}/domains?cursor=${cursor("dom_1")}` }, "query.cursor"],
    [{ path: `/v1/instances/${inst.id}/domains?name=` }, "query.name"],
    [{ path: "/v1/instances/not-an-instance/domains" }, "params.instanceId"],
    [{ path: "/v1/domains/not-a-domain/record-checks", method: "POST" }, "params.domainId"],
  ];
  for (const [request, field] of cases) {
    const response = await api.request(request, owner.session);
    expect(response.status).toBe(400);
    const problem = Schema.decodeUnknownSync(
      Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
    )(await response.json());
    expect(problem.errors.map((error) => error.path.join("."))).toEqual([field]);
  }

  await expectProblem(
    await api.request({ path: `/v1/instances/${InstanceId.make()}/domains` }, owner.session),
    404,
    "not-found",
  );
  await expectProblem(
    await api.request(
      { path: `/v1/instances/${InstanceId.make()}/domains`, payload: { name: newDomain() } },
      owner.session,
    ),
    404,
    "not-found",
  );
  await expectProblem(
    await api.request(
      { path: `/v1/domains/${DomainId.make()}/record-checks`, method: "POST" },
      owner.session,
    ),
    404,
    "not-found",
  );
});

const deleteDomain = (owner: TestUser, id: DomainId) =>
  api.request({ path: `/v1/domains/${id}`, method: "DELETE" }, owner.session);

const routesOf = (name: string) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ instanceId: domainRoutes.instanceId })
        .from(domainRoutes)
        .where(eq(domainRoutes.domain, name)),
    ),
  );

test("deleting a pending or admitted Domain removes it, stops its routing and frees its name", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const pending = await addDomainFor(owner, inst.id);
  const admitted = await addDomainFor(owner, inst.id);
  ownershipOutcomes.set(admitted.name, "passes");
  await api.request(
    { path: `/v1/domains/${admitted.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(await routesOf(admitted.name)).toEqual([{ instanceId: inst.id }]);

  for (const domain of [pending, admitted]) {
    const deleted = await deleteDomain(owner, domain.id);
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    expect(await routesOf(domain.name)).toEqual([]);
    await expectProblem(
      await api.request({ path: `/v1/domains/${domain.id}` }, owner.session),
      404,
      "not-found",
    );
    await expectProblem(await deleteDomain(owner, domain.id), 404, "not-found");
  }
  expect((await listDomains(owner, inst.id)).data.map(({ id }) => id)).toEqual([
    inst.primaryDomain.id,
  ]);

  const other = await createInstanceFor(owner, org, admitted.name);
  expect(other.primaryDomain.id).not.toBe(admitted.id);
});

test("deleting a pending Domain leaves the Instance that has it admitted routed", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const holder = await createInstanceFor(owner, org);
  const bystander = await createInstanceFor(owner, org);
  const shared = newDomain();
  const held = await addDomainFor(owner, holder.id, shared);
  const pending = await addDomainFor(owner, bystander.id, shared);
  ownershipOutcomes.set(outcomeKey(holder.id, shared), "passes");
  await api.request(
    { path: `/v1/domains/${held.id}/record-checks`, method: "POST" },
    owner.session,
  );

  expect((await deleteDomain(owner, pending.id)).status).toBe(204);
  expect(await routesOf(shared)).toEqual([{ instanceId: holder.id }]);
});

test("the Primary Domain and an Instance's last Domain are not deleted", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);

  const last = await deleteDomain(owner, inst.primaryDomain.id);
  expect(await last.clone().json()).toMatchObject({
    title: expect.stringContaining("Delete the Instance"),
  });
  await expectProblem(last, 409, "domain-is-last");

  const second = await addDomainFor(owner, inst.id);
  await expectProblem(await deleteDomain(owner, inst.primaryDomain.id), 409, "domain-is-primary");

  const updated = await api.request(
    {
      path: `/v1/instances/${inst.id}`,
      method: "PATCH",
      payload: { primaryDomainId: second.id },
    },
    owner.session,
  );
  expect(updated.status).toBe(200);
  expect((await deleteDomain(owner, inst.primaryDomain.id)).status).toBe(204);
  await expectProblem(await deleteDomain(owner, second.id), 409, "domain-is-last");
});

test("a Domain deleted while its records are checked is not admitted", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const added = await addDomainFor(owner, inst.id);
  ownershipOutcomes.set(added.name, "passes");
  beforeCheckReply.set(added.name, async () => {
    expect((await deleteDomain(owner, added.id)).status).toBe(204);
  });
  try {
    await expectProblem(
      await api.request(
        { path: `/v1/domains/${added.id}/record-checks`, method: "POST" },
        owner.session,
      ),
      404,
      "not-found",
    );
  } finally {
    beforeCheckReply.delete(added.name);
  }
  expect(await routesOf(added.name)).toEqual([]);
});

accessTests(api, "DELETE /v1/domains/{id}", async (owner) => {
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const added = await addDomainFor(owner, inst.id);
  return { path: `/v1/domains/${added.id}`, method: "DELETE" };
});
