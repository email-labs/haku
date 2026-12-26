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
import { Effect, Schema } from "effect";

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
import {
  answer,
  decodeRecordChecksRequest,
  edgeHostname,
  recordChecksOf,
  startCompute,
} from "./compute";
import { accessTests } from "./access";
import { expectProblem, registryLockWaits, startManagementApi, type TestUser } from "./management";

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
/** Domains whose ownership record is published, so that checking them admits them. */
const ownedDomains = new Set<string>();
/** Domains whose records Compute was asked to check. */
const checkedDomains: string[] = [];

const compute = startCompute({
  "/internal/check-records": async (request) => {
    const body = decodeRecordChecksRequest(request);
    checkedDomains.push(body.domain);
    await beforeCheckReply.get(body.domain)?.();
    if (invalidDomainNames.has(body.domain)) return answer(400);
    if (unavailableCheckDomains.has(body.domain)) return answer(503);
    const ownership = ownedDomains.has(body.domain) ? "passes" : "missing";
    return Response.json(recordChecksOf(body, { ownership, mx: "missing" }));
  },
  "/internal/instances/delete": async (request) => {
    const { instance_id: instanceId } = Schema.decodeUnknownSync(DeleteRequest)(request);
    await beforeDeletion.get(instanceId)?.();
    beforeDeletion.delete(instanceId);
    const routed = await routesOf(instanceId);
    if (routed.length > 0) return answer(412);
    const failure = failingDeletions.get(instanceId)?.shift();
    if (failure !== undefined) return answer(failure);
    deletedData.push(instanceId);
    return answer(204);
  },
  "/internal/storage-usage": (request) => {
    const { instance_id: instanceId } = Schema.decodeUnknownSync(UsageRequest)(request);
    return unavailableUsageInstances.has(instanceId)
      ? answer(503)
      : Response.json({ usage_bytes: usageByInstance.get(instanceId) ?? "0" });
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

const deletionStartedAt = async (instanceId: InstanceId) => {
  const [found] = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ startedAt: instances.deletionStartedAt })
        .from(instances)
        .where(eq(instances.id, instanceId)),
    ),
  );
  return found?.startedAt;
};

const linkDomain = (owner: TestUser, id: InstanceId, name = newDomain()) =>
  api.request({ path: `/v1/instances/${id}/domains`, payload: { name } }, owner.session);

const checkDomain = (owner: TestUser, id: DomainId) =>
  api.request({ path: `/v1/domains/${id}/record-checks`, method: "POST" }, owner.session);

/** Makes every write to `table` wait until the returned function is called. */
async function blockWrites(table: "domains" | "record_checks") {
  const release = Promise.withResolvers<void>();
  const locked = Promise.withResolvers<void>();
  const holding = api.runtime.runPromise(
    Registry.use((registry) =>
      registry.transaction((transaction) =>
        Effect.gen(function* () {
          yield* transaction.execute(sql`LOCK TABLE ${sql.identifier(table)} IN SHARE MODE`);
          locked.resolve();
          yield* Effect.promise(() => release.promise);
        }),
      ),
    ),
  );
  await locked.promise;
  return async () => {
    release.resolve();
    await holding;
  };
}

/** Reads the Instance's Domains, as a caller does before it asks to delete them. */
async function readDomainIds(owner: TestUser, id: InstanceId) {
  const response = await api.request({ path: `/v1/instances/${id}/domains` }, owner.session);
  expect(response.status).toBe(200);
  const { data } = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Array(domainSchema) }))(
    await response.json(),
  );
  return data.map((domain) => domain.id);
}

const deleteExpecting = (
  owner: TestUser,
  created: typeof instanceSchema.Type,
  domainIds: readonly DomainId[],
) =>
  deleteInstance(
    owner,
    created,
    `?${new URLSearchParams([
      ["confirm", created.primaryDomain.name],
      ...domainIds.map((id) => ["expectedDomainIds", id]),
    ])}`,
  );

test("a Domain linked after the caller read them refuses the deletion, which deletes nothing", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  await fillInstance(created);
  const read = await readDomainIds(owner, created.id);
  expect((await linkDomain(owner, created.id)).status).toBe(201);

  await expectProblem(await deleteExpecting(owner, created, read), 409, "instance-domains-changed");
  expect(deletedData).not.toContain(created.id);
  expect(await routesOf(created.id)).toEqual([{ domain: created.primaryDomain.name }]);
  expect(await queuedJobs(created.id)).toHaveLength(3);

  const current = await readDomainIds(owner, created.id);
  expect(current).toHaveLength(2);
  // As many Domains, but not the same ones.
  await expectProblem(
    await deleteExpecting(owner, created, [created.primaryDomain.id, DomainId.make()]),
    409,
    "instance-domains-changed",
  );
  // The IDs are a set: their order says nothing.
  expect((await deleteExpecting(owner, created, current.toReversed())).status).toBe(204);
  expect(deletedData).toContain(created.id);
});

