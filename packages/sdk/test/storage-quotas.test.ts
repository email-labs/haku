/** The main export is a Promise client: no Effect in its types, plain error classes on failure. */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { test } from "node:test";
import { storageQuotaApi, StorageQuotaAuthorization } from "@haku/contract/storage-quotas";
import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { storageQuotaEffects } from "../src/storage-quotas-effect";

import {
  BadRequestError,
  BillingManagedError,
  NotFoundError,
  ServerError,
  UnauthorizedError,
  UnavailableError,
} from "../src/errors";
import type {
  InstanceStorageQuota,
  InstanceStorageQuotaSettings,
  MailAccountStorageQuota,
} from "../src/storage-quotas";
import { storageQuotaClient } from "../src/storage-quotas";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

type Client = ReturnType<typeof storageQuotaClient>;

/** Every method's type names only plain data and `Promise`, so no Effect type can appear. */
export type MainExportIsPlain = [
  Assert<Equal<ReturnType<Client["readInstance"]>, Promise<InstanceStorageQuota>>>,
  Assert<Equal<Parameters<Client["updateInstance"]>[1], InstanceStorageQuotaSettings>>,
  Assert<Equal<ReturnType<Client["updateInstance"]>, Promise<InstanceStorageQuota>>>,
  Assert<Equal<ReturnType<Client["readMailAccount"]>, Promise<MailAccountStorageQuota>>>,
  Assert<Equal<ReturnType<Client["updateMailAccount"]>, Promise<MailAccountStorageQuota>>>,
];

const instance = "ddd38c02-be36-4a2e-a537-b104ddebeea0";

/** Answers every request with one status and body, and records the Authorization header. */
async function answering(status: number, body: unknown) {
  const requests: string[] = [];
  const seen: (string | undefined)[] = [];
  const server: Server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    seen.push(request.headers.authorization);
    if (body === undefined) {
      response.writeHead(status);
      response.end();
    } else {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = new URL(`http://127.0.0.1:${address.port}`);
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { origin, seen, requests, close };
}

const refusals: [string, number, unknown, new (message: string) => Error][] = [
  ["a malformed request", 400, { _tag: "BadRequest" }, BadRequestError],
  ["an empty validation error", 400, undefined, BadRequestError],
  ["a refused token", 401, { _tag: "Unauthorized" }, UnauthorizedError],
  [
    "a billing-managed limit",
    403,
    { _tag: "BillingManaged", message: "billing" },
    BillingManagedError,
  ],
  ["an unknown Instance", 404, { _tag: "NotFound" }, NotFoundError],
  ["a failing API", 500, { _tag: "ServerError" }, ServerError],
  ["an unavailable dependency", 503, { _tag: "Unavailable" }, UnavailableError],
];

for (const [label, status, body, expected] of refusals) {
  test(`${label} rejects the Promise with ${expected.name}`, async () => {
    const api = await answering(status, body);
    try {
      const users = storageQuotaClient(api.origin, "secret");
      await assert.rejects(users.updateInstance(instance, { limitBytes: "1" }), expected);
      assert.deepEqual(api.seen, ["Bearer secret"]);
    } finally {
      await api.close();
    }
  });
}

test("an unreadable answer rejects with ServerError", async () => {
  const api = await answering(200, { unexpected: true });
  try {
    await assert.rejects(
      storageQuotaClient(api.origin, "secret").readInstance(instance),
      ServerError,
    );
  } finally {
    await api.close();
  }
});

test("an unreachable API rejects with UnavailableError", async () => {
  const api = await answering(200, {});
  await api.close();
  await assert.rejects(
    storageQuotaClient(api.origin, "secret").readInstance(instance),
    UnavailableError,
  );
});

test("a successful answer resolves with plain data", async () => {
  const usage = {
    limitBytes: "10",
    mailAccountDefaultBytes: null,
    usageBytes: "3",
    billingManaged: false,
  };
  const api = await answering(200, usage);
  try {
    assert.deepEqual(await storageQuotaClient(api.origin, "secret").readInstance(instance), usage);
    assert.deepEqual(api.requests, [`GET /v1/instances/${instance}/storage-quota`]);
  } finally {
    await api.close();
  }
});

test("the Effect client round-trips each declared quota operation", async () => {
  const instanceQuota = {
    limitBytes: null,
    mailAccountDefaultBytes: "1000",
    usageBytes: "17",
    billingManaged: false,
  };
  const mailQuota = { limitBytes: null, effectiveLimitBytes: "1000", usageBytes: "17" };
  const address = "box+test@example.test";
  const handlers = HttpApiBuilder.group(storageQuotaApi, "storageQuotas", (group) =>
    group
      .handle("readInstance", ({ params }) => {
        assert.equal(params.instanceId, instance);
        return Effect.succeed(instanceQuota);
      })
      .handle("updateInstance", ({ payload }) => {
        assert.deepEqual(payload, { limitBytes: "50" });
        return Effect.succeed({ ...instanceQuota, limitBytes: "50" });
      })
      .handle("readMailAccount", ({ params }) => {
        assert.equal(params.address, address);
        return Effect.succeed(mailQuota);
      })
      .handle("updateMailAccount", ({ params, payload }) => {
        assert.equal(params.address, address);
        assert.deepEqual(payload, { limitBytes: "5" });
        return Effect.succeed({ ...mailQuota, limitBytes: "5", effectiveLimitBytes: "5" });
      }),
  );
  const app = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(storageQuotaApi).pipe(
      Layer.provide(handlers),
      Layer.provideMerge(
        Layer.merge(
          HttpServer.layerServices,
          Layer.succeed(StorageQuotaAuthorization, {
            bearer: (response, { credential }) => {
              assert.equal(Redacted.value(credential), "secret");
              return response;
            },
          }),
        ),
      ),
    ),
    { disableLogger: true },
  );
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      const result = await app.handler(
        new Request(new URL(request.url ?? "/", "http://localhost"), {
          method: request.method ?? "GET",
          headers: new Headers(request.headers as Record<string, string>),
          ...(chunks.length === 0 ? {} : { body: Buffer.concat(chunks).toString() }),
        }),
      );
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(await result.text());
    })().catch((error: unknown) => response.destroy(error instanceof Error ? error : undefined));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const bound = server.address();
  assert.ok(bound && typeof bound === "object");
  try {
    const client = storageQuotaEffects(
      new URL(`http://127.0.0.1:${bound.port}`),
      Redacted.make("secret"),
    );
    assert.deepEqual(await Effect.runPromise(client.readInstance(instance)), instanceQuota);
    assert.deepEqual(
      await Effect.runPromise(client.updateInstance(instance, { limitBytes: "50" })),
      {
        ...instanceQuota,
        limitBytes: "50",
      },
    );
    assert.deepEqual(await Effect.runPromise(client.readMailAccount(instance, address)), mailQuota);
    assert.deepEqual(await Effect.runPromise(client.updateMailAccount(instance, address, "5")), {
      ...mailQuota,
      limitBytes: "5",
      effectiveLimitBytes: "5",
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.dispose();
  }
});
