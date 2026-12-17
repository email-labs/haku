/** Runs the domain command against a migrated, disposable Platform Registry. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Context, Effect, ManagedRuntime, Schema } from "effect";

import { registryUrl } from "../src/config";
import { Registry, registryLayer } from "../src/database";
import { domainClaims, domainRoutes, domains, instances, recordChecks } from "../src/schema";

const database = ManagedRuntime.make(registryLayer(await Effect.runPromise(registryUrl)));
const query = <A, E>(
  use: (registry: Context.Service.Shape<typeof Registry>) => Effect.Effect<A, E>,
) => database.runPromise(Registry.use(use));
const instance = crypto.randomUUID();
const otherInstance = crypto.randomUUID();
const secret = "c".repeat(64);
const newDomain = () => `${crypto.randomUUID()}.example.test`;
const CheckRequest = Schema.Struct({
  instance_id: Schema.String,
  domain: Schema.String,
  token: Schema.String,
});
const requests: (typeof CheckRequest.Type)[] = [];
const outcomes = new Map<string, "passes" | "mismatched" | "unknown">();
const mxOutcomes = new Map<string, "passes" | "mismatched">();
const mxFirst = new Set<string>();
const omittedPurpose = new Map<string, "ownership" | "mx">();
const invalidDomainNames = new Set<string>();
const unavailable = new Set<string>();
const beforeReply = new Map<string, () => Promise<void>>();
const wrongDomain = new Set<string>();
const otherValue = "other-proof";
const selectorChecks = new Map<
  string,
  {
    purpose: "dkim";
    type: "TXT";
    name: string;
    expected_value: string;
    found_value: string | null;
    result: "passes" | "missing";
  }[]
>();
const edgeHostname = "mx.example.test";
const otherHost = "mail.other.test.";

const compute = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/internal/check-records") {
      return new Response(null, { status: 404 });
    }
    if (request.headers.get("Authorization") !== `Bearer ${secret}`) {
      return new Response(null, { status: 401 });
    }
    const body = Schema.decodeUnknownSync(CheckRequest)(await request.json());
    requests.push(body);
    await beforeReply.get(body.domain)?.();
    if (invalidDomainNames.has(body.domain)) return new Response(null, { status: 400 });
    if (unavailable.has(body.domain)) return new Response(null, { status: 503 });
    const result = outcomes.get(body.domain) ?? "missing";
    const expectedValue = body.token;
    const foundValue =
      result === "passes" ? expectedValue : result === "mismatched" ? otherValue : null;
    const mxResult = mxOutcomes.get(body.domain) ?? "missing";
    const records = [
      {
        purpose: "ownership",
        type: "TXT",
        name: "proof.example.test",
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
      ...(selectorChecks.get(body.domain) ?? []),
    ];
    if (mxFirst.has(body.domain)) records.reverse();
    return Response.json(
      records.filter(({ purpose }) => purpose !== omittedPurpose.get(body.domain)),
    );
  },
});

async function run(action: string, domain: string, instanceId: string = instance) {
  const command = Bun.spawn(
    [process.execPath, "run", "domain", action, "--instance", instanceId, "--domain", domain],
    {
      cwd: `${import.meta.dir}/..`,
      env: {
        ...process.env,
        HAKU_COMPUTE_URL: compute.url.href,
        HAKU_CONTROL_PLANE_SECRET: secret,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [code, stdout, stderr] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

function output(command: Awaited<ReturnType<typeof run>>): unknown {
  expect(command.code, command.stdout + command.stderr).toBe(0);
  return JSON.parse(command.stdout);
}

const routes = (domain: string) =>
  query((registry) =>
    registry
      .select({ instance_id: domainRoutes.instanceId })
      .from(domainRoutes)
      .where(eq(domainRoutes.domain, domain)),
  );

const savedClaims = (domain: string) =>
  query((registry) => registry.select().from(domainClaims).where(eq(domainClaims.domain, domain)));

const savedChecks = (domain: string, instanceId = instance) =>
  query((registry) =>
    registry
      .select({
        purpose: recordChecks.purpose,
        type: recordChecks.recordType,
        name: recordChecks.recordName,
        expected_value: recordChecks.expectedValue,
        found_value: recordChecks.foundValue,
        result: recordChecks.result,
        checked_at: recordChecks.checkedAt,
      })
      .from(recordChecks)
      .where(and(eq(recordChecks.domain, domain), eq(recordChecks.instanceId, instanceId))),
  );

beforeAll(async () => {
  await query((registry) =>
    registry.insert(instances).values([{ id: instance }, { id: otherInstance }]),
  );
});

afterAll(async () => {
  await compute.stop(true);
  try {
    await query((registry) =>
      registry.delete(domains).where(inArray(domains.instanceId, [instance, otherInstance])),
    );
    await query((registry) =>
      registry.delete(instances).where(inArray(instances.id, [instance, otherInstance])),
    );
  } finally {
    await database.dispose();
  }
});

test("the migration backfills the purpose of existing TXT and MX Record Checks", async () => {
  const migration = await Bun.file(
    new URL("../drizzle/20261217180353_record-check-purpose/migration.sql", import.meta.url),
  ).text();
  const checks = await query((registry) =>
    registry.transaction((transaction) =>
      Effect.gen(function* () {
        yield* transaction.execute(sql`
          CREATE TEMP TABLE record_checks (domain text, record_type text, record_name text)
          ON COMMIT DROP
        `);
        yield* transaction.execute(sql`SET LOCAL search_path TO pg_temp`);
        yield* transaction.execute(sql`
          INSERT INTO record_checks VALUES
            ('example.test', 'TXT', '_haku.example.test'),
            ('example.test', 'MX', 'example.test'),
            ('example.test', 'TXT', 'active._domainkey.example.test')
        `);
        for (const statement of migration.split("--> statement-breakpoint")) {
          yield* transaction.execute(sql.raw(statement));
        }
        const checks = yield* transaction.execute(sql`
          SELECT record_name, purpose FROM record_checks ORDER BY purpose::text
        `);
        yield* transaction.execute(sql`DROP TABLE record_checks`);
        yield* transaction.execute(sql`DROP TYPE record_check_purpose`);
        return checks;
      }),
    ),
  );
  expect(checks.rows).toEqual([
    { record_name: "active._domainkey.example.test", purpose: "dkim" },
    { record_name: "example.test", purpose: "mx" },
    { record_name: "_haku.example.test", purpose: "ownership" },
  ]);
});

test("claim prints and saves every Record Check and keeps its token across commands", async () => {
  const domain = newDomain();
  mxOutcomes.set(domain, "passes");
  const mx = {
    purpose: "mx",
    type: "MX",
    name: domain,
    expected_value: "mx.example.test",
    found_value: "Mx.Example.Test.",
    result: "passes",
  };
  const first = output(await run("claim", domain.toUpperCase()));
  expect(first).toEqual([
    {
      purpose: "ownership",
      type: "TXT",
      name: "proof.example.test",
      expected_value: expect.stringMatching(/^[0-9a-f-]{36}$/),
      found_value: null,
      result: "missing",
    },
    mx,
  ]);
  expect(output(await run("claim", domain))).toEqual(first);
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining([
      {
        purpose: "ownership",
        type: "TXT",
        name: "proof.example.test",
        expected_value: expect.stringMatching(/^[0-9a-f-]{36}$/),
        found_value: null,
        result: "missing",
        checked_at: expect.any(Date),
      },
      { ...mx, checked_at: expect.any(Date) },
    ]),
  );
  expect(await routes(domain)).toEqual([]);

  const claimRequests = requests.filter((request) => request.domain === domain);
  expect(claimRequests).toHaveLength(2);
  expect(claimRequests[0]).toMatchObject({ instance_id: instance, domain });
  expect(claimRequests[1]).toEqual(claimRequests[0]);
});

test("overlapping first claims report checks for the same saved token", async () => {
  const domain = newDomain();
  const firstLookup = Promise.withResolvers<void>();
  const resumeLookup = Promise.withResolvers<void>();
  beforeReply.set(domain, () => {
    beforeReply.delete(domain);
    firstLookup.resolve();
    return resumeLookup.promise;
  });

  const firstClaim = run("claim", domain);
  const second = await (async () => {
    try {
      await Promise.race([firstLookup.promise, firstClaim]);
      expect(await savedClaims(domain)).toEqual([]);
      return output(await run("claim", domain));
    } finally {
      resumeLookup.resolve();
    }
  })();
  expect(output(await firstClaim)).toEqual(second);
  const claims = await savedClaims(domain);
  expect(claims).toHaveLength(1);
  expect(await savedChecks(domain)).toContainEqual(
    expect.objectContaining({ expected_value: claims[0]?.token }),
  );
});

test("claim refuses a Domain routed to another Instance without revealing the owner", async () => {
  const domain = newDomain();
  await query((registry) =>
    registry.insert(domains).values({ name: domain, instanceId: otherInstance }),
  );

  const { code, stdout, stderr } = await run("claim", domain);
  expect(code).toBe(1);
  expect(stdout + stderr).toContain("The Domain already belongs to another Instance");
  expect(stdout + stderr).not.toContain(otherInstance);
  expect(requests.some((request) => request.domain === domain)).toBe(false);
});

test("a passing ownership check admits the Domain while saving a mismatched MX check", async () => {
  const domain = newDomain();
  outcomes.set(domain, "passes");
  output(await run("claim", domain));
  expect(await routes(domain)).toEqual([]);

  mxOutcomes.set(domain, "mismatched");
  mxFirst.add(domain);
  const mx = {
    purpose: "mx",
    type: "MX",
    name: domain,
    expected_value: "mx.example.test",
    found_value: "mail.other.test.",
    result: "mismatched",
  };
  const records = output(await run("check", domain));
  expect(records).toEqual([
    mx,
    {
      purpose: "ownership",
      type: "TXT",
      name: "proof.example.test",
      expected_value: expect.stringMatching(/^[0-9a-f-]{36}$/),
      found_value: expect.stringMatching(/^[0-9a-f-]{36}$/),
      result: "passes",
    },
  ]);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        purpose: "ownership",
        type: "TXT",
        name: "proof.example.test",
        result: "passes",
        checked_at: expect.any(Date),
      }),
      { ...mx, checked_at: expect.any(Date) },
    ]),
  );

  mxFirst.delete(domain);
  outcomes.set(domain, "unknown");
  expect(output(await run("check", domain))).toEqual([
    expect.objectContaining({ result: "unknown" }),
    mx,
  ]);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);

  outcomes.set(domain, "mismatched");
  mxOutcomes.set(domain, "passes");
  output(await run("claim", domain));
  const afterClaim = await savedChecks(domain);
  expect(afterClaim.find((row) => row.type === "MX")).toMatchObject({ result: "passes" });
  expect(afterClaim.find((row) => row.type === "TXT")).toMatchObject({
    found_value: otherValue,
    result: "mismatched",
  });
});

test("a passing MX alone never admits a Domain while checks replace saved results", async () => {
  const domain = newDomain();
  mxOutcomes.set(domain, "passes");
  const mx = { purpose: "mx", type: "MX", name: domain, result: "passes" };
  output(await run("claim", domain));
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "TXT", result: "missing" }),
      expect.objectContaining(mx),
    ]),
  );

  mxFirst.add(domain);
  expect(output(await run("check", domain))).toEqual([
    expect.objectContaining(mx),
    expect.objectContaining({ purpose: "ownership", result: "missing", found_value: null }),
  ]);
  mxFirst.delete(domain);
  expect(await routes(domain)).toEqual([]);
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "TXT", result: "missing", checked_at: expect.any(Date) }),
      expect.objectContaining(mx),
    ]),
  );

  await query((registry) =>
    registry.insert(recordChecks).values({
      domain,
      instanceId: instance,
      purpose: "dkim",
      recordType: "TXT",
      recordName: "obsolete.example.test",
      expectedValue: "obsolete",
      result: "missing",
    }),
  );

  for (const [result, found_value] of [
    ["mismatched", otherValue],
    ["unknown", null],
  ] as const) {
    outcomes.set(domain, result);
    const previous = await savedChecks(domain);
    expect(output(await run("check", domain))).toEqual([
      expect.objectContaining({ result, found_value }),
      expect.objectContaining(mx),
    ]);
    expect(await routes(domain)).toEqual([]);
    const saved = await savedChecks(domain);
    expect(saved).toHaveLength(2);
    expect(saved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "proof.example.test",
          result,
          found_value,
          checked_at: expect.any(Date),
        }),
        expect.objectContaining(mx),
      ]),
    );
    expect(saved.find((row) => row.name === "proof.example.test")?.checked_at).not.toEqual(
      previous.find((row) => row.name === "proof.example.test")?.checked_at,
    );
  }
});

test("a Compute failure on first claim saves neither a claim nor Record Checks", async () => {
  const domain = newDomain();
  unavailable.add(domain);

  const refused = await run("claim", domain);
  expect(refused.code).toBe(1);
  expect(refused.stdout + refused.stderr).toContain("Compute refused the Record Check (HTTP 503)");
  expect(requests.find((request) => request.domain === domain)).toHaveProperty("token");
  expect(await savedClaims(domain)).toEqual([]);
  expect(await savedChecks(domain)).toEqual([]);
  expect(await routes(domain)).toEqual([]);
});

test("Compute failures leave the saved claim, Record Checks and routing unchanged", async () => {
  const domain = newDomain();
  outcomes.set(domain, "passes");
  output(await run("claim", domain));
  output(await run("check", domain));
  const previous = await savedChecks(domain);
  const claims = await savedClaims(domain);

  unavailable.add(domain);
  const refused = await run("check", domain);
  expect(refused.code).toBe(1);
  expect(refused.stdout + refused.stderr).toContain("Compute refused the Record Check (HTTP 503)");
  expect(await savedChecks(domain)).toEqual(previous);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);

  unavailable.delete(domain);
  for (const purpose of ["ownership", "mx"] as const) {
    omittedPurpose.set(domain, purpose);
    const incomplete = await run("check", domain);
    expect(incomplete.code).toBe(1);
    expect(incomplete.stdout + incomplete.stderr).toContain("Invalid Compute API response");
    expect(await savedClaims(domain)).toEqual(claims);
    expect(await savedChecks(domain)).toEqual(previous);
    expect(await routes(domain)).toEqual([{ instance_id: instance }]);
  }
  omittedPurpose.delete(domain);
  wrongDomain.add(domain);
  const invalid = await run("claim", domain);
  expect(invalid.code).toBe(1);
  expect(invalid.stdout + invalid.stderr).toContain("Invalid Compute API response");
  expect(await savedClaims(domain)).toEqual(claims);
  expect(await savedChecks(domain)).toEqual(previous);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);
});

test("claim and check explain malformed Instance IDs, and claim explains a refused Domain name", async () => {
  for (const action of ["claim", "check"]) {
    const invalidId = await run(action, newDomain(), "not-a-uuid");
    expect(invalidId.code).toBe(1);
    expect(invalidId.stdout + invalidId.stderr).toContain("--instance must be a UUID");
  }

  const domain = "\u212A.example.test";
  invalidDomainNames.add(domain);
  const invalidDomain = await run("claim", domain);
  expect(invalidDomain.code).toBe(1);
  expect(invalidDomain.stdout + invalidDomain.stderr).toContain("Compute refused the Domain name");
  expect(requests.some((request) => request.domain === domain)).toBe(true);
  expect(await savedClaims(domain)).toEqual([]);

  // Claim refuses an invalid Domain, so it never has a claim to check.
  const sent = requests.length;
  const unclaimed = await run("check", domain);
  expect(unclaimed.code).toBe(1);
  expect(unclaimed.stdout + unclaimed.stderr).toContain("No claim for this Domain and Instance");
  expect(requests.slice(sent)).toEqual([]);
});

test("competing claims have distinct tokens and a losing admission keeps its earlier Record Checks", async () => {
  const domain = newDomain();
  const firstClaim = output(await run("claim", domain, instance));
  const otherClaim = output(await run("claim", domain, otherInstance));
  expect(firstClaim).not.toEqual(otherClaim);
  const firstChecks = await savedChecks(domain, instance);
  const otherChecks = await savedChecks(domain, otherInstance);

  outcomes.set(domain, "passes");
  const attempts = await Promise.all([
    run("check", domain, instance),
    run("check", domain, otherInstance),
  ]);
  expect(attempts.map(({ code }) => code)).toEqual(expect.arrayContaining([0, 1]));
  const [winner, loser] =
    attempts[0]?.code === 0 ? [instance, otherInstance] : [otherInstance, instance];
  expect(await routes(domain)).toEqual([{ instance_id: winner }]);
  expect(await savedChecks(domain, winner)).toHaveLength(2);
  expect(await savedChecks(domain, loser)).toEqual(loser === instance ? firstChecks : otherChecks);
});

test("check and claim print and replace each DKIM Record Check after admission", async () => {
  const domain = newDomain();
  outcomes.set(domain, "passes");
  output(await run("claim", domain));
  output(await run("check", domain));
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);

  const active = {
    purpose: "dkim" as const,
    type: "TXT" as const,
    name: "active-selector.example.test",
    expected_value: "active-key",
    found_value: "active-key",
    result: "passes" as const,
  };
  const pending = {
    purpose: "dkim" as const,
    type: "TXT" as const,
    name: "pending-selector.example.test",
    expected_value: "pending-key",
    found_value: null,
    result: "missing" as const,
  };
  selectorChecks.set(domain, [active, pending]);
  outcomes.set(domain, "unknown");

  expect(output(await run("check", domain))).toEqual(
    expect.arrayContaining([expect.objectContaining({ result: "unknown" }), active, pending]),
  );
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining(
      [active, pending].map((check) => ({ ...check, checked_at: expect.any(Date) })),
    ),
  );

  const updated = { ...active, found_value: null, result: "missing" as const };
  selectorChecks.set(domain, [updated]);
  expect(output(await run("claim", domain))).toEqual(expect.arrayContaining([updated]));
  const saved = await savedChecks(domain);
  expect(saved).toContainEqual({ ...updated, checked_at: expect.any(Date) });
  expect(saved.find(({ name }) => name === pending.name)).toBeUndefined();
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);
});
