/** Exercises creating, listing, reading, resetting and deleting Mail Accounts over the management API. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { domain as domainSchema } from "@haku/contract/domains";
import { instance as instanceSchema } from "@haku/contract/instances";
import {
  mailAccount as mailAccountSchema,
  mailAccountCreated as mailAccountCreatedSchema,
  mailAccountPasswordReset as mailAccountPasswordResetSchema,
} from "@haku/contract/mail-accounts";
import { DomainId, InstanceId, MailAccountId, OrganizationId } from "@haku/id";
import { sql } from "drizzle-orm";
import { Redacted, Schema } from "effect";

import { Registry } from "../src/database";
import { deploymentSettings } from "../src/schema";
import { accessTests } from "./access";
import { deploymentSecret, expectProblem, startManagementApi, type TestUser } from "./management";

const CheckRequest = Schema.Struct({
  instance_id: Schema.String,
  domain: Schema.String,
  token: Schema.String,
});

const CreateComputeRequest = Schema.Struct({
  instance_id: Schema.String,
  id: Schema.optionalKey(MailAccountId.schema),
  address: Schema.String,
  password: Schema.String,
  replace_password: Schema.optionalKey(Schema.Boolean),
});

const ResetPasswordComputeRequest = Schema.Struct({
  instance_id: Schema.String,
  id: MailAccountId.schema,
  address: Schema.String,
  password: Schema.String,
});

const RemoveComputeRequest = Schema.Struct({
  instance_id: Schema.String,
  id: MailAccountId.schema,
  address: Schema.String,
});

const UsageRequest = Schema.Struct({
  instance_id: Schema.String,
  address: Schema.optionalKey(Schema.String),
});

const BatchUsageRequest = Schema.Struct({
  instance_id: Schema.String,
  addresses: Schema.Array(Schema.String),
});

type StoredComputeAccount = {
  readonly id: MailAccountId;
  password: string;
  usageBytes: string;
};

const computeAccounts = new Map<string, StoredComputeAccount>();
const computeAccountKey = (instanceId: string, address: string) => `${instanceId}:${address}`;

let failNextCreate = false;
let failNextPasswordReset = false;
let failNextUsage = false;
let batchUsageCalls = 0;
/** How the next removal fails: before Compute removes anything, or with its answer lost after. */
let failNextRemoval: "before" | "after" | undefined;
const beforeProvisionReply = new Map<string, () => Promise<void>>();
/** Delays Compute's answer after it stored or refused the account, to order overlapping creates. */
const afterProvision = new Map<
  string,
  (outcome: { readonly created: boolean; readonly replaced: boolean }) => Promise<void>
