/** Exercises creating, listing and reading Instances and reading Domains over the management API. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { domain as domainSchema } from "@haku/contract/domains";
import { instance as instanceSchema, instanceDetails } from "@haku/contract/instances";
import {
  DomainId,
  InstanceId,
  JobId,
  MailAccountId,
  OrganizationId,
  SubmissionId,
  TestSendId,
} from "@haku/id";
import { eq, sql } from "drizzle-orm";
import { Effect, Redacted, Schema } from "effect";

import { Registry } from "../src/database";
import {
  completedJobs,
  deploymentSettings,
  domainClaims,
  domainRoutes,
  domains,
  instanceOutboxFlags,
  instances,
  jobs,
  mailAccounts,
  mailAccountStorageLimits,
  sendingActivations,
  testSendResults,
} from "../src/schema";
import { accessTests } from "./access";
import { deploymentSecret, expectProblem, startManagementApi, type TestUser } from "./management";

const CheckRequest = Schema.Struct({
  instance_id: Schema.String,
  domain: Schema.String,
  token: Schema.String,
});

const UsageRequest = Schema.Struct({
  instance_id: Schema.String,
  address: Schema.optionalKey(Schema.String),
});

const invalidDomainNames = new Set<string>();
const unavailableCheckDomains = new Set<string>();
const usageByInstance = new Map<string, string>();
const unavailableUsageInstances = new Set<string>();
const DeleteRequest = Schema.Struct({ instance_id: InstanceId.schema });

/** Statuses the next deletions of an Instance's data answer with, before they succeed again. */
const failingDeletions = new Map<InstanceId, number[]>();
/** What happens, once, after routing stopped and before Compute looks at the routes. */
const beforeDeletion = new Map<InstanceId, () => Promise<void>>();
/** Instances whose data Compute deleted, which it answers for only once nothing routes to them. */
const deletedData: InstanceId[] = [];
const beforeCheckReply = new Map<string, () => Promise<void>>();
const edgeHostname = "mx.example.test";

const compute = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    if (request.headers.get("Authorization") !== `Bearer ${Redacted.value(deploymentSecret)}`) {
      return new Response(null, { status: 401 });
    }
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/internal/check-records") {
      const body = Schema.decodeUnknownSync(CheckRequest)(await request.json());
      await beforeCheckReply.get(body.domain)?.();
      if (invalidDomainNames.has(body.domain)) return new Response(null, { status: 400 });
      if (unavailableCheckDomains.has(body.domain)) return new Response(null, { status: 503 });
      return Response.json([
        {
          purpose: "ownership",
          type: "TXT",
          name: `_haku.${body.domain}`,
          expected_value: body.token,
          found_value: null,
          result: "missing",
        },
        {
          purpose: "mx",
          type: "MX",
          name: body.domain,
          expected_value: edgeHostname,
          found_value: null,
          result: "missing",
        },
      ]);
    }
    if (request.method === "POST" && pathname === "/internal/instances/delete") {
      const { instance_id: instanceId } = Schema.decodeUnknownSync(DeleteRequest)(
        await request.json(),
      );
      await beforeDeletion.get(instanceId)?.();
      beforeDeletion.delete(instanceId);
      const routed = await routesOf(instanceId);
      if (routed.length > 0) return new Response(null, { status: 412 });
      const failure = failingDeletions.get(instanceId)?.shift();
      if (failure !== undefined) return new Response(null, { status: failure });
      deletedData.push(instanceId);
      return new Response(null, { status: 204 });
    }
    if (request.method === "POST" && pathname === "/internal/storage-usage") {
      const body = Schema.decodeUnknownSync(UsageRequest)(await request.json());
      if (unavailableUsageInstances.has(body.instance_id)) {
        return new Response(null, { status: 503 });
      }
      return Response.json({ usage_bytes: usageByInstance.get(body.instance_id) ?? "0" });
    }
    return new Response(null, { status: 404 });
  },
});

const api = await startManagementApi({ computeUrl: compute.url });

const newDomain = () => `${crypto.randomUUID()}.example.test`;

const routesOf = (instanceId: InstanceId) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ domain: domainRoutes.domain })
        .from(domainRoutes)
        .where(eq(domainRoutes.instanceId, instanceId)),
    ),
  );

