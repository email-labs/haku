/** Exercises creating, listing and reading Mail Accounts over the management API. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { domain as domainSchema } from "@haku/contract/domains";
import { instance as instanceSchema } from "@haku/contract/instances";
import {
  mailAccount as mailAccountSchema,
  mailAccountCreated as mailAccountCreatedSchema,
  mailAccountPasswordReset as mailAccountPasswordResetSchema,
} from "@haku/contract/mail-accounts";
import { InstanceId, MailAccountId, OrganizationId } from "@haku/id";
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
  address: Schema.String,
  password: Schema.String,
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
      const key = computeAccountKey(body.instance_id, body.address);
      const existing = computeAccounts.get(key);
      if (existing !== undefined) {
        if (body.replace_password === true) {
          existing.password = body.password;
        }
        return Response.json({ created: false, id: existing.id }, { status: 200 });
      }
      const id = body.id ?? MailAccountId.make();
      computeAccounts.set(key, { id, password: body.password, usageBytes: "0" });
      return Response.json({ created: true, id }, { status: 201 });
    }
    if (request.method === "POST" && pathname === "/internal/mail-accounts/password-reset") {
      if (failNextPasswordReset) {
        failNextPasswordReset = false;
        return new Response(null, { status: 503 });
      }
      const body = Schema.decodeUnknownSync(ResetPasswordComputeRequest)(await request.json());
      const stored = computeAccounts.get(computeAccountKey(body.instance_id, body.address));
      if (stored === undefined) {
        return new Response(null, { status: 404 });
      }
      stored.password = body.password;
      return new Response(null, { status: 204 });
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