>();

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
      return Response.json([
        {
          purpose: "ownership",
          type: "TXT",
          name: `_haku.${body.domain}`,
          expected_value: body.token,
          found_value: body.token,
          result: "passes",
        },
        {
          purpose: "mx",
          type: "MX",
          name: body.domain,
          expected_value: "mx.example.test",
          found_value: "mx.example.test.",
          result: "passes",
        },
      ]);
    }
    if (request.method === "POST" && pathname === "/internal/mail-accounts") {
      if (failNextCreate) {
        failNextCreate = false;
        return new Response(null, { status: 503 });
      }
      const body = Schema.decodeUnknownSync(CreateComputeRequest)(await request.json());
      await beforeProvisionReply.get(body.address)?.();
      const key = computeAccountKey(body.instance_id, body.address);
      const existing = computeAccounts.get(key);
      if (existing !== undefined) {
        const replaced = body.replace_password === true;
        if (replaced) {
          existing.password = body.password;
        }
        await afterProvision.get(body.address)?.({ created: false, replaced });
        return Response.json({ created: false, id: existing.id }, { status: 200 });
      }
      const id = body.id ?? MailAccountId.make();
      computeAccounts.set(key, { id, password: body.password, usageBytes: "0" });
      await afterProvision.get(body.address)?.({ created: true, replaced: false });
      return Response.json({ created: true, id }, { status: 201 });
    }
    if (request.method === "POST" && pathname === "/internal/mail-accounts/password-reset") {
      if (failNextPasswordReset) {
        failNextPasswordReset = false;
        return new Response(null, { status: 503 });
      }
      const body = Schema.decodeUnknownSync(ResetPasswordComputeRequest)(await request.json());
      const stored = computeAccounts.get(computeAccountKey(body.instance_id, body.address));
      if (stored?.id !== body.id) {
        return new Response(null, { status: 404 });
      }
      stored.password = body.password;
      return new Response(null, { status: 204 });
    }
    if (request.method === "POST" && pathname === "/internal/mail-accounts/remove") {
      const failure = failNextRemoval;
      failNextRemoval = undefined;
      if (failure === "before") {
        return new Response(null, { status: 503 });
      }
      const body = Schema.decodeUnknownSync(RemoveComputeRequest)(await request.json());
      const key = computeAccountKey(body.instance_id, body.address);
      if (computeAccounts.get(key)?.id === body.id) {
        computeAccounts.delete(key);
      }
      return new Response(null, { status: failure === "after" ? 503 : 204 });
    }
    if (request.method === "POST" && pathname === "/internal/storage-usage") {
      if (failNextUsage) {
        failNextUsage = false;
        return new Response(null, { status: 503 });
      }
      const body = Schema.decodeUnknownSync(UsageRequest)(await request.json());
      if (body.address === undefined) {
        return Response.json({ usage_bytes: "0" });
      }
      const stored = computeAccounts.get(computeAccountKey(body.instance_id, body.address));
      if (stored === undefined) {
        return new Response(null, { status: 404 });
      }
      return Response.json({ usage_bytes: stored.usageBytes });
    }
    if (request.method === "POST" && pathname === "/internal/storage-usage/mail-accounts") {
      batchUsageCalls += 1;
      if (failNextUsage) {
        failNextUsage = false;
        return new Response(null, { status: 503 });
      }
      const body = Schema.decodeUnknownSync(BatchUsageRequest)(await request.json());
      const usage_bytes: Record<string, string> = {};
      for (const address of body.addresses) {
        const stored = computeAccounts.get(computeAccountKey(body.instance_id, address));
        if (stored !== undefined) {
          usage_bytes[address] = stored.usageBytes;
        }
      }
      return Response.json({ usage_bytes });
    }
    return new Response(null, { status: 404 });
  },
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

const mailAccountList = Schema.Struct({
  data: Schema.Array(mailAccountSchema),
  nextCursor: Schema.NullOr(Schema.String),
});

const decodeInstance = (body: unknown) =>
  Schema.decodeUnknownSync(instanceSchema, { onExcessProperty: "error" })(body);

const decodeDomain = (body: unknown) =>
  Schema.decodeUnknownSync(domainSchema, { onExcessProperty: "error" })(body);

const decodeMailAccount = (body: unknown) =>
  Schema.decodeUnknownSync(mailAccountSchema, { onExcessProperty: "error" })(body);

const decodeMailAccountCreated = (body: unknown) =>
  Schema.decodeUnknownSync(mailAccountCreatedSchema, { onExcessProperty: "error" })(body);

async function createInstanceWithAdmittedDomain(
  owner: TestUser,
  organizationId: OrganizationId,
  domainName = newDomain(),
) {
  const createdInstance = await api.request(
    { path: `/v1/organizations/${organizationId}/instances`, payload: { domain: domainName } },
    owner.session,
  );
  expect(createdInstance.status).toBe(201);
  const instance = decodeInstance(await createdInstance.json());

  const checked = await api.request(
    { path: `/v1/domains/${instance.primaryDomain.id}/record-checks`, method: "POST" },
    owner.session,
  );
  expect(checked.status).toBe(200);
  const domain = decodeDomain(await checked.json());
  expect(domain.status).toBe("admitted");

  return { instance, domain };
}