const setDefaultStorageQuotas = (instanceLimit: bigint | null, mailAccountDefault: bigint | null) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .insert(deploymentSettings)
        .values({
          singleton: true,
          defaultStorageQuotasConfigured: true,
          defaultInstanceStorageLimitBytes: instanceLimit,
          defaultMailAccountStorageDefaultBytes: mailAccountDefault,
        })
        .onConflictDoUpdate({
          target: deploymentSettings.singleton,
          set: {
            defaultStorageQuotasConfigured: true,
            defaultInstanceStorageLimitBytes: instanceLimit,
            defaultMailAccountStorageDefaultBytes: mailAccountDefault,
          },
        }),
    ),
  );

const clearDefaultStorageQuotas = () =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .insert(deploymentSettings)
        .values({
          singleton: true,
          defaultStorageQuotasConfigured: false,
          defaultInstanceStorageLimitBytes: null,
          defaultMailAccountStorageDefaultBytes: null,
        })
        .onConflictDoUpdate({
          target: deploymentSettings.singleton,
          set: {
            defaultStorageQuotasConfigured: false,
            defaultInstanceStorageLimitBytes: null,
            defaultMailAccountStorageDefaultBytes: null,
          },
        }),
    ),
  );

beforeAll(async () => {
  await setDefaultStorageQuotas(10_737_418_240n, 1_073_741_824n);
});

afterAll(async () => {
  try {
    await api.runtime.runPromise(Registry.use((registry) => registry.delete(deploymentSettings)));
  } finally {
    await api.dispose();
    await compute.stop(true);
  }
});

const instanceList = Schema.Struct({
  data: Schema.Array(instanceSchema),
  nextCursor: Schema.NullOr(Schema.String),
});

const decodeInstance = (body: unknown) =>
  Schema.decodeUnknownSync(instanceSchema, { onExcessProperty: "error" })(body);

const decodeInstanceDetails = (body: unknown) =>
  Schema.decodeUnknownSync(instanceDetails, { onExcessProperty: "error" })(body);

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

async function listInstances(owner: TestUser, organizationId: OrganizationId, query = "") {
  const response = await api.request(
    { path: `/v1/organizations/${organizationId}/instances${query}` },
    owner.session,
  );
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(instanceList, { onExcessProperty: "error" })(
    await response.json(),
  );
}

accessTests(api, "GET /v1/organizations/{id}/instances", async (owner) => ({
  path: `/v1/organizations/${await api.createOrganization(owner)}/instances`,
}));

accessTests(api, "POST /v1/organizations/{id}/instances", async (owner) => ({
  path: `/v1/organizations/${await api.createOrganization(owner)}/instances`,
  payload: { domain: newDomain() },
}));

accessTests(api, "GET /v1/instances/{id}", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  return { path: `/v1/instances/${created.id}` };
});

accessTests(api, "PATCH /v1/instances/{id}", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  return {
    path: `/v1/instances/${created.id}`,
    method: "PATCH",
    payload: { primaryDomainId: created.primaryDomain.id },
  };
});

accessTests(api, "DELETE /v1/instances/{id}", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  return {
    path: `/v1/instances/${created.id}?confirm=${created.primaryDomain.name}`,
    method: "DELETE",
  };
});

accessTests(api, "GET /v1/domains/{id}", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  return { path: `/v1/domains/${created.primaryDomain.id}` };
});

