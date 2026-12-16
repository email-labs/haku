/** Runs the domain command against a migrated, disposable Platform Registry. */

import { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Schema } from "effect";

const url = process.env.HAKU_REGISTRY_URL;
if (!url) throw new Error("HAKU_REGISTRY_URL is required");

const sql = new SQL(url);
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
const unavailable = new Set<string>();
const wrongRecord = new Set<string>();
const otherValue = "haku-verification=old-token";
const selectorChecks = new Map<
  string,
  {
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
    if (unavailable.has(body.domain)) return new Response(null, { status: 503 });
    const result = outcomes.get(body.domain) ?? "missing";
    const expectedValue = `haku-verification=${body.token}`;
    const foundValue =
      result === "passes" ? expectedValue : result === "mismatched" ? otherValue : null;
    const mxResult = mxOutcomes.get(body.domain) ?? "missing";
    return Response.json([
      {
        type: "TXT",
        name: wrongRecord.has(body.domain) ? "_haku.unrelated.test" : `_haku.${body.domain}`,
        expected_value: expectedValue,
        found_value: foundValue,
        result,
      },
      {
        type: "MX",
        name: body.domain,
        expected_value: edgeHostname,
        found_value:
          mxResult === "passes" ? "Mx.Example.Test." : mxResult === "mismatched" ? otherHost : null,
        result: mxResult,
      },
      ...(selectorChecks.get(body.domain) ?? []),
    ]);
  },
});

async function run(action: string, domain: string, instanceId = instance) {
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
    command.stdout.text(),
    command.stderr.text(),
  ]);
  return { code, stdout, stderr };
}

function output(command: Awaited<ReturnType<typeof run>>): unknown {
  expect(command.code, command.stdout + command.stderr).toBe(0);
  return JSON.parse(command.stdout);
}

const routes = (domain: string) =>
  sql`SELECT instance_id FROM domain_routes WHERE domain = ${domain}`;

const savedChecks = (domain: string, instanceId = instance) =>
  sql`SELECT record_type AS type, record_name AS name, expected_value, found_value, result, checked_at
      FROM record_checks WHERE domain = ${domain} AND instance_id = ${instanceId}`;

beforeAll(async () => {
  await sql`INSERT INTO instances (id) VALUES (${instance}), (${otherInstance})`;
});

afterAll(async () => {
  await compute.stop(true);
  await sql`DELETE FROM domains WHERE instance_id IN (${instance}, ${otherInstance})`;
  await sql`DELETE FROM instances WHERE id IN (${instance}, ${otherInstance})`;
  await sql.close();
});

test("claim prints the ownership TXT and the MX check and keeps its token across commands", async () => {
  const domain = newDomain();
  mxOutcomes.set(domain, "passes");
  const mx = {
    type: "MX",
    name: domain,
    expected_value: "mx.example.test",
    found_value: "Mx.Example.Test.",
    result: "passes",
  };
  const first = output(await run("claim", domain.toUpperCase()));
  expect(first).toEqual([
    {
      type: "TXT",
      name: `_haku.${domain}`,
      expected_value: expect.stringMatching(/^haku-verification=.+$/),
    },
    mx,
  ]);
  expect(output(await run("claim", domain))).toEqual(first);
  expect(await savedChecks(domain)).toEqual([{ ...mx, checked_at: expect.any(Date) }]);
  expect(await routes(domain)).toEqual([]);

  const claimRequests = requests.filter((request) => request.domain === domain);
  expect(claimRequests).toHaveLength(2);
  expect(claimRequests[0]).toMatchObject({ instance_id: instance, domain });
  expect(claimRequests[1]).toEqual(claimRequests[0]);
});

test("claim refuses a Domain routed to another Instance without revealing the owner", async () => {
  const domain = newDomain();
  await sql`INSERT INTO domains (name, instance_id) VALUES (${domain}, ${otherInstance})`;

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
  const mx = {
    type: "MX",
    name: domain,
    expected_value: "mx.example.test",
    found_value: "mail.other.test.",
    result: "mismatched",
  };
  const records = output(await run("check", domain));
  expect(records).toEqual([
    {
      type: "TXT",
      name: `_haku.${domain}`,
      expected_value: expect.stringMatching(/^haku-verification=.+$/),
      found_value: expect.stringMatching(/^haku-verification=.+$/),
      result: "passes",
    },
    mx,
  ]);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "TXT",
        name: `_haku.${domain}`,
        result: "passes",
        checked_at: expect.any(Date),
      }),
      { ...mx, checked_at: expect.any(Date) },
    ]),
  );

  outcomes.set(domain, "unknown");
  expect(output(await run("check", domain))).toEqual([
    expect.objectContaining({ result: "unknown" }),
    mx,
  ]);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);

  const previous = await savedChecks(domain);
  mxOutcomes.set(domain, "passes");
  output(await run("claim", domain));
  const afterClaim = await savedChecks(domain);
  expect(afterClaim.find((row) => row.type === "MX")).toMatchObject({ result: "passes" });
  expect(afterClaim.find((row) => row.type === "TXT")).toEqual(
    previous.find((row) => row.type === "TXT"),
  );
});

