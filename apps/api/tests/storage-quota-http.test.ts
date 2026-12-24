/** Exercises the Storage Quota management API against a disposable migrated Platform Registry. */

import { afterAll, expect, test } from "bun:test";
import { InstanceId, MailAccountId, RequestId } from "@haku/id";
import { Option, Redacted, Schema } from "effect";

import { Registry } from "../src/database";
import { mailAccounts } from "../src/schema";
import { answer, startCompute } from "./compute";
import { accessTests } from "./access";
import {
  deploymentSecret,
  expectProblem as expectNamedProblem,
  startManagementApi,
  type TestUser,
} from "./management";
import { insertInstance } from "./fixtures";

const address = "box+test@example.test";
const busyAddress = "busy@example.test";
const garbledAddress = "garbled@example.test";
const computeRequest = Schema.Struct({
  instance_id: InstanceId.schema,
  address: Schema.optionalKey(Schema.String),
});
const usagePauses = new Map<InstanceId, () => Promise<void>>();

/** Holds the next usage reads of an Instance in Compute until `resume` is called. */
function pauseUsageRead(instanceId: InstanceId) {
  const reached = Promise.withResolvers<void>();
  const resumed = Promise.withResolvers<void>();
  usagePauses.set(instanceId, () => {
    reached.resolve();
    return resumed.promise;
  });
  return {
    reached: reached.promise,
    resume: () => {
      usagePauses.delete(instanceId);
      resumed.resolve();
    },
  };
}

const compute = startCompute({
  "/internal/storage-usage": async (request) => {
    const { instance_id: instanceId, address: requested } =
      Schema.decodeUnknownSync(computeRequest)(request);
    await usagePauses.get(instanceId)?.();
    switch (requested) {
      case undefined:
      case address:
        return Response.json({ usage_bytes: "17" });
      case busyAddress:
        return answer(503);
      case garbledAddress:
        return Response.json({ usage_bytes: "many" });
      default:
        return answer(404);
    }
  },
});

const billingSecret = Redacted.make("b".repeat(64));
const api = await startManagementApi({
  computeUrl: compute.url,
  billingSecret: Option.some(billingSecret),
});

afterAll(async () => {
  try {
    await api.dispose();
  } finally {
    await compute.stop(true);
  }
});

const instancePath = (id: string) => `/v1/instances/${id}/storage-quota`;
const mailPath = (id: string) => `/v1/mail-accounts/${id}/storage-quota`;

async function createInstance(
  owner: TestUser,
  { billingManaged = false }: { readonly billingManaged?: boolean } = {},
) {
  const organizationId = await api.createOrganization(owner);
  const instanceId = InstanceId.make();
  await api.runtime.runPromise(
    insertInstance({
      id: instanceId,
      organizationId,
      storageLimitBillingManaged: billingManaged,
    }),
  );
  return instanceId;
}

async function createMailAccount(instanceId: InstanceId, accountAddress = address) {
  const mailAccountId = MailAccountId.make();
  const domain = accountAddress.slice(accountAddress.lastIndexOf("@") + 1).toLowerCase();
  await api.runtime.runPromise(
    Registry.use((db) =>
      db.insert(mailAccounts).values({
        id: mailAccountId,
        instanceId,
        address: accountAddress,
        domain,
      }),
    ),
  );
  return mailAccountId;
}

async function expectResponse(response: Response, status: number, body: object) {
  expect(response.status).toBe(status);
  expect(RequestId.is(response.headers.get("x-request-id"))).toBe(true);
  expect(await response.json()).toEqual(body);
}

async function expectProblem(response: Response, status: number, problem: object) {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  await expectResponse(response, status, { status, ...problem });
}

const problemType = (name: string) => `https://haku.example/problems/${name}`;
const notFound = { type: problemType("not-found"), title: "The resource was not found" };
const billingManaged = {
  type: problemType("billing-managed"),
  title: "The billing plan manages this Instance storage limit",
};
const unauthorized = {
  type: problemType("unauthorized"),
  title: "The credentials are missing or were not accepted",
};

accessTests(api, "GET /v1/instances/{id}/storage-quota", async (owner) => ({
  path: instancePath(await createInstance(owner)),
}));

accessTests(api, "PATCH /v1/instances/{id}/storage-quota", async (owner) => ({
  path: instancePath(await createInstance(owner)),
  method: "PATCH",
  payload: { limitBytes: "1000" },
}));

accessTests(api, "GET /v1/mail-accounts/{id}/storage-quota", async (owner) => {
  const instanceId = await createInstance(owner);
  const mailAccountId = await createMailAccount(instanceId);
  return { path: mailPath(mailAccountId) };
});