test("creating an Instance creates its pending Primary Domain, applies default Storage Quotas and does not route it", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const rawName = `Mixed.${newDomain()}`;
  const expectedName = rawName.toLowerCase();

  const created = await createInstanceFor(owner, organizationId, rawName);
  expect(created.organizationId).toBe(organizationId);
  expect(created.primaryDomain.name).toBe(expectedName);
  expect(created.primaryDomain.status).toBe("pending");

  // Pending Domain is not routed in domain_routes.
  const routed = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ domain: domainRoutes.domain, instanceId: domainRoutes.instanceId })
        .from(domainRoutes)
        .where(eq(domainRoutes.domain, expectedName)),
    ),
  );
  expect(routed).toEqual([]);

  // GET /v1/instances/{id} includes storage usage and deployment default limits.
  usageByInstance.set(created.id, "4096");
  const readInst = await api.request({ path: `/v1/instances/${created.id}` }, owner.session);
  expect(readInst.status).toBe(200);
  expect(decodeInstanceDetails(await readInst.json())).toEqual({
    id: created.id,
    organizationId,
    primaryDomain: created.primaryDomain,
    storageQuota: {
      limitBytes: "10737418240",
      mailAccountDefaultBytes: "1073741824",
      usageBytes: "4096",
      billingManaged: false,
    },
  });

  // GET /v1/domains/{id} returns name, status, isPrimary, and Required Records with latest Record Checks.
  const readDom = await api.request(
    { path: `/v1/domains/${created.primaryDomain.id}` },
    owner.session,
  );
  expect(readDom.status).toBe(200);
  const dom = decodeDomain(await readDom.json());
  expect(dom.id).toBe(created.primaryDomain.id);
  expect(dom.instanceId).toBe(created.id);
  expect(dom.name).toBe(expectedName);
  expect(dom.status).toBe("pending");
  expect(dom.isPrimary).toBe(true);
  expect(dom.requiredRecords).toHaveLength(2);
  const ownership = dom.requiredRecords.find((record) => record.purpose === "ownership");
  const mx = dom.requiredRecords.find((record) => record.purpose === "mx");
  expect(ownership).toMatchObject({
    purpose: "ownership",
    type: "TXT",
    name: `_haku.${expectedName}`,
    check: { foundValue: null, result: "missing" },
  });
  expect(ownership?.expectedValue.length).toBeGreaterThan(0);
  expect(Number.isNaN(Date.parse(ownership?.check?.checkedAt ?? ""))).toBe(false);
  expect(mx).toMatchObject({
    purpose: "mx",
    type: "MX",
    name: expectedName,
    expectedValue: edgeHostname,
    check: { foundValue: null, result: "missing" },
  });
});

test("creating an Instance before default Storage Quotas exist is refused and creates nothing", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const name = newDomain();

  try {
    await clearDefaultStorageQuotas();
    await expectProblem(
      await api.request(
        { path: `/v1/organizations/${organizationId}/instances`, payload: { domain: name } },
        owner.session,
      ),
      409,
      "conflict",
    );
    expect((await listInstances(owner, organizationId)).data).toEqual([]);

    // Deleting the singleton row altogether also refuses.
    await api.runtime.runPromise(Registry.use((registry) => registry.delete(deploymentSettings)));
    await expectProblem(
      await api.request(
        { path: `/v1/organizations/${organizationId}/instances`, payload: { domain: name } },
        owner.session,
      ),
      409,
      "conflict",
    );
    expect((await listInstances(owner, organizationId)).data).toEqual([]);

    // Explicit unlimited defaults (null, null) are accepted when configured.
    await setDefaultStorageQuotas(null, null);
    const created = await createInstanceFor(owner, organizationId, name);
    const readInst = await api.request({ path: `/v1/instances/${created.id}` }, owner.session);
    expect(readInst.status).toBe(200);
    expect(decodeInstanceDetails(await readInst.json()).storageQuota).toEqual({
      limitBytes: null,
      mailAccountDefaultBytes: null,
      usageBytes: "0",
      billingManaged: false,
    });
  } finally {
    await setDefaultStorageQuotas(10_737_418_240n, 1_073_741_824n);
  }
});