test("a passing MX alone never admits a Domain while checks replace saved results", async () => {
  const domain = newDomain();
  mxOutcomes.set(domain, "passes");
  const mx = { type: "MX", name: domain, result: "passes" };
  output(await run("claim", domain));
  expect(await savedChecks(domain)).toEqual([expect.objectContaining(mx)]);

  expect(output(await run("check", domain))).toEqual([
    expect.objectContaining({ type: "TXT", result: "missing", found_value: null }),
    expect.objectContaining(mx),
  ]);
  expect(await routes(domain)).toEqual([]);
  expect(await savedChecks(domain)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "TXT", result: "missing", checked_at: expect.any(Date) }),
      expect.objectContaining(mx),
    ]),
  );

  await sql`INSERT INTO record_checks
      (domain, instance_id, record_type, record_name, expected_value, result)
      VALUES (${domain}, ${instance}, 'TXT', 'obsolete.example.test', 'obsolete', 'missing')`;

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
          name: `_haku.${domain}`,
          result,
          found_value,
          checked_at: expect.any(Date),
        }),
        expect.objectContaining(mx),
      ]),
    );
    expect(saved.find((row) => row.name === `_haku.${domain}`)?.checked_at).not.toEqual(
      previous.find((row) => row.name === `_haku.${domain}`)?.checked_at,
    );
  }
});

test("Compute failures leave the saved Record Checks and routing unchanged", async () => {
  const domain = newDomain();
  outcomes.set(domain, "passes");
  output(await run("claim", domain));
  output(await run("check", domain));
  const previous = await savedChecks(domain);

  unavailable.add(domain);
  const refused = await run("check", domain);
  expect(refused.code).toBe(1);
  expect(refused.stdout + refused.stderr).toContain("Compute refused the Record Check (HTTP 503)");
  expect(await savedChecks(domain)).toEqual(previous);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);

  unavailable.delete(domain);
  wrongRecord.add(domain);
  const invalid = await run("check", domain);
  expect(invalid.code).toBe(1);
  expect(invalid.stdout + invalid.stderr).toContain("Invalid Compute API response");
  expect(await savedChecks(domain)).toEqual(previous);
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);
});

test("claim and check explain malformed Instance IDs and Domain names", async () => {
  for (const action of ["claim", "check"]) {
    const invalidId = await run(action, newDomain(), "not-a-uuid");
    expect(invalidId.code).toBe(1);
    expect(invalidId.stdout + invalidId.stderr).toContain("--instance must be a UUID");

    const invalidDomain = await run(action, "broken..example.test");
    expect(invalidDomain.code).toBe(1);
    expect(invalidDomain.stdout + invalidDomain.stderr).toContain("--domain must be a domain name");
  }
});

test("competing claims have distinct tokens and a losing admission keeps its earlier MX check", async () => {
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
  expect(attempts.map(({ code }) => code).sort()).toEqual([0, 1]);
  const [winner, loser] =
    attempts[0]?.code === 0 ? [instance, otherInstance] : [otherInstance, instance];
  expect(await routes(domain)).toEqual([{ instance_id: winner }]);
  expect(await savedChecks(domain, winner)).toHaveLength(2);
  expect(await savedChecks(domain, loser)).toEqual(loser === instance ? firstChecks : otherChecks);
});

test("check prints and replaces each DKIM Record Check after admission", async () => {
  const domain = newDomain();
  outcomes.set(domain, "passes");
  output(await run("claim", domain));
  output(await run("check", domain));
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);

  const active = {
    type: "TXT" as const,
    name: `active._domainkey.${domain}`,
    expected_value: "v=DKIM1; k=rsa; p=AQ==",
    found_value: "v=DKIM1; p=AQ==",
    result: "passes" as const,
  };
  const pending = {
    type: "TXT" as const,
    name: `pending._domainkey.${domain}`,
    expected_value: "v=DKIM1; k=rsa; p=Ag==",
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
  expect(output(await run("check", domain))).toEqual(expect.arrayContaining([updated]));
  const saved = await savedChecks(domain);
  expect(saved).toContainEqual({ ...updated, checked_at: expect.any(Date) });
  expect(saved.find(({ name }) => name === pending.name)).toBeUndefined();
  expect(await routes(domain)).toEqual([{ instance_id: instance }]);
});