accessTests(api, "PATCH /v1/mail-accounts/{id}/storage-quota", async (owner) => {
  const instanceId = await createInstance(owner);
  const mailAccountId = await createMailAccount(instanceId);
  return {
    path: mailPath(mailAccountId),
    method: "PATCH",
    payload: { limitBytes: "500" },
  };
});

test("Instance and Mail Account PATCH return the updated quota and preserve omitted settings", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  const mailAccountId = await createMailAccount(instance);
  const path = instancePath(instance);
  const initial = {
    limitBytes: null,
    mailAccountDefaultBytes: null,
    usageBytes: "17",
    billingManaged: false,
  };
  await expectResponse(await api.request({ path }, owner.fullKey), 200, initial);
  await expectResponse(
    await api.request(
      { path, method: "PATCH", payload: { limitBytes: "9007199254740993" } },
      owner.fullKey,
    ),
    200,
    { ...initial, limitBytes: "9007199254740993" },
  );
  const updated = { ...initial, limitBytes: "9007199254740993", mailAccountDefaultBytes: "1000" };
  await expectResponse(
    await api.request(
      { path, method: "PATCH", payload: { mailAccountDefaultBytes: "1000" } },
      owner.fullKey,
    ),
    200,
    updated,
  );
  await expectResponse(await api.request({ path }, owner.fullKey), 200, updated);

  const mail = mailPath(mailAccountId);
  const inherited = { limitBytes: null, effectiveLimitBytes: "1000", usageBytes: "17" };
  await expectResponse(await api.request({ path: mail }, owner.fullKey), 200, inherited);
  await expectResponse(
    await api.request({ path: mail, method: "PATCH", payload: { limitBytes: "0" } }, owner.fullKey),
    200,
    { ...inherited, limitBytes: "0", effectiveLimitBytes: "0" },
  );
  await expectResponse(
    await api.request(
      { path: mail, method: "PATCH", payload: { limitBytes: null } },
      owner.fullKey,
    ),
    200,
    inherited,
  );
  await expectResponse(await api.request({ path: mail }, owner.fullKey), 200, inherited);
});

test("the old address path is gone", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  await createMailAccount(instance);
  const oldPath = `/v1/instances/${instance}/mail-accounts/${encodeURIComponent(address)}/storage-quota`;
  await expectNamedProblem(await api.request({ path: oldPath }, owner.fullKey), 404, "not-found");
  await expectNamedProblem(
    await api.request(
      { path: oldPath, method: "PATCH", payload: { limitBytes: "100" } },
      owner.fullKey,
    ),
    404,
    "not-found",
  );
});

test("quota operations refuse with the problem that names the reason", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  const billingInstance = await createInstance(owner, { billingManaged: true });
  const busyAccount = await createMailAccount(instance, busyAddress);
  const garbledAccount = await createMailAccount(instance, garbledAddress);

  await expectProblem(await api.request({ path: instancePath(instance) }), 401, unauthorized);
  await expectProblem(
    await api.request({ path: instancePath(InstanceId.make()) }, owner.fullKey),
    404,
    notFound,
  );
  await expectProblem(
    await api.request({ path: mailPath(MailAccountId.make()) }, owner.fullKey),
    404,
    notFound,
  );
  await expectProblem(
    await api.request(
      { path: instancePath(billingInstance), method: "PATCH", payload: { limitBytes: "1000" } },
      owner.fullKey,
    ),
    403,
    billingManaged,
  );
  await expectProblem(await api.request({ path: mailPath(busyAccount) }, owner.fullKey), 503, {
    type: problemType("unavailable"),
    title: "The management API is temporarily unavailable",
  });
  await expectProblem(await api.request({ path: mailPath(garbledAccount) }, owner.fullKey), 500, {
    type: problemType("server-error"),
    title: "The management API failed unexpectedly",
  });
});

const badRequest = async (response: Response) => {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(RequestId.is(response.headers.get("x-request-id"))).toBe(true);
  expect(response.status).toBe(400);
  const problem = Schema.decodeUnknownSync(
    Schema.Struct({
      type: Schema.Literal("about:blank"),
      title: Schema.Literal("Bad Request"),
      status: Schema.Literal(400),
      errors: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String) })),
    }),
  )(await response.json());
  return problem.errors.map(({ path }) => path.join("."));
};

