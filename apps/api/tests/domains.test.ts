/** Exercises the shared Domains Effect service against a migrated Platform Registry. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import { and, eq, inArray } from "drizzle-orm";
import { Context, Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";

import { registryUrl } from "../src/config";
import { Registry, registryLayer } from "../src/database";
import { Domains, domainsLayer, type DomainCheckError } from "../src/domains";
import {
  domainClaims,
  domainRoutes,
  domains,
  instances,
  organizations,
  recordChecks,
} from "../src/schema";

const registry = registryLayer(await Effect.runPromise(registryUrl));
const organization = OrganizationId.make();
const instance = InstanceId.make();
const otherInstance = InstanceId.make();
const secret = Redacted.make("d".repeat(64));
const newDomain = () => `${crypto.randomUUID()}.example.test`;

const CheckRequest = Schema.Struct({
  instance_id: Schema.String,
  domain: Schema.String,
  token: Schema.String,
});

const requests: (typeof CheckRequest.Type)[] = [];
const outcomes = new Map<string, "passes" | "mismatched" | "unknown">();
const mxOutcomes = new Map<string, "passes" | "mismatched">();
const invalidDomainNames = new Set<string>();
const unavailable = new Set<string>();
const nonJson = new Set<string>();
const omittedPurpose = new Map<string, "ownership" | "mx">();
const wrongDomain = new Set<string>();
const beforeReply = new Map<string, () => Promise<void>>();
const edgeHostname = "mx.example.test";
const otherHost = "mail.other.test.";
const otherValue = "other-proof";

const compute = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/internal/check-records") {
      return new Response(null, { status: 404 });
    }
    if (request.headers.get("Authorization") !== `Bearer ${Redacted.value(secret)}`) {
      return new Response(null, { status: 401 });
    }
    const body = Schema.decodeUnknownSync(CheckRequest)(await request.json());
    requests.push(body);
    await beforeReply.get(body.domain)?.();
    if (invalidDomainNames.has(body.domain)) return new Response(null, { status: 400 });
    if (unavailable.has(body.domain)) return new Response(null, { status: 503 });
    if (nonJson.has(body.domain)) {
      return new Response("not-json", { status: 200, headers: { "content-type": "text/plain" } });
    }
    const result = outcomes.get(body.domain) ?? "missing";
    const expectedValue = body.token;
    const foundValue =
      result === "passes" ? expectedValue : result === "mismatched" ? otherValue : null;
    const mxResult = mxOutcomes.get(body.domain) ?? "missing";
    const records = [
      {
        purpose: "ownership",
        type: "TXT",
        name: `_haku.${body.domain}`,
        expected_value: expectedValue,
        found_value: foundValue,
        result,
      },
      {
        purpose: "mx",
        type: "MX",
        name: wrongDomain.has(body.domain) ? "unrelated.test" : body.domain,
        expected_value: edgeHostname,
        found_value:
          mxResult === "passes" ? "Mx.Example.Test." : mxResult === "mismatched" ? otherHost : null,
        result: mxResult,
      },
    ];
    return Response.json(
      records.filter(({ purpose }) => purpose !== omittedPurpose.get(body.domain)),
    );
  },
});

const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    registry,
    domainsLayer({ computeUrl: compute.url, secret }).pipe(
      Layer.provide(Layer.mergeAll(registry, FetchHttpClient.layer, SecureRandom.layerWebCrypto)),
    ),
  ),
);

const query = <A, E>(use: (db: Context.Service.Shape<typeof Registry>) => Effect.Effect<A, E>) =>
  runtime.runPromise(Registry.use(use));

const runDomains = <A, E>(
  use: (service: Context.Service.Shape<typeof Domains>) => Effect.Effect<A, E>,
) => runtime.runPromise(Domains.use(use));

const failDomains = <A, E>(
  use: (service: Context.Service.Shape<typeof Domains>) => Effect.Effect<A, E>,
) => runtime.runPromise(Domains.use(use).pipe(Effect.flip));

const routes = (domain: string) =>
  query((db) =>
    db
      .select({ instanceId: domainRoutes.instanceId })
      .from(domainRoutes)
      .where(eq(domainRoutes.domain, domain)),
  );

const savedClaims = (domain: string) =>
  query((db) => db.select().from(domainClaims).where(eq(domainClaims.domain, domain)));

const savedChecks = (domain: string, instanceId = instance) =>
  query((db) =>
    db
      .select({
        purpose: recordChecks.purpose,
        type: recordChecks.recordType,
        name: recordChecks.recordName,
        expectedValue: recordChecks.expectedValue,
        foundValue: recordChecks.foundValue,
        result: recordChecks.result,
      })
      .from(recordChecks)
      .where(and(eq(recordChecks.domain, domain), eq(recordChecks.instanceId, instanceId))),
  );

/** Maps every Domain service failure to an HTTP status purely by tag, without inspecting messages. */
const statusFor = (error: DomainCheckError): number => {
  switch (error._tag) {
    case "InvalidDomainName":
      return 400;
    case "DomainNotFound":
      return 404;
    case "DomainAlreadyOwned":
    case "DomainTokenChanged":
      return 409;
    case "ComputeUnavailable":
      return 503;
    case "InvalidComputeResponse":
    case "DomainOperationFailed":
      return 500;
  }
};

