/** Exercises the management HttpApi against a disposable migrated Platform Registry. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { storageQuotaApi, StorageQuotaAuthorization } from "@haku/contract/storage-quotas";
import { eq, inArray } from "drizzle-orm";
import { Effect, Layer, ManagedRuntime, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { bearerCheck } from "../src/authorization";
import { registryUrl } from "../src/config";
import { Registry, registryLayer } from "../src/database";
import { instances, mailAccountStorageLimits } from "../src/schema";
import { storageQuotaHandlers } from "../src/storage-quotas";

const instance = crypto.randomUUID();
const billingInstance = crypto.randomUUID();
const secret = Redacted.make("a".repeat(64));
const registry = registryLayer(await Effect.runPromise(registryUrl));
const database = ManagedRuntime.make(registry);
const address = "box+test@example.test";
const computeRequest = Schema.Struct({ address: Schema.optionalKey(Schema.String) });
const compute = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const body: unknown = await request.json();
    const { address: requested } = Schema.decodeUnknownSync(computeRequest)(body);
    return requested === undefined || requested === address
      ? Response.json({ usage_bytes: "17" })
      : new Response(null, { status: 404 });
  },
});
const app = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(storageQuotaApi).pipe(
    Layer.provide(storageQuotaHandlers({ computeUrl: compute.url, secret })),
    Layer.provideMerge(
      Layer.mergeAll(
        registry,
        FetchHttpClient.layer,
        Layer.succeed(StorageQuotaAuthorization, { bearer: bearerCheck(Option.some(secret)) }),
        HttpServer.layerServices,
      ),
    ),
  ),
  { disableLogger: true },
);

beforeAll(async () => {
  await database.runPromise(
    Registry.use((db) =>
      db
        .insert(instances)
        .values([{ id: instance }, { id: billingInstance, storageLimitBillingManaged: true }]),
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
  expect(await response.json()).toEqual(body);
}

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

test("quota operations report authorization, validation and missing resources", async () => {
  await expectResponse(await request(instancePath(instance), undefined, false), 401, {
    _tag: "Unauthorized",
  });
  const invalid = await request(instancePath(instance), { limitBytes: "-1" });
  expect(invalid.status).toBe(400);
  expect(await invalid.text()).toBe("");
  await expectResponse(await request(instancePath(crypto.randomUUID())), 404, { _tag: "NotFound" });
  await expectResponse(await request(mailPath("unknown@example.test")), 404, { _tag: "NotFound" });
  await expectResponse(await request(instancePath(billingInstance), { limitBytes: "1000" }), 403, {
    _tag: "BillingManaged",
    message: "The billing plan manages this Instance storage limit",
  });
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
