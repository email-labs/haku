/** Sets up a fresh install with `haku setup`, and looks at the result through the management API. */

import { afterAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { domain as domainSchema } from "@haku/contract/domains";
import { instance, instanceDetails } from "@haku/contract/instances";
import { listOf } from "@haku/contract/lists";
import { organization } from "@haku/contract/organizations";
import { InstanceId } from "@haku/id";
import { eq, sql } from "drizzle-orm";
import { Effect, Redacted, Schema } from "effect";

import { Registry } from "../src/database";
import { domains, users } from "../src/schema";
import { resolveSetupAnswers, type SetupFlags } from "../src/setup-command";
import type { Terminal } from "../src/storage-quota-setup";
import {
  answer,
  decodeRecordChecksRequest,
  edgeHostname,
  recordChecksOf,
  startCompute,
} from "./compute";
import { insertInstance } from "./fixtures";
import { type Credentials, deploymentSecret, origin, startManagementApi } from "./management";

// Most tests start the command more than once, which takes a while on a busy machine.
setDefaultTimeout(30_000);

/** Runs while Compute checks a Domain, after setup looked at the registry and before it writes. */
let duringCheck: () => Promise<unknown> = () => Promise.resolve();
/** The status Compute refuses every check with, if it does. */
let refusal: number | undefined;

const compute = startCompute({
  "/internal/check-records": async (request) => {
    await duringCheck();
    return refusal === undefined
      ? Response.json(
          recordChecksOf(decodeRecordChecksRequest(request), {
            ownership: "missing",
            mx: "missing",
          }),
        )
      : answer(refusal);
  },
  "/internal/storage-usage": () => Response.json({ usage_bytes: "0" }),
});

const api = await startManagementApi({ computeUrl: compute.url });

/** Leaves the registry as migrations do. It must be disposable: every User is deleted. */
const emptyRegistry = () =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry.execute(
        sql`TRUNCATE users, organizations, domains, deployment_settings, api_keys CASCADE`,
      ),
    ),
  );

beforeEach(async () => {
  duringCheck = () => Promise.resolve();
  refusal = undefined;
  await emptyRegistry();
});

afterAll(async () => {
  await emptyRegistry();
  await api.dispose();
  await compute.stop(true);
});

const answers = {
  name: "Ada Lovelace",
  email: "ada@example.test",
  organization: "Analytical Engines",
  limit: "unlimited",
  "mail-account-default": "10GB",
  domain: "example.test",
};

/** What a script or `docker compose exec -T` gives setup to talk to. */
const unattended: Terminal = {
  interactive: false,
  ask: () => Effect.die("Nobody is there to be asked"),
};

/** Runs `haku setup` without a terminal. An answer of `undefined` leaves its option out. */
async function setUp(
  changes: { readonly [Option in keyof typeof answers]?: string | undefined } = {},
) {
  const options = Object.entries({ ...answers, ...changes }).flatMap(([option, value]) =>
    value === undefined ? [] : [`--${option}`, value],
  );
  const command = Bun.spawn([process.execPath, "run", "haku", "setup", ...options], {
    cwd: `${import.meta.dir}/..`,
    env: {
      ...process.env,
      HAKU_COMPUTE_URL: compute.url.href,
      HAKU_CONTROL_PLANE_SECRET: Redacted.value(deploymentSecret),
      HAKU_AUTH_SECRET: "c".repeat(64),
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  return { code, stdout, output: stdout + stderr };
}

async function succeed(changes?: SetupFlags) {
  const { code, output } = await setUp(changes);
  expect(code, output).toBe(0);
}

async function fail(message: string, changes?: SetupFlags) {
  const { code, output } = await setUp(changes);
  expect(code, output).toBe(1);
  expect(output).toContain(message);
}

const registeredUsers = () =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ id: users.id, email: users.email, isAdministrator: users.isAdministrator })
        .from(users),
    ),
  );

const organizationList = listOf(organization);
const instanceList = listOf(instance);
const domainList = listOf(domainSchema);

const read = async <A, I>(schema: Schema.Codec<A, I>, path: string, session: Credentials) => {
  const response = await api.request({ path }, session);
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(schema)(await response.json());
};