async function createMailAccountFor(
  owner: TestUser,
  instanceId: InstanceId,
  payload: { readonly address: string; readonly storageLimitBytes?: string | null },
) {
  const response = await api.request(
    { path: `/v1/instances/${instanceId}/mail-accounts`, payload },
    owner.session,
  );
  expect(response.status).toBe(201);
  return decodeMailAccountCreated(await response.json());
}

async function listMailAccounts(owner: TestUser, instanceId: InstanceId, query = "") {
  const response = await api.request(
    { path: `/v1/instances/${instanceId}/mail-accounts${query}` },
    owner.session,
  );
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(mailAccountList, { onExcessProperty: "error" })(
    await response.json(),
  );
}

test("creating a Mail Account returns its generated password once and sets optional storage limit", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);

  const created = await createMailAccountFor(owner, instance.id, {
    address: `Alice@${domain.name.toUpperCase()}`,
  });
  expect(MailAccountId.is(created.id)).toBe(true);
  expect(created.instanceId).toBe(instance.id);
  expect(created.address).toBe(`Alice@${domain.name}`);
  expect(created.status).toBe("active");
  expect(created.storageQuota).toEqual({
    limitBytes: null,
    effectiveLimitBytes: "1073741824",
    usageBytes: "0",
  });
  expect(created.password.length).toBeGreaterThanOrEqual(32);

  const stored = computeAccounts.get(computeAccountKey(instance.id, created.address));
  expect(stored?.id).toBe(created.id);
  expect(stored?.password).toBe(created.password);
  if (stored !== undefined) {
    stored.usageBytes = "4096";
  }

  const read = await api.request({ path: `/v1/mail-accounts/${created.id}` }, owner.session);
  expect(read.status).toBe(200);
  const readBody = await read.json();
  expect("password" in readBody).toBe(false);
  expect(decodeMailAccount(readBody)).toEqual({
    id: created.id,
    instanceId: instance.id,
    address: created.address,
    status: "active",
    storageQuota: {
      limitBytes: null,
      effectiveLimitBytes: "1073741824",
      usageBytes: "4096",
    },
  });

  const limited = await createMailAccountFor(owner, instance.id, {
    address: `bob@${domain.name}`,
    storageLimitBytes: "5242880",
  });
  expect(limited.storageQuota).toEqual({
    limitBytes: "5242880",
    effectiveLimitBytes: "5242880",
    usageBytes: "0",
  });
  const readLimited = await api.request({ path: `/v1/mail-accounts/${limited.id}` }, owner.session);
  expect(decodeMailAccount(await readLimited.json()).storageQuota).toEqual({
    limitBytes: "5242880",
    effectiveLimitBytes: "5242880",
    usageBytes: "0",
  });
});

test("creating a Mail Account on a Pending Domain or a Domain outside the Instance is refused", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance } = await createInstanceWithAdmittedDomain(owner, organizationId);

  const pendingDomainName = newDomain();
  const pendingResponse = await api.request(
    { path: `/v1/instances/${instance.id}/domains`, payload: { name: pendingDomainName } },
    owner.session,
  );
  expect(pendingResponse.status).toBe(201);

  const onPending = await api.request(
    {
      path: `/v1/instances/${instance.id}/mail-accounts`,
      payload: { address: `alice@${pendingDomainName}` },
    },
    owner.session,
  );
  await expectProblem(onPending.clone(), 409, "conflict");
  expect(await onPending.json()).not.toHaveProperty("existingId");

  const otherUser = await api.createUser();
  const otherOrg = await api.createOrganization(otherUser);
  const { domain: otherDomain } = await createInstanceWithAdmittedDomain(otherUser, otherOrg);

  const onForeign = await api.request(
    {
      path: `/v1/instances/${instance.id}/mail-accounts`,
      payload: { address: `alice@${otherDomain.name}` },
    },
    owner.session,
  );
  await expectProblem(onForeign.clone(), 409, "conflict");
  expect(await onForeign.json()).not.toHaveProperty("existingId");

  const onUnknown = await api.request(
    {
      path: `/v1/instances/${instance.id}/mail-accounts`,
      payload: { address: `alice@${newDomain()}` },
    },
    owner.session,
  );
  await expectProblem(onUnknown.clone(), 409, "conflict");
  expect(await onUnknown.json()).not.toHaveProperty("existingId");
});