test("a Domain admitted to another Instance is refused with Conflict without naming its owner, while a pending Domain elsewhere is accepted", async () => {
  const firstUser = await api.createUser();
  const secondUser = await api.createUser();
  const firstOrg = await api.createOrganization(firstUser);
  const secondOrg = await api.createOrganization(secondUser);
  const sharedName = newDomain();

  // First Instance has the Domain pending.
  const firstInstance = await createInstanceFor(firstUser, firstOrg, sharedName);

  // Second Instance can also have the same Domain pending.
  const secondInstance = await createInstanceFor(secondUser, secondOrg, sharedName);
  expect(secondInstance.primaryDomain.id).not.toBe(firstInstance.primaryDomain.id);
  expect(secondInstance.primaryDomain.name).toBe(sharedName);
  expect(secondInstance.primaryDomain.status).toBe("pending");

  // Admit the Domain to the first Instance.
  await api.runtime.runPromise(
    Registry.use((registry) =>
      registry.insert(domains).values({ name: sharedName, instanceId: firstInstance.id }),
    ),
  );

  // Now the routing view serves the admitted Domain, and GET /v1/domains/{id} shows admitted.
  const routed = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ domain: domainRoutes.domain, instanceId: domainRoutes.instanceId })
        .from(domainRoutes)
        .where(eq(domainRoutes.domain, sharedName)),
    ),
  );
  expect(routed).toEqual([{ domain: sharedName, instanceId: firstInstance.id }]);

  const admittedDom = await api.request(
    { path: `/v1/domains/${firstInstance.primaryDomain.id}` },
    firstUser.session,
  );
  expect(decodeDomain(await admittedDom.json()).status).toBe("admitted");

  // Creating a third Instance with the admitted Domain is refused with Conflict without naming its owner.
  const thirdOrg = await api.createOrganization(secondUser);
  const refused = await api.request(
    { path: `/v1/organizations/${thirdOrg}/instances`, payload: { domain: sharedName } },
    secondUser.session,
  );
  const rawBody = await refused.clone().text();
  await expectProblem(refused, 409, "conflict");
  expect(rawBody).not.toContain(firstInstance.id);
  expect(rawBody).not.toContain(firstOrg);
  expect(rawBody).not.toContain(firstInstance.primaryDomain.id);
  expect(rawBody).not.toContain("existingId");
  expect((await listInstances(secondUser, thirdOrg)).data).toEqual([]);

  // A Domain admitted concurrently while Compute is checking is also refused and creates nothing.
  const racingName = newDomain();
  beforeCheckReply.set(racingName, async () => {
    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.insert(domains).values({ name: racingName, instanceId: firstInstance.id }),
      ),
    );
  });
  try {
    const raced = await api.request(
      { path: `/v1/organizations/${thirdOrg}/instances`, payload: { domain: racingName } },
      secondUser.session,
    );
    await expectProblem(raced, 409, "conflict");
  } finally {
    beforeCheckReply.delete(racingName);
  }
  expect((await listInstances(secondUser, thirdOrg)).data).toEqual([]);
});

test("Compute refusal or unavailability creates neither Instance nor Domain", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);

  const badName = newDomain();
  invalidDomainNames.add(badName);
  const invalidResponse = await api.request(
    { path: `/v1/organizations/${organizationId}/instances`, payload: { domain: badName } },
    owner.session,
  );
  expect(invalidResponse.status).toBe(400);
  const problem = Schema.decodeUnknownSync(
    Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
  )(await invalidResponse.json());
  expect(problem.errors.map((error) => error.path.join("."))).toEqual(["payload.domain"]);

  const busyName = newDomain();
  unavailableCheckDomains.add(busyName);
  await expectProblem(
    await api.request(
      { path: `/v1/organizations/${organizationId}/instances`, payload: { domain: busyName } },
      owner.session,
    ),
    503,
    "unavailable",
  );

  expect((await listInstances(owner, organizationId)).data).toEqual([]);
  const leftover = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ id: instances.id })
        .from(instances)
        .where(eq(instances.organizationId, organizationId)),
    ),
  );
  expect(leftover).toEqual([]);
});

test("Organizations' Instances list with Primary Domain and paginate without repeating or skipping", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const otherOrg = await api.createOrganization(owner);

  const created = [];
  for (let count = 0; count < 5; count += 1) {
    created.push(await createInstanceFor(owner, org));
  }
  await createInstanceFor(owner, otherOrg);

  const first = await listInstances(owner, org, "?limit=2");
  const second = await listInstances(owner, org, `?limit=2&cursor=${first.nextCursor}`);
  const third = await listInstances(owner, org, `?limit=2&cursor=${second.nextCursor}`);
  expect([first, second, third].map(({ data }) => data.length)).toEqual([2, 2, 1]);
  expect(third.nextCursor).toBeNull();
  expect([first, second, third].flatMap(({ data }) => data)).toEqual(created);
  expect((await listInstances(owner, org, "?limit=5")).nextCursor).toBeNull();
});

test("GET /v1/instances/{id} reports Unavailable when Compute cannot report storage usage", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, org);

  unavailableUsageInstances.add(created.id);
  await expectProblem(
    await api.request({ path: `/v1/instances/${created.id}` }, owner.session),
    503,
    "unavailable",
  );
});