test("a Domain deleted after the caller read them refuses the deletion", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  const linked = decodeDomain(await (await linkDomain(owner, created.id)).json());
  const read = await readDomainIds(owner, created.id);
  const removed = await api.request(
    { path: `/v1/domains/${linked.id}`, method: "DELETE" },
    owner.session,
  );
  expect(removed.status).toBe(204);

  await expectProblem(await deleteExpecting(owner, created, read), 409, "instance-domains-changed");
  expect((await deleteExpecting(owner, created, [created.primaryDomain.id])).status).toBe(204);
});

test("expected Domains that are not Domain IDs are a bad request, not an omitted check", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  const { name } = created.primaryDomain;
  for (const ids of ["", created.id]) {
    const response = await deleteInstance(
      owner,
      created,
      `?confirm=${name}&expectedDomainIds=${ids}`,
    );
    expect(response.status).toBe(400);
  }
  expect(deletedData).not.toContain(created.id);
});

test("a deletion waits for a Domain that is being linked, and is refused once it is", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  await fillInstance(created);
  const read = await readDomainIds(owner, created.id);

  // The link has added its Domain, but cannot save the Record Checks and commit until `release`.
  const release = await blockWrites("record_checks");
  const linking = linkDomain(owner, created.id);
  let deletion: Promise<Response>;
  try {
    await registryLockWaits(api, 1);
    deletion = deleteExpecting(owner, created, read);
    // One that did not wait would have answered by itself.
    await Promise.race([registryLockWaits(api, 2), deletion]);
  } finally {
    await release();
  }

  expect((await linking).status).toBe(201);
  await expectProblem(await deletion, 409, "instance-domains-changed");
  expect(deletedData).not.toContain(created.id);
  expect(await routesOf(created.id)).toHaveLength(1);

  const current = await readDomainIds(owner, created.id);
  expect(current).toHaveLength(2);
  expect((await deleteExpecting(owner, created, current)).status).toBe(204);
});

test("a deletion that stopped halfway is repeated with the same Domains, unless they changed since", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  const linked = decodeDomain(await (await linkDomain(owner, created.id)).json());
  await fillInstance(created);
  const read = await readDomainIds(owner, created.id);
  failingDeletions.set(created.id, [503, 503]);
  expect(await deletionStartedAt(created.id)).toBeNull();

  await expectProblem(await deleteExpecting(owner, created, read), 503, "unavailable");
  expect(await routesOf(created.id)).toEqual([]);
  const started = await deletionStartedAt(created.id);
  expect(started).toBeInstanceOf(Date);

  await expectProblem(await deleteExpecting(owner, created, read), 503, "unavailable");
  expect(await routesOf(created.id)).toEqual([]);
  expect(await deletionStartedAt(created.id)).toEqual(started);
  const removed = await api.request(
    { path: `/v1/domains/${linked.id}`, method: "DELETE" },
    owner.session,
  );
  expect(removed.status).toBe(204);
  await expectProblem(await deleteExpecting(owner, created, read), 409, "instance-domains-changed");
  expect(deletedData).not.toContain(created.id);

  const current = await readDomainIds(owner, created.id);
  expect((await deleteExpecting(owner, created, current)).status).toBe(204);
  expect((await listInstances(owner, organizationId)).data).toEqual([]);
});

test("an Instance being deleted refuses to link or check a Domain, without asking Compute", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const created = await createInstanceFor(owner, organizationId);
  const { id: domainId, name } = created.primaryDomain;
  ownedDomains.add(name);
  const linked = newDomain();
  const refusesDomains = async () => {
    const asked = checkedDomains.length;
    // The name it already has is no exception: that Domain is about to be deleted.
    for (const domain of [linked, name]) {
      await expectProblem(await linkDomain(owner, created.id, domain), 409, "instance-is-deleting");
    }
    await expectProblem(await checkDomain(owner, domainId), 409, "instance-is-deleting");
    expect(checkedDomains).toHaveLength(asked);
    expect(await readDomainIds(owner, created.id)).toEqual([domainId]);
    expect(await routesOf(created.id)).toEqual([]);
  };

  failingDeletions.set(created.id, [503]);
  beforeDeletion.set(created.id, refusesDomains);
  await expectProblem(await deleteInstance(owner, created), 503, "unavailable");
  await refusesDomains();

  // Repeating the deletion does not lift the refusal while Compute works on it.
  beforeDeletion.set(created.id, refusesDomains);
  expect((await deleteInstance(owner, created)).status).toBe(204);

  const other = await createInstanceFor(owner, organizationId);
  expect((await linkDomain(owner, other.id, linked)).status).toBe(201);
});