test("creating an existing address answers Conflict with existingId", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);

  const created = await createMailAccountFor(owner, instance.id, {
    address: `alice@${domain.name}`,
  });

  const duplicate = await api.request(
    {
      path: `/v1/instances/${instance.id}/mail-accounts`,
      payload: { address: `alice@${domain.name.toUpperCase()}` },
    },
    owner.session,
  );
  await expectProblem(duplicate.clone(), 409, "conflict");
  expect(await duplicate.json()).toMatchObject({ existingId: created.id });
});

test("repeating a create that failed halfway ends with a working password and never lists an uncommitted account", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const address = `recovery@${domain.name}`;

  // Simulate Compute failing: nothing is created or listed.
  failNextCreate = true;
  const failed = await api.request(
    { path: `/v1/instances/${instance.id}/mail-accounts`, payload: { address } },
    owner.session,
  );
  await expectProblem(failed, 503, "unavailable");
  expect((await listMailAccounts(owner, instance.id)).data).toEqual([]);

  // Simulate a half-failed create where Compute persisted the account with an unseen password,
  // but the registry commit never happened.
  const unseenId = MailAccountId.make();
  computeAccounts.set(computeAccountKey(instance.id, address), {
    id: unseenId,
    password: "unseen-password-from-crashed-attempt",
    usageBytes: "0",
  });

  // The list never shows an account that was not committed, nor one Compute does not have.
  expect((await listMailAccounts(owner, instance.id)).data).toEqual([]);

  // Repeating the create succeeds and replaces the unseen password with the one returned to caller.
  const retried = await createMailAccountFor(owner, instance.id, {
    address,
    storageLimitBytes: "2048",
  });
  expect(retried.id).toBe(unseenId);
  expect(retried.password).not.toBe("unseen-password-from-crashed-attempt");
  expect(computeAccounts.get(computeAccountKey(instance.id, address))?.password).toBe(
    retried.password,
  );

  const listed = await listMailAccounts(owner, instance.id);
  expect(listed.data.map((item) => item.id)).toEqual([unseenId]);
  expect(listed.data[0]?.storageQuota.limitBytes).toBe("2048");
});

const requestMailAccount = (owner: TestUser, instanceId: InstanceId, address: string) =>
  api.request(
    { path: `/v1/instances/${instanceId}/mail-accounts`, payload: { address } },
    owner.session,
  );

/** Asserts that one of two overlapping creates succeeded, with the password Compute accepts. */
async function expectOneWorkingCreate(instanceId: InstanceId, responses: readonly Response[]) {
  expect(responses.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([201, 409]);
  const [won] = responses.filter(({ status }) => status === 201);
  const [lost] = responses.filter(({ status }) => status === 409);
  const created = decodeMailAccountCreated(await won?.json());
  expect(await lost?.json()).toMatchObject({ existingId: created.id });
  const stored = computeAccounts.get(computeAccountKey(instanceId, created.address));
  expect(stored).toMatchObject({ id: created.id, password: created.password });
}

/** Resolves once a registry connection waits for another one's transaction. */
async function registryLockWait() {
  for (;;) {
    const { rows } = await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.execute(sql`SELECT 1 FROM pg_locks WHERE NOT granted LIMIT 1`),
      ),
    );
    if (rows.length > 0) return;
    await Bun.sleep(10);
  }
}