test("GET /v1/domains/{id} distinguishes primary and secondary Domains", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, org);
  const secondaryId = DomainId.make();
  const secondaryName = newDomain();

  await api.runtime.runPromise(
    Registry.use((registry) =>
      registry.insert(domainClaims).values({
        id: secondaryId,
        domain: secondaryName,
        instanceId: created.id,
        token: crypto.randomUUID(),
      }),
    ),
  );

  const response = await api.request({ path: `/v1/domains/${secondaryId}` }, owner.session);
  expect(response.status).toBe(200);
  expect(decodeDomain(await response.json())).toEqual({
    id: secondaryId,
    instanceId: created.id,
    name: secondaryName,
    status: "pending",
    isPrimary: false,
    requiredRecords: [],
  });
});

test("PATCH /v1/instances/{id} makes another of its Domains primary and refuses Domains not belonging to it", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const sibling = await createInstanceFor(owner, org);

  const otherUser = await api.createUser();
  const otherOrg = await api.createOrganization(otherUser);
  const otherInst = await createInstanceFor(otherUser, otherOrg);

  // Add a second Domain to `inst` via the management API.
  const addResponse = await api.request(
    { path: `/v1/instances/${inst.id}/domains`, payload: { name: newDomain() } },
    owner.session,
  );
  expect(addResponse.status).toBe(201);
  const second = decodeDomain(await addResponse.json());
  expect(second.isPrimary).toBe(false);

  // Switch Primary Domain to `second`.
  const patchResponse = await api.request(
    {
      path: `/v1/instances/${inst.id}`,
      method: "PATCH",
      payload: { primaryDomainId: second.id },
    },
    owner.session,
  );
  expect(patchResponse.status).toBe(200);
  expect(decodeInstance(await patchResponse.json())).toEqual({
    id: inst.id,
    organizationId: org,
    primaryDomain: { id: second.id, name: second.name, status: "pending" },
  });

  // Reading the Instance and both Domains reflects the new Primary Domain.
  const readInst = await api.request({ path: `/v1/instances/${inst.id}` }, owner.session);
  expect(readInst.status).toBe(200);
  expect(decodeInstanceDetails(await readInst.json()).primaryDomain).toEqual({
    id: second.id,
    name: second.name,
    status: "pending",
  });
  const readOld = await api.request(
    { path: `/v1/domains/${inst.primaryDomain.id}` },
    owner.session,
  );
  expect(decodeDomain(await readOld.json()).isPrimary).toBe(false);
  const readNew = await api.request({ path: `/v1/domains/${second.id}` }, owner.session);
  expect(decodeDomain(await readNew.json()).isPrimary).toBe(true);

  // Refuses a Domain from another Instance of the same User, another User's Instance, or unknown ID.
  for (const foreignDomainId of [
    sibling.primaryDomain.id,
    otherInst.primaryDomain.id,
    DomainId.make(),
  ]) {
    const refused = await api.request(
      {
        path: `/v1/instances/${inst.id}`,
        method: "PATCH",
        payload: { primaryDomainId: foreignDomainId },
      },
      owner.session,
    );
    await expectProblem(refused, 404, "not-found");
  }

  // The registry refuses it too, whatever code writes the row.
  const written = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .update(instances)
        .set({ primaryDomainId: sibling.primaryDomain.id })
        .where(eq(instances.id, inst.id)),
    ).pipe(Effect.flip),
  );
  expect(Bun.inspect(written)).toContain("instances_primary_domain");

  // Primary Domain remained `second` after the refused updates.
  const stillSecond = await api.request({ path: `/v1/instances/${inst.id}` }, owner.session);
  expect(decodeInstanceDetails(await stillSecond.json()).primaryDomain.id).toBe(second.id);
});