test("a refused deletion leaves the Instance free to link and admit Domains", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  expect((await deleteInstance(owner, created, "?confirm=wrong.example")).status).toBe(400);
  await expectProblem(
    await deleteExpecting(owner, created, [DomainId.make()]),
    409,
    "instance-domains-changed",
  );

  const linked = decodeDomain(await (await linkDomain(owner, created.id)).json());
  ownedDomains.add(linked.name);
  expect(decodeDomain(await (await checkDomain(owner, linked.id)).json()).status).toBe("admitted");
  expect(await routesOf(created.id)).toEqual([{ domain: linked.name }]);
});

test("a Domain whose records are looked up while the deletion starts is neither linked nor admitted", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  for (const change of ["link", "check"]) {
    const created = await createInstanceFor(owner, organizationId);
    const name = change === "link" ? newDomain() : created.primaryDomain.name;
    ownedDomains.add(name);
    failingDeletions.set(created.id, [503]);
    beforeCheckReply.set(name, async () => {
      await expectProblem(await deleteInstance(owner, created), 503, "unavailable");
    });

    await expectProblem(
      await (change === "link"
        ? linkDomain(owner, created.id, name)
        : checkDomain(owner, created.primaryDomain.id)),
      409,
      "instance-is-deleting",
    );
    expect(await readDomainIds(owner, created.id)).toEqual([created.primaryDomain.id]);
    expect(await routesOf(created.id)).toEqual([]);
    expect((await deleteInstance(owner, created)).status).toBe(204);
  }
});

test("a Domain whose records are looked up until the deletion has finished is not found", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  for (const change of ["link", "check"]) {
    const created = await createInstanceFor(owner, organizationId);
    const name = change === "link" ? newDomain() : created.primaryDomain.name;
    ownedDomains.add(name);
    const deletions: number[] = [];
    beforeCheckReply.set(name, async () => {
      deletions.push((await deleteInstance(owner, created)).status);
    });

    await expectProblem(
      await (change === "link"
        ? linkDomain(owner, created.id, name)
        : checkDomain(owner, created.primaryDomain.id)),
      404,
      "not-found",
    );
    // Compute was asked once: there was nothing to try again.
    expect(deletions).toEqual([204]);
  }
});

test("linking and checking a Domain wait for a deletion that is starting, and are refused once it has", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  await fillInstance(created);
  ownedDomains.add(created.primaryDomain.name);
  failingDeletions.set(created.id, [503]);

  // The deletion has passed its checks, but cannot stop routing and commit until `release`.
  const release = await blockWrites("domains");
  const deletion = deleteInstance(owner, created);
  let refused: Promise<Response>[];
  try {
    await registryLockWaits(api, 1);
    refused = [linkDomain(owner, created.id), checkDomain(owner, created.primaryDomain.id)];
    // Ones that did not wait would have answered by themselves.
    await Promise.race([registryLockWaits(api, 3), ...refused]);
  } finally {
    await release();
  }

  await expectProblem(await deletion, 503, "unavailable");
  for (const response of await Promise.all(refused)) {
    await expectProblem(response, 409, "instance-is-deleting");
  }
  expect(await readDomainIds(owner, created.id)).toEqual([created.primaryDomain.id]);
  expect(await routesOf(created.id)).toEqual([]);
  expect((await deleteInstance(owner, created)).status).toBe(204);
});

test("a deletion waits for a Domain that is being admitted, and stops its routing", async () => {
  const owner = await api.createUser();
  const created = await createInstanceFor(owner, await api.createOrganization(owner));
  ownedDomains.add(created.primaryDomain.name);
  // The Instance stays, so that the check can still read the Domain it admitted.
  failingDeletions.set(created.id, [503]);

  const release = await blockWrites("record_checks");
  const checking = checkDomain(owner, created.primaryDomain.id);
  let deletion: Promise<Response>;
  try {
    await registryLockWaits(api, 1);
    deletion = deleteInstance(owner, created);
    await Promise.race([registryLockWaits(api, 2), deletion]);
  } finally {
    await release();
  }

  const checked = await checking;
  expect(checked.status).toBe(200);
  expect(decodeDomain(await checked.json()).requiredRecords).toContainEqual(
    expect.objectContaining({
      purpose: "ownership",
      check: expect.objectContaining({ result: "passes" }),
    }),
  );
  // Compute would have refused with a Conflict had the Domain still been routed.
  await expectProblem(await deletion, 503, "unavailable");
  expect(await routesOf(created.id)).toEqual([]);
  expect((await deleteInstance(owner, created)).status).toBe(204);
});
