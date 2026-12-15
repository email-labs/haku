/** The main export is a Promise client: no Effect in its types, plain error classes on failure. */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { test } from "node:test";

import { billingStorageQuotaClient } from "../src/billing-storage-quotas";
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
  StorageQuotaUpdated,
} from "../src/storage-quotas";
import { storageQuotaClient } from "../src/storage-quotas";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

type Client = ReturnType<typeof storageQuotaClient>;
type BillingClient = ReturnType<typeof billingStorageQuotaClient>;

/** Every method's type names only plain data and `Promise`, so no Effect type can appear. */
export type MainExportIsPlain = [
  Assert<Equal<ReturnType<Client["readInstance"]>, Promise<InstanceStorageQuota>>>,
  Assert<Equal<Parameters<Client["updateInstance"]>[1], InstanceStorageQuotaSettings>>,
  Assert<Equal<ReturnType<Client["updateInstance"]>, Promise<StorageQuotaUpdated>>>,
  Assert<Equal<ReturnType<Client["readMailAccount"]>, Promise<MailAccountStorageQuota>>>,
  Assert<Equal<ReturnType<Client["updateMailAccount"]>, Promise<StorageQuotaUpdated>>>,
  Assert<Equal<ReturnType<BillingClient["setPlanLimit"]>, Promise<StorageQuotaUpdated>>>,
  Assert<Equal<ReturnType<BillingClient["releasePlanLimit"]>, Promise<StorageQuotaUpdated>>>,
];

const instance = "ddd38c02-be36-4a2e-a537-b104ddebeea0";

/** Answers every request with one status and body, and records the Authorization header. */
async function answering(status: number, body: unknown) {
  const seen: (string | undefined)[] = [];
  const server: Server = createServer((request, response) => {
    seen.push(request.headers.authorization);
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = new URL(`http://127.0.0.1:${address.port}`);
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { origin, seen, close };
}

/** The billing endpoint declares neither the billing-managed refusal nor unavailability. */
const refusals: [string, number, unknown, new (message: string) => Error, boolean][] = [
  ["a malformed request", 400, { _tag: "BadRequest" }, BadRequestError, true],
  ["a refused token", 401, { _tag: "Unauthorized" }, UnauthorizedError, true],
  [
    "a billing-managed limit",
    403,
    { _tag: "BillingManaged", message: "billing" },
    BillingManagedError,
    false,
  ],
  ["an unknown Instance", 404, { _tag: "NotFound" }, NotFoundError, true],
  ["a failing API", 500, { _tag: "InternalServerError" }, ServerError, true],
  ["an unavailable dependency", 503, { _tag: "ServiceUnavailable" }, UnavailableError, false],
];

for (const [label, status, body, expected, billed] of refusals) {
  test(`${label} rejects the Promise with ${expected.name}`, async () => {
    const api = await answering(status, body);
    try {
      const users = storageQuotaClient(api.origin, "secret");
      await assert.rejects(users.readInstance(instance), expected);
      assert.deepEqual(api.seen, ["Bearer secret"]);
      if (billed) {
        const billing = billingStorageQuotaClient(api.origin, "secret");
        await assert.rejects(billing.releasePlanLimit(instance), expected);
        assert.deepEqual(api.seen, ["Bearer secret", "Bearer secret"]);
      }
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
  } finally {
    await api.close();
  }
});