beforeAll(async () => {
  await query((db) =>
    db.insert(organizations).values({ id: organization, name: "Domains Test", slug: organization }),
  );
  await query((db) =>
    db.insert(instances).values([
      { id: instance, organizationId: organization },
      { id: otherInstance, organizationId: organization },
    ]),
  );
});

afterAll(async () => {
  await compute.stop(true);
  try {
    await query((db) =>
      db.delete(domains).where(inArray(domains.instanceId, [instance, otherInstance])),
    );
    await query((db) =>
      db.delete(instances).where(inArray(instances.id, [instance, otherInstance])),
    );
    await query((db) => db.delete(organizations).where(eq(organizations.id, organization)));
  } finally {
    await runtime.dispose();
  }
});

test("claim normalizes ASCII domain case, saves checks without admitting and reuses the token", async () => {
  const domain = newDomain();
  mxOutcomes.set(domain, "passes");

  const first = await runDomains((service) =>
    service.claim({ instanceId: instance, domain: domain.toUpperCase() }),
  );
  expect(first).toEqual({
    id: expect.any(String),
    instanceId: instance,
    domain,
    admitted: false,
    records: [
      {
        purpose: "ownership",
        type: "TXT",
        name: `_haku.${domain}`,
        expectedValue: expect.stringMatching(/^[0-9a-f-]{36}$/),
        foundValue: null,
        result: "missing",
        checkedAt: expect.any(Date),
      },
      {
        purpose: "mx",
        type: "MX",
        name: domain,
        expectedValue: edgeHostname,
        foundValue: "Mx.Example.Test.",
        result: "passes",
        checkedAt: expect.any(Date),
      },
    ],
  });
  expect(await routes(domain)).toEqual([]);

  const second = await runDomains((service) => service.claim({ instanceId: instance, domain }));
  expect(second.records[0]?.expectedValue).toBe(first.records[0]?.expectedValue);
  expect(second.admitted).toBe(false);
});

test("check admits on passing ownership regardless of MX and keeps admission on later checks", async () => {
  const domain = newDomain();
  mxOutcomes.set(domain, "passes");
  await runDomains((service) => service.claim({ instanceId: instance, domain }));

  const pending = await runDomains((service) => service.check({ instanceId: instance, domain }));
  expect(pending.admitted).toBe(false);
  expect(await routes(domain)).toEqual([]);

  outcomes.set(domain, "passes");
  mxOutcomes.set(domain, "mismatched");
  const admitted = await runDomains((service) => service.check({ instanceId: instance, domain }));
  expect(admitted.admitted).toBe(true);
  expect(await routes(domain)).toEqual([{ instanceId: instance }]);

  outcomes.set(domain, "unknown");
  const rechecked = await runDomains((service) => service.check({ instanceId: instance, domain }));
  expect(rechecked.admitted).toBe(true);
  expect(await routes(domain)).toEqual([{ instanceId: instance }]);
});

