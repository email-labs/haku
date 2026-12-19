/** Exercises the management HttpApi against a disposable migrated Platform Registry. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { InstanceId, MailAccountId, OrganizationId, RequestId } from "@haku/id";
import { eq, inArray } from "drizzle-orm";
import { Effect, ManagedRuntime, Option, Redacted, Schema } from "effect";

import { registryUrl } from "../src/config";
import { Registry, registryLayer } from "../src/database";
import { authLayer } from "../src/auth";
import { managementApi } from "../src/management-api";
import { instances, mailAccountStorageLimits, organizations } from "../src/schema";

const organization = OrganizationId.make();
const instance = InstanceId.make();
const billingInstance = InstanceId.make();
const secret = Redacted.make("a".repeat(64));
const url = await Effect.runPromise(registryUrl);
const registry = registryLayer(url);
const database = ManagedRuntime.make(registry);
const address = "box+test@example.test";
const computeRequest = Schema.Struct({ address: Schema.optionalKey(Schema.String) });
const compute = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const body: unknown = await request.json();
    const { address: requested } = Schema.decodeUnknownSync(computeRequest)(body);
    switch (requested) {
      case undefined:
      case address:
        return Response.json({ usage_bytes: "17" });
      case "busy@example.test":
        return new Response(null, { status: 503 });
      case "garbled@example.test":
        return Response.json({ usage_bytes: "many" });
      default:
        return new Response(null, { status: 404 });
    }
  },
});
const billingSecret = Redacted.make("b".repeat(64));
const app = managementApi({
  compute: { computeUrl: compute.url, secret },
  registry,
  auth: authLayer({
    registryUrl: url,
    secret: Redacted.make("c".repeat(64)),
    publicUrl: Option.none(),
  }),
  publicUrl: Option.none(),
  billingSecret: Option.some(billingSecret),
});

beforeAll(async () => {
  await database.runPromise(
    Registry.use((db) =>
      db
        .insert(organizations)
        .values({ id: organization, name: "Storage Quota Test", slug: organization }),
    ),
  );
  await database.runPromise(
    Registry.use((db) =>
      db.insert(instances).values([
        { id: instance, organizationId: organization },
        { id: billingInstance, organizationId: organization, storageLimitBillingManaged: true },
      ]),
    ),
  );
});

afterAll(async () => {
  try {
    await database.runPromise(
      Registry.use((db) =>
        db
          .delete(mailAccountStorageLimits)
          .where(eq(mailAccountStorageLimits.instanceId, instance)),
      ),
    );
    await database.runPromise(
      Registry.use((db) =>
        db.delete(instances).where(inArray(instances.id, [instance, billingInstance])),
      ),
    );
    await database.runPromise(
      Registry.use((db) => db.delete(organizations).where(eq(organizations.id, organization))),
    );
  } finally {
    await app.dispose();
    await database.dispose();
    await compute.stop(true);
  }
});

const instancePath = (id: string) => `/v1/instances/${id}/storage-quota`;
const mailPath = (mailAccountAddress: string) =>
  `/v1/instances/${instance}/mail-accounts/${encodeURIComponent(mailAccountAddress)}/storage-quota`;
const request = (path: string, payload?: object, authorized = true) =>
  app.handler(
    new Request(`http://localhost${path}`, {
      method: payload === undefined ? "GET" : "PATCH",
      headers: {
        "content-type": "application/json",
        ...(authorized ? { authorization: `Bearer ${Redacted.value(secret)}` } : {}),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }),
  );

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
const unauthorized = {
  type: problemType("unauthorized"),
  title: "The credentials are missing or were not accepted",
};

test("Instance PATCH returns the updated quota and preserves omitted settings", async () => {
  const path = instancePath(instance);
  const initial = {
    limitBytes: null,
    mailAccountDefaultBytes: null,
    usageBytes: "17",
    billingManaged: false,
  };
  await expectResponse(await request(path), 200, initial);
  await expectResponse(await request(path, { limitBytes: "9007199254740993" }), 200, {
    ...initial,
    limitBytes: "9007199254740993",
  });
  const updated = { ...initial, limitBytes: "9007199254740993", mailAccountDefaultBytes: "1000" };
  await expectResponse(await request(path, { mailAccountDefaultBytes: "1000" }), 200, updated);
  await expectResponse(await request(path), 200, updated);

  const mail = mailPath(address);
  const inherited = { limitBytes: null, effectiveLimitBytes: "1000", usageBytes: "17" };
  await expectResponse(await request(mail), 200, inherited);
  await expectResponse(await request(mail, { limitBytes: "0" }), 200, {
    ...inherited,
    limitBytes: "0",
    effectiveLimitBytes: "0",
  });
  await expectResponse(await request(mail, { limitBytes: null }), 200, inherited);
  await expectResponse(await request(mail), 200, inherited);
});

test("quota operations refuse with the problem that names the reason", async () => {
  await expectProblem(await request(instancePath(instance), undefined, false), 401, unauthorized);
  await expectProblem(await request(instancePath(InstanceId.make())), 404, notFound);
  await expectProblem(await request(mailPath("unknown@example.test")), 404, notFound);
  await expectProblem(await request(instancePath(billingInstance), { limitBytes: "1000" }), 403, {
    type: problemType("billing-managed"),
    title: "The billing plan manages this Instance storage limit",
  });
  await expectProblem(await request(mailPath("busy@example.test")), 503, {
    type: problemType("unavailable"),
    title: "The management API is temporarily unavailable",
  });
  await expectProblem(await request(mailPath("garbled@example.test")), 500, {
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
  expect(
    await badRequest(
      await request(instancePath(instance), { limitBytes: "-1", mailAccountDefaultBytes: 5 }),
    ),
  ).toEqual(["payload.limitBytes", "payload.mailAccountDefaultBytes"]);
  for (const wrong of [MailAccountId.make(), crypto.randomUUID(), instance.toUpperCase()]) {
    expect(await badRequest(await request(instancePath(wrong)))).toEqual(["params.instanceId"]);
  }
  expect(await badRequest(await request(instancePath(instance), {}))).toEqual(["payload"]);
  expect(await badRequest(await request(mailPath("not an address")))).toEqual(["params.address"]);
});

test("failures outside the handlers are problems with a Request ID too", async () => {
  await expectProblem(await request("/v1/nothing-here"), 404, notFound);
  const patch = (contentType: string, body: string) =>
    app.handler(
      new Request(`http://localhost${instancePath(instance)}`, {
        method: "PATCH",
        headers: {
          "content-type": contentType,
          authorization: `Bearer ${Redacted.value(secret)}`,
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
  const ids = await Promise.all(
    ["/openapi.json", "/openapi.json", instancePath(instance)].map(async (path) =>
      (await request(path)).headers.get("x-request-id"),
    ),
  );
  expect(ids.every((id) => RequestId.is(id))).toBe(true);
  expect(new Set(ids).size).toBe(3);
});

test("the billing API refuses with the same problems", async () => {
  const release = (token: Redacted.Redacted<string>) =>
    app.handler(
      new Request("http://localhost/v1/billing/storage-quotas", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${Redacted.value(token)}`,
        },
        body: JSON.stringify({ action: "releasePlanLimit", instanceId: InstanceId.make() }),
      }),
    );
  await expectProblem(await release(secret), 401, unauthorized);
  await expectProblem(await release(billingSecret), 404, notFound);
});

test("the Server Command reads quotas with the management listener down", async () => {
  const command = Bun.spawn(
    [
      process.execPath,
      new URL("../src/storage-quota-command.ts", import.meta.url).pathname,
      "read",
      "--instance",
      instance,
    ],
    {
      env: {
        ...process.env,
        HAKU_COMPUTE_URL: compute.url.href,
        HAKU_CONTROL_PLANE_SECRET: Redacted.value(secret),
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
  expect(output).toContain('"usageBytes": "17"');
});