test("a create that overlaps one Compute already stored leaves the winner's password working", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);

  // The second create replaces the password, and the first then tries to commit before it does.
  const racing = `racing@${domain.name}`;
  const stored = Promise.withResolvers<void>();
  const replaced = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  afterProvision.set(racing, async (outcome) => {
    if (outcome.created) {
      stored.resolve();
      await replaced.promise;
    } else if (outcome.replaced) {
      replaced.resolve();
      await finish.promise;
    }
  });
  const first = requestMailAccount(owner, instance.id, racing);
  await stored.promise;
  const second = requestMailAccount(owner, instance.id, racing);
  await Promise.race([first, replaced.promise.then(registryLockWait)]);
  finish.resolve();
  await expectOneWorkingCreate(instance.id, await Promise.all([first, second]));

  // The second create learns that Compute has the account, and the first commits before it goes on.
  const late = `late@${domain.name}`;
  const lateStored = Promise.withResolvers<void>();
  const found = Promise.withResolvers<void>();
  const committed = Promise.withResolvers<void>();
  afterProvision.set(late, async (outcome) => {
    if (outcome.created) {
      lateStored.resolve();
      await found.promise;
    } else if (!outcome.replaced) {
      found.resolve();
      await committed.promise;
    }
  });
  const lateFirst = requestMailAccount(owner, instance.id, late);
  await lateStored.promise;
  const lateSecond = requestMailAccount(owner, instance.id, late);
  expect((await lateFirst).status).toBe(201);
  committed.resolve();
  await expectOneWorkingCreate(instance.id, await Promise.all([lateFirst, lateSecond]));
  afterProvision.clear();
});

test("a create whose password replacement failed can be repeated", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const address = `twice@${domain.name}`;
  computeAccounts.set(computeAccountKey(instance.id, address), {
    id: MailAccountId.make(),
    password: "unseen",
    usageBytes: "0",
  });
  afterProvision.set(address, () => {
    failNextCreate = true;
    return Promise.resolve();
  });
  await expectProblem(await requestMailAccount(owner, instance.id, address), 503, "unavailable");
  afterProvision.clear();
  expect((await listMailAccounts(owner, instance.id)).data).toEqual([]);

  const repeated = await createMailAccountFor(owner, instance.id, { address });
  expect(computeAccounts.get(computeAccountKey(instance.id, address))?.password).toBe(
    repeated.password,
  );
});