test("claim and check fail with DomainAlreadyOwned without revealing the owning Instance", async () => {
  const domain = newDomain();
  await query((db) => db.insert(domains).values({ name: domain, instanceId: otherInstance }));

  const claimError = await failDomains((service) =>
    service.claim({ instanceId: instance, domain }),
  );
  expect(claimError._tag).toBe("DomainAlreadyOwned");
  expect(statusFor(claimError)).toBe(409);
  expect(JSON.stringify(claimError)).not.toContain(otherInstance);

  const checkError = await failDomains((service) =>
    service.check({ instanceId: instance, domain }),
  );
  expect(checkError._tag).toBe("DomainAlreadyOwned");
  expect(statusFor(checkError)).toBe(409);
  expect(JSON.stringify(checkError)).not.toContain(otherInstance);
  expect(requests.some((request) => request.domain === domain)).toBe(false);
});

test("competing admissions award the Domain to one Instance and fail the loser with DomainAlreadyOwned", async () => {
  const domain = newDomain();
  await runDomains((service) => service.claim({ instanceId: instance, domain }));
  await runDomains((service) => service.claim({ instanceId: otherInstance, domain }));
  const firstChecks = await savedChecks(domain, instance);
  const otherChecks = await savedChecks(domain, otherInstance);

  outcomes.set(domain, "passes");
  const results = await Promise.all([
    runtime.runPromise(
      Domains.use((service) => service.check({ instanceId: instance, domain })).pipe(Effect.result),
    ),
    runtime.runPromise(
      Domains.use((service) => service.check({ instanceId: otherInstance, domain })).pipe(
        Effect.result,
      ),
    ),
  ]);
  const [first, second] = results;
  expect(results.filter((entry) => entry._tag === "Success")).toHaveLength(1);
  const failure =
    first._tag === "Failure"
      ? first.failure
      : second._tag === "Failure"
        ? second.failure
        : undefined;
  expect(failure?._tag).toBe("DomainAlreadyOwned");

  const loser = first._tag === "Failure" ? instance : otherInstance;
  expect(await savedChecks(domain, loser)).toEqual(loser === instance ? firstChecks : otherChecks);
});

test("check fails with DomainNotFound when no claim exists without calling Compute", async () => {
  const domain = newDomain();
  const sent = requests.length;

  const error = await failDomains((service) => service.check({ instanceId: instance, domain }));
  expect(error._tag).toBe("DomainNotFound");
  expect(statusFor(error)).toBe(404);
  if (error._tag === "DomainNotFound") {
    expect(error.domain).toBe(domain);
    expect(error.instanceId).toBe(instance);
  }
  expect(requests.slice(sent)).toEqual([]);
});

test("claim fails with InvalidDomainName on Compute HTTP 400 and preserves non-ASCII labels", async () => {
  const domain = "\u212A.example.test";
  invalidDomainNames.add(domain);

  const error = await failDomains((service) => service.claim({ instanceId: instance, domain }));
  expect(error._tag).toBe("InvalidDomainName");
  expect(statusFor(error)).toBe(400);
  if (error._tag === "InvalidDomainName") {
    expect(error.domain).toBe(domain);
  }
  expect(requests.some((request) => request.domain === domain)).toBe(true);
  expect(await savedClaims(domain)).toEqual([]);
});