test("invalid payloads, queries and IDs are bad requests that name the field", async () => {
  const owner = await api.createUser();
  const org = await api.createOrganization(owner);
  const inst = await createInstanceFor(owner, org);
  const cursor = (text: string) => Buffer.from(text).toString("base64url");
  const cases: readonly [
    { readonly path: string; readonly method?: string; readonly payload?: object },
    string,
  ][] = [
    [{ path: `/v1/organizations/${org}/instances`, payload: { domain: "" } }, "payload.domain"],
    [{ path: `/v1/organizations/${org}/instances`, payload: { domain: "   " } }, "payload.domain"],
    [
      { path: `/v1/organizations/${org}/instances`, payload: { domain: " a.test " } },
      "payload.domain",
    ],
    [{ path: `/v1/organizations/${org}/instances?limit=0` }, "query.limit"],
    [{ path: `/v1/organizations/${org}/instances?limit=101` }, "query.limit"],
    [{ path: `/v1/organizations/${org}/instances?cursor=${cursor("inst_1")}` }, "query.cursor"],
    [{ path: "/v1/instances/not-an-instance" }, "params.instanceId"],
    [
      {
        path: `/v1/instances/${inst.id}`,
        method: "PATCH",
        payload: { primaryDomainId: "not-a-domain" },
      },
      "payload.primaryDomainId",
    ],
    [{ path: "/v1/domains/not-a-domain" }, "params.domainId"],
  ];
  for (const [request, field] of cases) {
    const response = await api.request(request, owner.session);
    expect(response.status).toBe(400);
    const problem = Schema.decodeUnknownSync(
      Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
    )(await response.json());
    expect(problem.errors.map((error) => error.path.join("."))).toEqual([field]);
  }

  // Unknown valid IDs return 404.
  await expectProblem(
    await api.request({ path: `/v1/instances/${InstanceId.make()}` }, owner.session),
    404,
    "not-found",
  );
  await expectProblem(
    await api.request({ path: `/v1/domains/${DomainId.make()}` }, owner.session),
    404,
    "not-found",
  );
});

const deleteInstance = (
  owner: TestUser,
  { id, primaryDomain }: typeof instanceSchema.Type,
  query = `?confirm=${primaryDomain.name}`,
) => api.request({ path: `/v1/instances/${id}${query}`, method: "DELETE" }, owner.session);

/**
 * Admits the Instance's Primary Domain and fills every registry table that refers to an Instance,
 * with one queued Submission, one finished one and one Test Send.
 */
const fillInstance = ({ id: instanceId, primaryDomain }: typeof instanceSchema.Type) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      Effect.gen(function* () {
        const domain = primaryDomain.name;
        const address = `mail@${domain}`;
        const mailAccountId = MailAccountId.make();
        const testId = TestSendId.make();
        const expiresAt = new Date(Date.now() + 3_600_000);
        const queued = {
          instanceId,
          domain,
          mailAccountId,
          messageObject: "object",
          messageSize: 1n,
          envelopeSender: address,
          recipients: { addresses: ["someone@outside.example"] },
          expiresAt,
        };
        const connection = {
          connectionName: "provider",
          connectionKind: "external_smtp" as const,
          connectionSettings: {},
          credentialFingerprint: "fingerprint",
          credentialSalt: "salt",
        };
        yield* registry.insert(domains).values({ name: domain, instanceId });
        yield* registry
          .insert(mailAccounts)
          .values({ id: mailAccountId, instanceId, address, domain });
        yield* registry.insert(mailAccountStorageLimits).values({ mailAccountId, bytes: 1n });
        yield* registry
          .insert(sendingActivations)
          .values({ domain, instanceId, ...connection, activationGeneration: 1n });
        yield* registry
          .insert(testSendResults)
          .values({ testId, domain, instanceId, ...connection });
        yield* registry.insert(instanceOutboxFlags).values({ instanceId });
        const finished = JobId.make();
        yield* registry.insert(jobs).values([
          { ...queued, jobId: JobId.make(), submissionId: SubmissionId.make() },
          { ...queued, jobId: JobId.make(), testId },
          {
            ...queued,
            jobId: finished,
            submissionId: SubmissionId.make(),
            completedAt: new Date(),
          },
        ]);
        yield* registry
          .insert(completedJobs)
          .values({ jobId: finished, instanceId, outboxVersion: 1n });
      }),
    ),
  );

const queuedJobs = (instanceId: InstanceId) =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry.select({ id: jobs.jobId }).from(jobs).where(eq(jobs.instanceId, instanceId)),
    ),
  );