test("listing pages by address, filters by prefix and makes one Compute call per page", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);

  batchUsageCalls = 0;
  expect(await listMailAccounts(owner, instance.id)).toEqual({ data: [], nextCursor: null });
  expect(batchUsageCalls).toBe(0);

  const addresses = [
    `charlie@${domain.name}`,
    `alice@${domain.name}`,
    `alex_one@${domain.name}`,
    `bob@${domain.name}`,
  ];
  const createdByAddress = new Map<string, MailAccountId>();
  for (const address of addresses) {
    const created = await createMailAccountFor(owner, instance.id, { address });
    createdByAddress.set(address, created.id);
    const stored = computeAccounts.get(computeAccountKey(instance.id, address));
    if (stored !== undefined) {
      stored.usageBytes = String(address.length * 100);
    }
  }

  batchUsageCalls = 0;
  const page1 = await listMailAccounts(owner, instance.id, "?limit=2");
  expect(batchUsageCalls).toBe(1);
  expect(page1.data.map((item) => item.address)).toEqual([
    `alex_one@${domain.name}`,
    `alice@${domain.name}`,
  ]);
  expect(page1.data.map((item) => item.storageQuota.usageBytes)).toEqual([
    String(`alex_one@${domain.name}`.length * 100),
    String(`alice@${domain.name}`.length * 100),
  ]);
  expect(page1.nextCursor).not.toBeNull();

  batchUsageCalls = 0;
  const page2 = await listMailAccounts(
    owner,
    instance.id,
    `?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
  );
  expect(batchUsageCalls).toBe(1);
  expect(page2.data.map((item) => item.address)).toEqual([
    `bob@${domain.name}`,
    `charlie@${domain.name}`,
  ]);
  expect(page2.nextCursor).toBeNull();

  const prefixed = await listMailAccounts(owner, instance.id, "?prefix=al");
  expect(prefixed.data.map((item) => item.address)).toEqual([
    `alex_one@${domain.name}`,
    `alice@${domain.name}`,
  ]);

  // Underscore in prefix matches literally, not as a SQL LIKE wildcard.
  const literalUnderscore = await listMailAccounts(owner, instance.id, "?prefix=alex_");
  expect(literalUnderscore.data.map((item) => item.address)).toEqual([`alex_one@${domain.name}`]);

  // Uppercase domain part in prefix matches canonical lowercase domain.
  const upperDomainPrefix = await listMailAccounts(
    owner,
    instance.id,
    `?prefix=${encodeURIComponent(`bob@${domain.name.slice(0, 4).toUpperCase()}`)}`,
  );
  expect(upperDomainPrefix.data.map((item) => item.address)).toEqual([`bob@${domain.name}`]);

  // Invalid cursor is refused as 400.
  const badCursor = await api.request(
    { path: `/v1/instances/${instance.id}/mail-accounts?cursor=not-a-cursor` },
    owner.session,
  );
  expect(badCursor.status).toBe(400);

  // Compute outage during list returns 503.
  failNextUsage = true;
  const unavailable = await api.request(
    { path: `/v1/instances/${instance.id}/mail-accounts` },
    owner.session,
  );
  await expectProblem(unavailable, 503, "unavailable");
});

const deleteMailAccount = (owner: TestUser, id: MailAccountId) =>
  api.request({ path: `/v1/mail-accounts/${id}`, method: "DELETE" }, owner.session);

test("deleting a Mail Account frees its address for a new one with nothing of the old", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const address = `alice@${domain.name}`;
  const kept = await createMailAccountFor(owner, instance.id, {
    address: `bob@${domain.name}`,
    storageLimitBytes: "4096",
  });
  const old = await createMailAccountFor(owner, instance.id, {
    address,
    storageLimitBytes: "2048",
  });
  const stored = computeAccounts.get(computeAccountKey(instance.id, address));
  if (stored !== undefined) {
    stored.usageBytes = "1024";
  }

  const deleted = await deleteMailAccount(owner, old.id);
  expect(deleted.status).toBe(204);
  expect(await deleted.text()).toBe("");
  expect(computeAccounts.has(computeAccountKey(instance.id, address))).toBe(false);
  await expectProblem(
    await api.request({ path: `/v1/mail-accounts/${old.id}` }, owner.session),
    404,
    "not-found",
  );
  await expectProblem(await deleteMailAccount(owner, old.id), 404, "not-found");

  const replacement = await createMailAccountFor(owner, instance.id, { address });
  expect(replacement.id).not.toBe(old.id);
  const listed = await listMailAccounts(owner, instance.id);
  expect(listed.data.map(({ id, storageQuota }) => ({ id, storageQuota }))).toEqual([
    {
      id: replacement.id,
      storageQuota: { limitBytes: null, effectiveLimitBytes: "1073741824", usageBytes: "0" },
    },
    {
      id: kept.id,
      storageQuota: { limitBytes: "4096", effectiveLimitBytes: "4096", usageBytes: "0" },
    },
  ]);
});

test("a deletion Compute refuses changes nothing", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const created = await createMailAccountFor(owner, instance.id, {
    address: `alice@${domain.name}`,
    storageLimitBytes: "2048",
  });

  failNextRemoval = "before";
  await expectProblem(await deleteMailAccount(owner, created.id), 503, "unavailable");
  const [listed] = (await listMailAccounts(owner, instance.id)).data;
  expect(listed?.id).toBe(created.id);
  expect(listed?.storageQuota.limitBytes).toBe("2048");

  expect((await deleteMailAccount(owner, created.id)).status).toBe(204);
});

test("repeating a deletion that failed halfway finishes it", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const address = `alice@${domain.name}`;
  const created = await createMailAccountFor(owner, instance.id, {
    address,
    storageLimitBytes: "2048",
  });
  const kept = await createMailAccountFor(owner, instance.id, { address: `bob@${domain.name}` });

  failNextRemoval = "after";
  await expectProblem(await deleteMailAccount(owner, created.id), 503, "unavailable");

  // The list still works, without the account Compute no longer has.
  expect((await listMailAccounts(owner, instance.id)).data.map(({ id }) => id)).toEqual([kept.id]);
  // Its address stays taken until the deletion finishes, and the refusal leads back to it.
  const early = await api.request(
    { path: `/v1/instances/${instance.id}/mail-accounts`, payload: { address } },
    owner.session,
  );
  expect(await early.json()).toMatchObject({ status: 409, existingId: created.id });

  expect((await deleteMailAccount(owner, created.id)).status).toBe(204);
  const replacement = await createMailAccountFor(owner, instance.id, { address });
  expect(replacement.id).not.toBe(created.id);
  expect(replacement.storageQuota.limitBytes).toBeNull();
});

async function addAdmittedDomain(owner: TestUser, instanceId: InstanceId) {
  const added = await api.request(
    { path: `/v1/instances/${instanceId}/domains`, payload: { name: newDomain() } },
    owner.session,
  );
  expect(added.status).toBe(201);
  const { id } = decodeDomain(await added.json());
  const checked = await api.request(
    { path: `/v1/domains/${id}/record-checks`, method: "POST" },
    owner.session,
  );
  const domain = decodeDomain(await checked.json());
  expect(domain.status).toBe("admitted");
  return domain;
}

const deleteDomain = (owner: TestUser, id: DomainId) =>
  api.request({ path: `/v1/domains/${id}`, method: "DELETE" }, owner.session);

test("a Domain is deleted only once it has no Mail Accounts", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain: primary } = await createInstanceWithAdmittedDomain(
    owner,
    organizationId,
  );
  const second = await addAdmittedDomain(owner, instance.id);
  const onPrimary = await createMailAccountFor(owner, instance.id, {
    address: `alice@${primary.name}`,
  });
  const onSecond = await createMailAccountFor(owner, instance.id, {
    address: `alice@${second.name}`,
  });

  await expectProblem(await deleteDomain(owner, second.id), 409, "domain-has-mail-accounts");
  expect(
    (await api.request({ path: `/v1/mail-accounts/${onSecond.id}` }, owner.session)).status,
  ).toBe(200);

  expect((await deleteMailAccount(owner, onSecond.id)).status).toBe(204);
  expect((await deleteDomain(owner, second.id)).status).toBe(204);
  expect((await listMailAccounts(owner, instance.id)).data.map(({ id }) => id)).toEqual([
    onPrimary.id,
  ]);
});

test("a Mail Account is not created on a Domain deleted while Compute provisions it", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const second = await addAdmittedDomain(owner, instance.id);
  const address = `alice@${second.name}`;

  beforeProvisionReply.set(address, async () => {
    expect((await deleteDomain(owner, second.id)).status).toBe(204);
  });
  try {
    await expectProblem(
      await api.request(
        { path: `/v1/instances/${instance.id}/mail-accounts`, payload: { address } },
        owner.session,
      ),
      409,
      "conflict",
    );
  } finally {
    beforeProvisionReply.delete(address);
  }
  expect((await listMailAccounts(owner, instance.id)).data).toEqual([]);
});

accessTests(api, "DELETE /v1/mail-accounts/{id}", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const created = await createMailAccountFor(owner, instance.id, {
    address: `delete@${domain.name}`,
  });
  return { path: `/v1/mail-accounts/${created.id}`, method: "DELETE" };
});

test("malformed addresses and unknown Mail Account IDs are refused", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance } = await createInstanceWithAdmittedDomain(owner, organizationId);

  const malformed = await api.request(
    {
      path: `/v1/instances/${instance.id}/mail-accounts`,
      payload: { address: "not-an-email" },
    },
    owner.session,
  );
  expect(malformed.status).toBe(400);

  const missing = await api.request(
    { path: `/v1/mail-accounts/${MailAccountId.make()}` },
    owner.session,
  );
  await expectProblem(missing, 404, "not-found");

  const missingReset = await api.request(
    { path: `/v1/mail-accounts/${MailAccountId.make()}/password-reset`, method: "POST" },
    owner.session,
  );
  await expectProblem(missingReset, 404, "not-found");
});

test("resetting a Mail Account password returns a new password once and leaves settings unchanged", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);

  const created = await createMailAccountFor(owner, instance.id, {
    address: `reset@${domain.name}`,
    storageLimitBytes: "524288000",
  });
  const stored = computeAccounts.get(computeAccountKey(instance.id, created.address));
  expect(stored?.password).toBe(created.password);
  if (stored !== undefined) {
    stored.usageBytes = "4096";
  }

  const resetResponse = await api.request(
    { path: `/v1/mail-accounts/${created.id}/password-reset`, method: "POST" },
    owner.session,
  );
  expect(resetResponse.status).toBe(200);
  const reset = Schema.decodeUnknownSync(mailAccountPasswordResetSchema)(
    await resetResponse.json(),
  );
  expect(reset.password).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(reset.password).not.toBe(created.password);
  expect(stored?.password).toBe(reset.password);

  // Reading the Mail Account afterwards never returns a password and preserves its quota/usage.
  const readResponse = await api.request(
    { path: `/v1/mail-accounts/${created.id}` },
    owner.session,
  );
  expect(readResponse.status).toBe(200);
  const readBody: unknown = await readResponse.json();
  expect(readBody).not.toHaveProperty("password");
  const read = Schema.decodeUnknownSync(mailAccountSchema)(readBody);
  expect(read.storageQuota).toEqual({
    limitBytes: "524288000",
    effectiveLimitBytes: "524288000",
    usageBytes: "4096",
  });

  // A second reset produces another distinct password.
  const secondResponse = await api.request(
    { path: `/v1/mail-accounts/${created.id}/password-reset`, method: "POST" },
    owner.session,
  );
  expect(secondResponse.status).toBe(200);
  const second = Schema.decodeUnknownSync(mailAccountPasswordResetSchema)(
    await secondResponse.json(),
  );
  expect(second.password).not.toBe(reset.password);
  expect(stored?.password).toBe(second.password);

  // Compute outage returns 503 and leaves the stored password untouched.
  failNextPasswordReset = true;
  const unavailable = await api.request(
    { path: `/v1/mail-accounts/${created.id}/password-reset`, method: "POST" },
    owner.session,
  );
  await expectProblem(unavailable, 503, "unavailable");
  expect(stored?.password).toBe(second.password);
});

test("a late password reset does not change a new Mail Account at the same address", async () => {
  const owner = await api.createUser();
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const created = await createMailAccountFor(owner, instance.id, {
    address: `late-reset@${domain.name}`,
  });
  // As if the Mail Account was deleted and created again after the request read the registry.
  const key = computeAccountKey(instance.id, created.address);
  computeAccounts.set(key, { id: MailAccountId.make(), password: "newer", usageBytes: "0" });

  const response = await api.request(
    { path: `/v1/mail-accounts/${created.id}/password-reset`, method: "POST" },
    owner.session,
  );
  await expectProblem(response, 404, "not-found");
  expect(computeAccounts.get(key)?.password).toBe("newer");
});

accessTests(api, "GET /v1/instances/{id}/mail-accounts", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const { instance } = await createInstanceWithAdmittedDomain(owner, organizationId);
  return { path: `/v1/instances/${instance.id}/mail-accounts` };
});

accessTests(api, "POST /v1/instances/{id}/mail-accounts", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  return {
    path: `/v1/instances/${instance.id}/mail-accounts`,
    payload: { address: `access@${domain.name}` },
  };
});

accessTests(api, "GET /v1/mail-accounts/{id}", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const created = await createMailAccountFor(owner, instance.id, {
    address: `read@${domain.name}`,
  });
  return { path: `/v1/mail-accounts/${created.id}` };
});

accessTests(api, "POST /v1/mail-accounts/{id}/password-reset", async (owner) => {
  const organizationId = await api.createOrganization(owner);
  const { instance, domain } = await createInstanceWithAdmittedDomain(owner, organizationId);
  const created = await createMailAccountFor(owner, instance.id, {
    address: `reset-access@${domain.name}`,
  });
  return { path: `/v1/mail-accounts/${created.id}/password-reset`, method: "POST" };
});