test("Compute 503 and unreachable endpoints fail with ComputeUnavailable without altering saved checks", async () => {
  const domain = newDomain();
  await runDomains((service) => service.claim({ instanceId: instance, domain }));
  const previous = await savedChecks(domain);

  unavailable.add(domain);
  const statusError = await failDomains((service) =>
    service.check({ instanceId: instance, domain }),
  );
  expect(statusError._tag).toBe("ComputeUnavailable");
  expect(statusFor(statusError)).toBe(503);
  if (statusError._tag === "ComputeUnavailable") {
    expect(statusError.status).toBe(503);
  }
  expect(await savedChecks(domain)).toEqual(previous);
  unavailable.delete(domain);

  const closedServer = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const closedUrl = closedServer.url;
  await closedServer.stop(true);

  const unreachableError = await runtime.runPromise(
    Domains.use((service) => service.check({ instanceId: instance, domain })).pipe(
      Effect.provide(
        domainsLayer({ computeUrl: closedUrl, secret }).pipe(
          Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)),
        ),
      ),
      Effect.flip,
    ),
  );
  expect(unreachableError._tag).toBe("ComputeUnavailable");
  expect(statusFor(unreachableError)).toBe(503);
  if (unreachableError._tag === "ComputeUnavailable") {
    expect(unreachableError.status).toBeUndefined();
  }
  expect(await savedChecks(domain)).toEqual(previous);
});

test("malformed or incomplete Compute responses fail with InvalidComputeResponse", async () => {
  const domain = newDomain();
  await runDomains((service) => service.claim({ instanceId: instance, domain }));
  const previous = await savedChecks(domain);

  nonJson.add(domain);
  const jsonError = await failDomains((service) => service.check({ instanceId: instance, domain }));
  expect(jsonError._tag).toBe("InvalidComputeResponse");
  expect(statusFor(jsonError)).toBe(500);
  nonJson.delete(domain);

  omittedPurpose.set(domain, "ownership");
  const missingOwnership = await failDomains((service) =>
    service.check({ instanceId: instance, domain }),
  );
  expect(missingOwnership._tag).toBe("InvalidComputeResponse");
  omittedPurpose.delete(domain);

  wrongDomain.add(domain);
  const wrongMx = await failDomains((service) => service.check({ instanceId: instance, domain }));
  expect(wrongMx._tag).toBe("InvalidComputeResponse");
  wrongDomain.delete(domain);

  expect(await savedChecks(domain)).toEqual(previous);
});

test("overlapping first claims retry once and report checks for the same saved token", async () => {
  const domain = newDomain();
  const firstLookup = Promise.withResolvers<void>();
  const resumeLookup = Promise.withResolvers<void>();
  beforeReply.set(domain, () => {
    beforeReply.delete(domain);
    firstLookup.resolve();
    return resumeLookup.promise;
  });

  const firstClaim = runDomains((service) => service.claim({ instanceId: instance, domain }));
  const second = await (async () => {
    try {
      await Promise.race([firstLookup.promise, firstClaim]);
      return await runDomains((service) => service.claim({ instanceId: instance, domain }));
    } finally {
      resumeLookup.resolve();
    }
  })();
  const first = await firstClaim;
  expect(first.records[0]?.expectedValue).toBe(second.records[0]?.expectedValue);
  expect(await savedClaims(domain)).toHaveLength(1);
});

test("claim fails with DomainTokenChanged when the saved token changes across both attempts", async () => {
  const domain = newDomain();
  let calls = 0;
  beforeReply.set(domain, async () => {
    calls += 1;
    await query((db) =>
      db
        .insert(domainClaims)
        .values({ id: DomainId.make(), domain, instanceId: instance, token: crypto.randomUUID() })
        .onConflictDoUpdate({
          target: [domainClaims.domain, domainClaims.instanceId],
          set: { token: crypto.randomUUID() },
        }),
    );
  });

  const error = await failDomains((service) => service.claim({ instanceId: instance, domain }));
  beforeReply.delete(domain);
  expect(calls).toBe(2);
  expect(error._tag).toBe("DomainTokenChanged");
  expect(statusFor(error)).toBe(409);
});

test("registry errors fail with DomainOperationFailed rather than DomainAlreadyOwned", async () => {
  const domain = newDomain();
  const missingInstance = InstanceId.make();

  const error = await failDomains((service) =>
    service.claim({ instanceId: missingInstance, domain }),
  );
  expect(error._tag).toBe("DomainOperationFailed");
  expect(statusFor(error)).toBe(500);
});
