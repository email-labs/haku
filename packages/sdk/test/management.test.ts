/** The main export is a Promise client: no Effect in its types, plain error classes on failure. */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { test } from "node:test";
import { Authorization, CurrentCaller } from "@haku/contract/authorization";
import { storageQuotasGroup } from "@haku/contract/storage-quotas";
import { DomainId, InstanceId, MailAccountId, OrganizationId, UserId } from "@haku/id";
import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApi, HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";

import { managementEffects } from "../src/management-effect";

import {
  BadRequestError,
  BillingManagedError,
  ConflictError,
  DomainHasMailAccountsError,
  DomainIsLastError,
  DomainIsPrimaryError,
  ForbiddenError,
  InstanceDomainsChangedError,
  InstanceIsDeletingError,
  NotFoundError,
  ServerError,
  UnauthorizedError,
  UnavailableError,
} from "../src/errors";
import type {
  Domain,
  Instance,
  InstanceDetails,
  InstanceStorageQuota,
  InstanceStorageQuotaSettings,
  MailAccountStorageQuota,
  Organization,
} from "../src/management";
import { managementClient, managementSessionClient } from "../src/management";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

type Client = ReturnType<typeof managementClient>["storageQuotas"];
type OrganizationsClient = ReturnType<typeof managementClient>["organizations"];
type InstancesClient = ReturnType<typeof managementClient>["instances"];
type DomainsClient = ReturnType<typeof managementClient>["domains"];

/** Every method's type names only plain data and `Promise`, so no Effect type can appear. */
export type MainExportIsPlain = [
  Assert<Equal<ReturnType<OrganizationsClient["create"]>, Promise<Organization>>>,
  Assert<Equal<ReturnType<OrganizationsClient["update"]>, Promise<Organization>>>,
  Assert<Equal<ReturnType<InstancesClient["create"]>, Promise<Instance>>>,
  Assert<Equal<ReturnType<InstancesClient["read"]>, Promise<InstanceDetails>>>,
  Assert<Equal<ReturnType<InstancesClient["update"]>, Promise<Instance>>>,
  Assert<Equal<ReturnType<InstancesClient["delete"]>, Promise<void>>>,
  Assert<Equal<ReturnType<DomainsClient["create"]>, Promise<Domain>>>,
  Assert<Equal<ReturnType<DomainsClient["read"]>, Promise<Domain>>>,
  Assert<Equal<ReturnType<DomainsClient["checkRecords"]>, Promise<Domain>>>,
  Assert<Equal<ReturnType<DomainsClient["delete"]>, Promise<void>>>,
  Assert<Equal<ReturnType<Client["readInstance"]>, Promise<InstanceStorageQuota>>>,
  Assert<Equal<Parameters<Client["updateInstance"]>[0]["payload"], InstanceStorageQuotaSettings>>,
  Assert<Equal<ReturnType<Client["updateInstance"]>, Promise<InstanceStorageQuota>>>,
  Assert<Equal<ReturnType<Client["readMailAccount"]>, Promise<MailAccountStorageQuota>>>,
  Assert<Equal<ReturnType<Client["updateMailAccount"]>, Promise<MailAccountStorageQuota>>>,
];

const instance = InstanceId.make();

/** Answers every request with one status and body, and records the Authorization header. */
async function answering(status: number, body: unknown) {
  const requests: string[] = [];
  const seen: (string | undefined)[] = [];
  const server: Server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    seen.push(request.headers.authorization);
    response.writeHead(status, {
      "content-type": status < 400 ? "application/json" : "application/problem+json",
    });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = new URL(`http://127.0.0.1:${address.port}`);
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { origin, seen, requests, close };
}

const problem = (name: string, status: number) => ({
  type: `https://haku.example/problems/${name}`,
  status,
  title: "A title the client does not rely on",
});

const refusals: [string, number, unknown, new (message: string) => Error][] = [
  [
    "a malformed request",
    400,
    {
      type: "about:blank",
      status: 400,
      title: "Bad Request",
      errors: [{ path: ["payload", "limitBytes"], message: "Expected a byte count" }],
    },
    BadRequestError,
  ],
  ["a refused token", 401, problem("unauthorized", 401), UnauthorizedError],
  ["a billing-managed limit", 403, problem("billing-managed", 403), BillingManagedError],
  ["an unknown Instance", 404, problem("not-found", 404), NotFoundError],
  ["a failing API", 500, problem("server-error", 500), ServerError],
  [
    "an answer the API could not encode",
    500,
    { type: "about:blank", status: 500, title: "Internal Server Error" },
    ServerError,
  ],
  ["an unavailable dependency", 503, problem("unavailable", 503), UnavailableError],
];