test("deleting an Instance is refused unless confirm is its Primary Domain", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  const other = await createInstanceFor(owner, created.organizationId);
  await fillInstance(created);

  for (const query of ["", "?confirm=", `?confirm=${other.primaryDomain.name}`]) {
    const response = await deleteInstance(owner, created, query);
    expect(response.status).toBe(400);
    const { errors } = Schema.decodeUnknownSync(
      Schema.Struct({ errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })) }),
    )(await response.json());
    expect(errors.map(({ path }) => path.join("."))).toEqual(["query.confirm"]);
  }
  expect(deletedData).not.toContain(created.id);
  expect(await routesOf(created.id)).toHaveLength(1);

  const { name } = created.primaryDomain;
  expect((await deleteInstance(owner, created, `?confirm=${name.toUpperCase()}`)).status).toBe(204);
});

test("deleting an Instance deletes everything in it, drops its queued mail and leaves others alone", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  const other = await createInstanceFor(owner, organizationId);
  await fillInstance(created);
  await fillInstance(other);

  const response = await deleteInstance(owner, created);
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");

  expect(deletedData).toContain(created.id);
  expect(await queuedJobs(created.id)).toEqual([]);
  for (const path of [
    `/v1/instances/${created.id}`,
    `/v1/instances/${created.id}/domains`,
    `/v1/domains/${created.primaryDomain.id}`,
  ]) {
    await expectProblem(await api.request({ path }, owner.session), 404, "not-found");
  }
  await expectProblem(await deleteInstance(owner, created), 404, "not-found");

  expect((await listInstances(owner, organizationId)).data).toEqual([
    { ...other, primaryDomain: { ...other.primaryDomain, status: "admitted" } },
  ]);
  expect(deletedData).not.toContain(other.id);
  expect(await routesOf(other.id)).toEqual([{ domain: other.primaryDomain.name }]);
  expect(await queuedJobs(other.id)).toHaveLength(3);

  // Its Domain is free for another Instance, which could not add it while it was admitted.
  const added = await api.request(
    { path: `/v1/instances/${other.id}/domains`, payload: { name: created.primaryDomain.name } },
    owner.session,
  );
  expect(added.status).toBe(201);
  expect((await deleteInstance(owner, other)).status).toBe(204);
});

test("a deletion Compute did not finish fails with routing stopped, and repeating it finishes", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  await fillInstance(created);
  failingDeletions.set(created.id, [500, 503]);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    await expectProblem(await deleteInstance(owner, created), 503, "unavailable");
    expect(await routesOf(created.id)).toEqual([]);
    // Still listed with its Primary Domain, which the next attempt has to name.
    const [listed] = (await listInstances(owner, organizationId)).data;
    expect(listed).toEqual(created);
  }
  expect((await deleteInstance(owner, created, "?confirm=wrong.example")).status).toBe(400);
  expect((await deleteInstance(owner, created)).status).toBe(204);
  expect((await listInstances(owner, organizationId)).data).toEqual([]);
});

test("a Domain admitted during a deletion refuses it, and repeating it finishes", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  beforeDeletion.set(created.id, () => fillInstance(created));

  await expectProblem(await deleteInstance(owner, created), 409, "conflict");
  expect(deletedData).not.toContain(created.id);

  expect((await deleteInstance(owner, created)).status).toBe(204);
  expect((await listInstances(owner, organizationId)).data).toEqual([]);
});

test("a deletion the registry did not finish can be repeated after Compute deleted the data", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  await fillInstance(created);
  const trigger = `refuse_${created.id}`;
  const execute = (statement: string) =>
    api.runtime.runPromise(Registry.use((registry) => registry.execute(sql.raw(statement))));

  await execute(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`);
  await execute(`CREATE TRIGGER ${trigger} BEFORE DELETE ON instances FOR EACH ROW
    WHEN (OLD.id = '${created.id}') EXECUTE FUNCTION ${trigger}()`);
  try {
    await expectProblem(await deleteInstance(owner, created), 500, "server-error");
  } finally {
    await execute(`DROP FUNCTION ${trigger}() CASCADE`);
  }
  expect((await listInstances(owner, organizationId)).data).toEqual([created]);

  expect((await deleteInstance(owner, created)).status).toBe(204);
  expect((await listInstances(owner, organizationId)).data).toEqual([]);
});