/** What the deployment's only User finds after signing in, by Organization. */
async function installed() {
  const [administrator, ...others] = await registeredUsers();
  if (administrator === undefined) {
    throw new Error("Setup created no User");
  }
  expect(others).toEqual([]);
  expect(administrator.isAdministrator).toBe(true);
  const session = await api.createSession(administrator.id);
  const { data } = await read(organizationList, "/v1/organizations", session);
  const organizations = await Promise.all(
    data.map(async ({ id, name }) => {
      const owned = await read(instanceList, `/v1/organizations/${id}/instances`, session);
      return { name, domains: owned.data.map(({ primaryDomain }) => primaryDomain.name) };
    }),
  );
  return { email: administrator.email, organizations, session };
}

/** The names of the Organizations a User owns, oldest first. */
async function organizationsOf(address: string) {
  const user = (await registeredUsers()).find(({ email }) => email === address);
  const session = await api.createSession(user?.id ?? "");
  return (await read(organizationList, "/v1/organizations", session)).data.map(({ name }) => name);
}

/** What `installed` finds after setup succeeds with `answers` on an empty registry. */
const freshInstall = {
  email: "ada@example.test",
  organizations: [{ name: "Analytical Engines", domains: ["example.test"] }],
};

test("one run creates the Administrator, their Organization and its Instance", async () => {
  await succeed({ email: "Ada@Example.test", domain: "Example.TEST" });

  const { session, ...found } = await installed();
  expect(found).toEqual(freshInstall);

  const { data: organizations } = await read(organizationList, "/v1/organizations", session);
  const [created] = (
    await read(instanceList, `/v1/organizations/${organizations[0]?.id}/instances`, session)
  ).data;
  const { storageQuota } = await read(instanceDetails, `/v1/instances/${created?.id}`, session);
  expect(storageQuota).toMatchObject({
    limitBytes: null,
    mailAccountDefaultBytes: "10000000000",
  });
  const { data } = await read(domainList, `/v1/instances/${created?.id}/domains`, session);
  expect(data).toMatchObject([
    {
      name: "example.test",
      status: "pending",
      isPrimary: true,
      requiredRecords: [
        { purpose: "ownership", type: "TXT", name: "_haku.example.test" },
        { purpose: "mx", type: "MX", expectedValue: edgeHostname },
      ],
    },
  ]);

  // The limits are the defaults of later Instances too.
  const later = await api.request(
    {
      path: `/v1/organizations/${organizations[0]?.id}/instances`,
      payload: { domain: "later.example.test" },
    },
    session,
  );
  const { id } = Schema.decodeUnknownSync(instance)(await later.json());
  expect((await read(instanceDetails, `/v1/instances/${id}`, session)).storageQuota).toMatchObject({
    limitBytes: null,
    mailAccountDefaultBytes: "10000000000",
  });
});

test("setup ends with a Sign-in Link for the Administrator, and is then complete", async () => {
  const readStatus = async () => (await api.request({ path: "/v1/status" })).json();
  expect(await readStatus()).toEqual({ setupComplete: false, signInMethods: [] });
  // Valid, though stricter checks refuse both of its halves.
  const email = "ada/ops@mail.xn--p1ai";
  const { code, stdout, output } = await setUp({ email });
  expect(code, output).toBe(0);
  expect(await readStatus()).toEqual({ setupComplete: true, signInMethods: [] });

  const token = new URLSearchParams(new URL(stdout.trim()).hash.slice(1)).get("token");
  const link = await api.request({ path: "/v1/sign-in-links/lookups", payload: { token } });
  expect(await link.json()).toEqual({ name: answers.name, email });
  const redemption = { path: "/v1/sign-in-links/redemptions", payload: { token } };
  expect((await api.request(redemption, { origin })).status).toBe(204);
});

test("a failure after the User and Organization are written undoes them", async () => {
  const other = await api.createOrganization(await api.createUser(), "Other");
  const instanceId = await api.runtime.runPromise(
    Effect.gen(function* () {
      const id = yield* Effect.sync(InstanceId.make);
      yield* insertInstance({ id, organizationId: other });
      return id;
    }),
  );
  const before = await registeredUsers();
  // Another Instance takes the Domain while Compute is checking it, which setup finds last.
  duringCheck = () =>
    api.runtime.runPromise(
      Registry.use((registry) =>
        registry.insert(domains).values({ name: "example.test", instanceId }),
      ),
    );
  await fail("already admitted to another Instance");
  expect(await registeredUsers()).toEqual(before);

  duringCheck = () => Promise.resolve();
  await api.runtime.runPromise(
    Registry.use((registry) => registry.delete(domains).where(eq(domains.name, "example.test"))),
  );
  await succeed();
  // A leftover Organization would be one more, since the Administrator owns every one.
  expect(await organizationsOf(answers.email)).toEqual(["Other", "Analytical Engines"]);
});