for (const [label, status, body, expected] of refusals) {
  await test(`${label} rejects the Promise with ${expected.name}`, async () => {
    const api = await answering(status, body);
    try {
      const users = managementClient(api.origin, "secret").storageQuotas;
      await assert.rejects(
        users.updateInstance({ params: { instanceId: instance }, payload: { limitBytes: "1" } }),
        expected,
      );
      assert.deepEqual(api.seen, ["Bearer secret"]);
    } finally {
      await api.close();
    }
  });
}

await test("credentials that do not allow a request reject with ForbiddenError", async () => {
  const api = await answering(403, problem("forbidden", 403));
  try {
    await assert.rejects(
      managementClient(api.origin, "key").organizations.list({ query: {} }),
      ForbiddenError,
    );
    assert.deepEqual(api.seen, ["Bearer key"]);
  } finally {
    await api.close();
  }
});

await test("a refused value is named by its place in the request", async () => {
  const issues = [{ path: ["payload", "domain"], message: "Not a Domain name" }];
  const api = await answering(400, {
    type: "about:blank",
    status: 400,
    title: "Bad Request",
    errors: issues,
  });
  try {
    await assert.rejects(
      managementSessionClient(api.origin).setup.lookUp({ payload: { token: "token" } }),
      (error) => {
        assert.ok(error instanceof BadRequestError);
        assert.deepEqual(error.issues, issues);
        return true;
      },
    );
  } finally {
    await api.close();
  }
});

await test("session mode sends no credential, and tells an ended session apart", async () => {
  const api = await answering(401, problem("unauthorized", 401));
  try {
    await assert.rejects(
      managementSessionClient(api.origin).organizations.list({ query: {} }),
      UnauthorizedError,
    );
    assert.deepEqual(api.requests, ["GET /v1/organizations"]);
    assert.deepEqual(api.seen, [undefined]);
  } finally {
    await api.close();
  }
});

await test("a conflict rejects with ConflictError and preserves existingId when present", async () => {
  const api = await answering(409, {
    ...problem("conflict", 409),
    detail: "This Domain is already admitted to another Instance",
    existingId: "dom_01hzy0f2m8e9rb6w4t7kq3xv5n",
  });
  try {
    await assert.rejects(
      managementClient(api.origin, "key").instances.create({
        params: { organizationId: OrganizationId.make() },
        payload: { domain: "example.test" },
      }),
      (error: unknown) =>
        error instanceof ConflictError &&
        error.message === "This Domain is already admitted to another Instance" &&
        error.existingId === "dom_01hzy0f2m8e9rb6w4t7kq3xv5n",
    );
  } finally {
    await api.close();
  }
});

for (const [name, expected] of [
  ["domain-has-mail-accounts", DomainHasMailAccountsError],
  ["domain-is-primary", DomainIsPrimaryError],
  ["domain-is-last", DomainIsLastError],
] as const) {
  await test(`a deletion refused as ${name} rejects with ${expected.name}`, async () => {
    const api = await answering(409, problem(name, 409));
    try {
      await assert.rejects(
        managementClient(api.origin, "key").domains.delete({
          params: { domainId: DomainId.make() },
        }),
        (error: unknown) =>
          error instanceof expected &&
          error instanceof ConflictError &&
          error.name === expected.name,
      );
    } finally {
      await api.close();
    }
  });
}

await test("an Instance deletion refused for its Domains rejects with InstanceDomainsChangedError", async () => {
  const api = await answering(409, problem("instance-domains-changed", 409));
  try {
    await assert.rejects(
      managementClient(api.origin, "key").instances.delete({
        params: { instanceId: instance },
        query: { confirm: "example.test", expectedDomainIds: [DomainId.make()] },
      }),
      (error: unknown) =>
        error instanceof InstanceDomainsChangedError && error instanceof ConflictError,
    );
  } finally {
    await api.close();
  }
});

await test("a Domain or Mail Account refused by an Instance being deleted rejects with InstanceIsDeletingError", async () => {
  const api = await answering(409, problem("instance-is-deleting", 409));
  try {
    const { domains, mailAccounts } = managementClient(api.origin, "key");
    for (const refused of [
      () => domains.create({ params: { instanceId: instance }, payload: { name: "example.test" } }),
      () => domains.checkRecords({ params: { domainId: DomainId.make() } }),
      () =>
        mailAccounts.create({
          params: { instanceId: instance },
          payload: { address: "alex@example.test" },
        }),
    ]) {
      await assert.rejects(
        refused(),
        (error: unknown) =>
          error instanceof InstanceIsDeletingError && error instanceof ConflictError,
      );
    }
  } finally {
    await api.close();
  }
});