test("a malformed request lists every invalid field", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  expect(
    await badRequest(
      await api.request(
        {
          path: instancePath(instance),
          method: "PATCH",
          payload: { limitBytes: "-1", mailAccountDefaultBytes: 5 },
        },
        owner.fullKey,
      ),
    ),
  ).toEqual(["payload.limitBytes", "payload.mailAccountDefaultBytes"]);
  for (const wrong of [MailAccountId.make(), crypto.randomUUID(), instance.toUpperCase()]) {
    expect(
      await badRequest(await api.request({ path: instancePath(wrong) }, owner.fullKey)),
    ).toEqual(["params.instanceId"]);
  }
  expect(
    await badRequest(
      await api.request(
        { path: instancePath(instance), method: "PATCH", payload: {} },
        owner.fullKey,
      ),
    ),
  ).toEqual(["payload"]);
  expect(await badRequest(await api.request({ path: mailPath(instance) }, owner.fullKey))).toEqual([
    "params.mailAccountId",
  ]);
});

test("failures outside the handlers are problems with a Request ID too", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  await expectProblem(
    await api.request({ path: "/v1/nothing-here" }, owner.fullKey),
    404,
    notFound,
  );
  const patch = (contentType: string, body: string) =>
    api.handler(
      new Request(`http://localhost${instancePath(instance)}`, {
        method: "PATCH",
        headers: {
          "content-type": contentType,
          ...owner.fullKey,
        },
        body,
      }),
    );
  await expectProblem(await patch("text/csv", "limitBytes"), 415, {
    type: "about:blank",
    title: "Unsupported Media Type",
  });
  await expectProblem(await patch("application/json", `"${"a".repeat(5000)}"`), 413, {
    type: "about:blank",
    title: "Payload Too Large",
  });
});

test("every response has its own Request ID, including the OpenAPI document", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  const ids = await Promise.all(
    ["/openapi.json", "/openapi.json", instancePath(instance)].map(async (path) =>
      (await api.request({ path }, owner.fullKey)).headers.get("x-request-id"),
    ),
  );
  expect(ids.every((id) => RequestId.is(id))).toBe(true);
  expect(new Set(ids).size).toBe(3);
});

const billingRequest = (payload: object, token = billingSecret) =>
  api.request(
    { path: "/v1/billing/storage-quotas", payload },
    { authorization: `Bearer ${Redacted.value(token)}` },
  );

test("the billing API refuses with the same problems and keeps its own secret", async () => {
  const release = { action: "releasePlanLimit", instanceId: InstanceId.make() };
  await expectProblem(await billingRequest(release, deploymentSecret), 401, unauthorized);
  await expectProblem(await billingRequest(release), 404, notFound);
});

test("a plan applied while a User update reads usage refuses the whole update", async () => {
  const owner = await api.createUser();
  const instanceId = await createInstance(owner);
  const path = instancePath(instanceId);
  const usage = pauseUsageRead(instanceId);
  const update = api.request(
    { path, method: "PATCH", payload: { limitBytes: "9000", mailAccountDefaultBytes: "1000" } },
    owner.fullKey,
  );
  try {
    await usage.reached;
    await expectResponse(
      await billingRequest({ action: "setPlanLimit", instanceId, limitBytes: "5000" }),
      200,
      { updated: true },
    );
  } finally {
    usage.resume();
  }
  await expectProblem(await update, 403, billingManaged);
  await expectResponse(await api.request({ path }, owner.fullKey), 200, {
    limitBytes: "5000",
    mailAccountDefaultBytes: null,
    usageBytes: "17",
    billingManaged: true,
  });
});

test("the Server Command reads and updates quotas with the management listener down", async () => {
  const owner = await api.createUser();
  const instance = await createInstance(owner);
  await createMailAccount(instance);
  const runCommand = async (args: readonly string[]) => {
    const command = Bun.spawn(
      [
        process.execPath,
        new URL("../src/haku.ts", import.meta.url).pathname,
        "storage-quota",
        ...args,
      ],
      {
        env: {
          ...process.env,
          HAKU_COMPUTE_URL: compute.url.href,
          HAKU_CONTROL_PLANE_SECRET: Redacted.value(deploymentSecret),
          HAKU_STORAGE_API_URL: "http://127.0.0.1:0",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [status, output, errors] = await Promise.all([
      command.exited,
      new Response(command.stdout).text(),
      new Response(command.stderr).text(),
    ]);
    expect(status, errors || output).toBe(0);
    return output;
  };

  expect(await runCommand(["read", "--instance", instance])).toContain('"usageBytes": "17"');
  expect(
    await runCommand(["set", "--instance", instance, "--address", address, "--limit", "2048"]),
  ).toContain('"effectiveLimitBytes": "2048"');
  expect(await runCommand(["read", "--instance", instance, "--address", address])).toContain(
    '"limitBytes": "2048"',
  );
});