test("the Administrator becomes an owner of every existing Organization", async () => {
  await api.createOrganization(await api.createUser(), "First");
  await api.createOrganization(await api.createUser(), "Second");
  await succeed();
  expect(await organizationsOf(answers.email)).toEqual(["First", "Second", "Analytical Engines"]);
});

test("a second run is refused and writes nothing", async () => {
  await succeed();
  await fail("Haku is already set up", {
    email: "eve@example.test",
    organization: "Late",
    limit: "1GB",
    domain: "late.example.test",
  });
  const { session: _, ...found } = await installed();
  expect(found).toEqual(freshInstall);
});

test("of two overlapping attempts, one succeeds and the other writes nothing", async () => {
  // Both have found setup open once both have reached Compute.
  let waiting = 0;
  const both = Promise.withResolvers<void>();
  duringCheck = () => {
    waiting += 1;
    if (waiting === 2) both.resolve();
    return both.promise;
  };
  const attempts = ["one", "two"].map((name) => ({
    email: `${name}@example.test`,
    organization: name,
    domain: `${name}.example.test`,
  }));
  const results = await Promise.all(attempts.map(setUp));

  expect(results.filter(({ code }) => code === 0)).toHaveLength(1);
  expect(results.find(({ code }) => code === 1)?.output).toContain("Haku is already set up");
  const winner = attempts[results.findIndex(({ code }) => code === 0)];
  const { session: _, ...found } = await installed();
  expect(found).toEqual({
    email: winner?.email ?? "",
    organizations: [{ name: winner?.organization ?? "", domains: [winner?.domain ?? ""] }],
  });
});

test("when Compute is unavailable or refuses the Domain, a later attempt succeeds", async () => {
  refusal = 503;
  await fail("Compute refused the Record Check");
  refusal = 400;
  await fail("Compute refused the Domain name");
  expect(await registeredUsers()).toEqual([]);

  refusal = undefined;
  await succeed();
  const { session: _, ...found } = await installed();
  expect(found).toEqual(freshInstall);
});

test("invalid and missing answers are named and write nothing", async () => {
  const refusalOf = async (changes: SetupFlags) => {
    const flags = Object.fromEntries(
      Object.entries({ ...answers, ...changes }).filter(([, value]) => value !== undefined),
    );
    const { message } = await Effect.runPromise(
      Effect.flip(resolveSetupAnswers({ flags, terminal: unattended })),
    );
    return message;
  };
  expect(await refusalOf({ name: " " })).toContain("--name must be");
  expect(await refusalOf({ email: "ada" })).toContain("--email must be");
  expect(await refusalOf({ organization: "" })).toContain("--organization must be");
  expect(await refusalOf({ limit: "plenty" })).toContain("--limit must be");
  expect(await refusalOf({ "mail-account-default": "10XB" })).toContain(
    "--mail-account-default must be",
  );
  expect(await refusalOf({ domain: "" })).toContain("--domain must be");
  expect(await refusalOf({ limit: undefined, domain: undefined })).toContain(
    "give --limit, --domain",
  );

  await fail("--domain must be", { domain: "" });
  expect(await registeredUsers()).toEqual([]);
  await succeed();
});

test("a person is asked for what the options leave out, and again after a wrong answer", async () => {
  const replies = ["ada", "ada@example.test", "", "", "", "example.test"];
  const questions: string[] = [];
  const resolved = await Effect.runPromise(
    resolveSetupAnswers({
      flags: { name: "Ada Lovelace" },
      terminal: {
        interactive: true,
        ask: (question) =>
          Effect.sync(() => {
            questions.push(question);
            return replies.shift() ?? "";
          }),
      },
    }),
  );
  expect(questions[1]).toContain("Expected an email address");
  // Enter accepts the Administrator's name for the Organization, and the suggested limits.
  expect(resolved).toEqual({
    administrator: { name: "Ada Lovelace", email: "ada@example.test" },
    organizationName: "Ada Lovelace",
    instanceLimitBytes: null,
    mailAccountDefaultBytes: "10000000000",
    domain: "example.test",
  });
});