await test("an unreadable answer rejects with ServerError", async () => {
  const api = await answering(200, { unexpected: true });
  try {
    await assert.rejects(
      managementClient(api.origin, "secret").storageQuotas.readInstance({
        params: { instanceId: instance },
      }),
      ServerError,
    );
  } finally {
    await api.close();
  }
});

await test("an unreachable API rejects with UnavailableError", async () => {
  const api = await answering(200, {});
  await api.close();
  await assert.rejects(
    managementClient(api.origin, "secret").storageQuotas.readInstance({
      params: { instanceId: instance },
    }),
    UnavailableError,
  );
});

await test("a successful answer resolves with plain data", async () => {
  const usage = {
    limitBytes: "10",
    mailAccountDefaultBytes: null,
    usageBytes: "3",
    billingManaged: false,
  };
  const api = await answering(200, usage);
  try {
    assert.deepEqual(
      await managementClient(api.origin, "secret").storageQuotas.readInstance({
        params: { instanceId: instance },
      }),
      usage,
    );
    assert.deepEqual(api.requests, [`GET /v1/instances/${instance}/storage-quota`]);
  } finally {
    await api.close();
  }
});

await test("the Effect client round-trips each declared quota operation", async () => {
  const instanceQuota = {
    limitBytes: null,
    mailAccountDefaultBytes: "1000",
    usageBytes: "17",
    billingManaged: false,
  };
  const mailQuota = { limitBytes: null, effectiveLimitBytes: "1000", usageBytes: "17" };
  const mailAccountId = MailAccountId.make();
  const quotaApi = HttpApi.make("quotas")
    .add(storageQuotasGroup)
    .middleware(HttpApiMiddleware.ProblemDetails);
  const handlers = HttpApiBuilder.group(quotaApi, "storageQuotas", (group) =>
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
        assert.equal(params.mailAccountId, mailAccountId);
        return Effect.succeed(mailQuota);
      })
      .handle("updateMailAccount", ({ params, payload }) => {
        assert.equal(params.mailAccountId, mailAccountId);
        assert.deepEqual(payload, { limitBytes: "5" });
        return Effect.succeed({ ...mailQuota, limitBytes: "5", effectiveLimitBytes: "5" });
      }),
  );
  const app = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(quotaApi).pipe(
      Layer.provide(handlers),
      Layer.provideMerge(
        Layer.mergeAll(
          HttpServer.layerServices,
          HttpApiMiddleware.layerProblemDetails({ includeDetails: true }),
          Layer.succeed(Authorization, {
            bearer: (response, { credential }) => {
              assert.equal(Redacted.value(credential), "secret");
              return Effect.provideService(response, CurrentCaller, {
                kind: "user",
                userId: UserId.make(),
                isAdministrator: false,
              });
            },
          }),
        ),
      ),
    ),
    { disableLogger: true },
  );
  const server = createServer((request, response) => {
    void (async () => {
      request.setEncoding("utf8");
      let body = "";
      for await (const chunk of request) {
        assert.ok(typeof chunk === "string");
        body += chunk;
      }
      const headers = new Headers();
      for (const [name, values] of Object.entries(request.headers)) {
        if (typeof values === "string") headers.set(name, values);
        else values?.forEach((value) => headers.append(name, value));
      }
      const result = await app.handler(
        new Request(new URL(request.url ?? "/", "http://localhost"), {
          method: request.method ?? "GET",
          headers,
          ...(body.length === 0 ? {} : { body }),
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
    const { storageQuotas: client } = Effect.runSync(
      managementEffects(new URL(`http://127.0.0.1:${bound.port}`), Redacted.make("secret")),
    );
    assert.deepEqual(
      await Effect.runPromise(client.readInstance({ params: { instanceId: instance } })),
      instanceQuota,
    );
    assert.deepEqual(
      await Effect.runPromise(
        client.updateInstance({ params: { instanceId: instance }, payload: { limitBytes: "50" } }),
      ),
      {
        ...instanceQuota,
        limitBytes: "50",
      },
    );
    assert.deepEqual(
      await Effect.runPromise(client.readMailAccount({ params: { mailAccountId } })),
      mailQuota,
    );
    assert.deepEqual(
      await Effect.runPromise(
        client.updateMailAccount({
          params: { mailAccountId },
          payload: { limitBytes: "5" },
        }),
      ),
      {
        ...mailQuota,
        limitBytes: "5",
        effectiveLimitBytes: "5",
      },
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.dispose();
  }
});
