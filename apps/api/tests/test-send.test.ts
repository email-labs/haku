/** Runs the sending test command as an Administrator does, against the stand-in for Compute. */

import { InstanceId, OrganizationId, TestSendId, WorkerId } from "@haku/id";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Effect, ManagedRuntime, Schema } from "effect";

import { registryUrl } from "../src/config";
import { Registry, registryLayer } from "../src/database";
import { domains, instances, organizations, sendingCatalog, testSendResults } from "../src/schema";
import { answer, startCompute } from "./compute";
import { insertInstance } from "./fixtures";
import { expectFailure, runHaku } from "./haku";

const database = ManagedRuntime.make(registryLayer(await Effect.runPromise(registryUrl)));
const organization = OrganizationId.make();
const instance = InstanceId.make();
const domain = `${crypto.randomUUID()}.example.test`;
const connection = "provider";
const username = "provider-username";
const settings = {
  kind: "external_smtp",
  host: "smtp.example.test",
  port: 465,
  tls: "implicit_tls",
  username,
};
const runningTest = TestSendId.make();
const worker = WorkerId.make();

beforeAll(() =>
  database.runPromise(
    Effect.gen(function* () {
      const registry = yield* Registry;
      yield* registry
        .insert(organizations)
        .values({ id: organization, name: "Test Sends", slug: organization });
      yield* insertInstance({ id: instance, organizationId: organization });
      yield* registry.insert(domains).values({ name: domain, instanceId: instance });
      yield* registry.insert(sendingCatalog).values({
        connections: { [connection]: settings },
        assignments: { [instance]: { default: connection } },
        refreshedAt: new Date(),
        workerId: worker,
      });
    }),
  ),
);

const decodeRequest = Schema.decodeUnknownSync(
  Schema.Struct({
    test_id: TestSendId.schema,
    expected_instance_id: InstanceId.schema,
    domain: Schema.String,
    from: Schema.String,
    connection: Schema.String,
  }),
);
type TestSendRequest = ReturnType<typeof decodeRequest>;

/** Queues a Test Send whose stored result has already passed. */
async function queuePassing(request: TestSendRequest) {
  await database.runPromise(
    Registry.use((registry) =>
      registry.insert(testSendResults).values({
        testId: request.test_id,
        domain: request.domain,
        instanceId: request.expected_instance_id,
        connectionName: request.connection,
        connectionKind: "external_smtp",
        connectionSettings: settings,
        state: "passed",
        activated: true,
      }),
    ),
  );
  return Response.json({ test_id: request.test_id }, { status: 202 });
}

/** An answer whose connection breaks after its first half. */
const dropped = (status: number) => {
  const halves = [new TextEncoder().encode('{"test_id":"test_')];
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        const half = halves.pop();
        if (half !== undefined) {
          controller.enqueue(half);
          return;
        }
        // The first half has to leave before the connection breaks.
        await Bun.sleep(100);
        controller.error(new Error("The stand-in dropped the connection"));
      },
    }),
    { status },
  );
};

/** What Compute answers to a Test Send from each Mail Account of the Domain. */
const answers: Readonly<
  Record<string, (request: TestSendRequest) => Response | Promise<Response>>
> = {
  ready: queuePassing,
  unsigned: () => Response.json({ error: "dkim_kek_missing" }, { status: 503 }),
  "unsigned-absent": () => Response.json({ error: "dkim_no_active_selector" }, { status: 404 }),
  "unsigned-moved": () => Response.json({ error: "dkim_kek_mismatch" }, { status: 412 }),
  absent: () => answer(404),
  moved: () => answer(412),
  busy: () => Response.json({ test_id: runningTest }, { status: 409 }),
  "busy-unnamed": () => answer(409),
  rejected: () => answer(422),
  dropped: () => dropped(202),
  unexpected: () => Response.json({ queued: true }, { status: 202 }),
};

/** The Test Send each Mail Account asked for, which the command's messages name. */
const testIds = new Map<string, TestSendId>();
const compute = startCompute({
  "/internal/sending/test": (body) => {
    const request = decodeRequest(body);
    const [mailAccount = ""] = request.from.split("@");
    testIds.set(mailAccount, request.test_id);
    return answers[mailAccount]?.(request) ?? answer(500);
  },
});

afterAll(async () => {
  await compute.stop(true);
  try {
    await database.runPromise(
      Effect.gen(function* () {
        const registry = yield* Registry;
        yield* registry.delete(testSendResults).where(eq(testSendResults.instanceId, instance));
        yield* registry.delete(sendingCatalog).where(eq(sendingCatalog.workerId, worker));
        yield* registry.delete(domains).where(eq(domains.instanceId, instance));
        yield* registry.delete(instances).where(eq(instances.id, instance));
        yield* registry.delete(organizations).where(eq(organizations.id, organization));
      }),
    );
  } finally {
    await database.dispose();
  }
});

/** Runs a Test Send from one of the Domain's Mail Accounts, which picks what Compute answers. */
const run = (mailAccount: string, computeUrl = compute.url.href) =>
  runHaku(
    [
      "sending",
      "test",
      "--domain",
      domain,
      "--from",
      `${mailAccount}@${domain}`,
      "--to",
      "recipient@receiver.example.test",
    ],
    computeUrl,
  );

// The commands start together, so each shares the machine with the others.
const testLimit = 45_000;

test.concurrent(
  "queues a Test Send and prints its stored result",
  async () => {
    const { code, stdout, stderr } = await run("ready");
    expect(stderr).toBe("");
    expect(code).toBe(0);
    const testId = testIds.get("ready");
    const [queued, result = ""] = stdout.split("\n");
    expect(queued).toBe(`Queued Test Send ${testId}`);
    expect(JSON.parse(result)).toMatchObject({
      testId,
      state: "passed",
      connection,
      activated: true,
    });
    expect(stdout).not.toContain(username);
  },
  testLimit,
);

test.concurrent.each([
  ["a DKIM problem", "unsigned", "Domain DKIM signing unavailable (dkim_kek_missing)"],
  [
    "a DKIM problem before an absent Domain",
    "unsigned-absent",
    "Domain DKIM signing unavailable (dkim_no_active_selector)",
  ],
  [
    "a DKIM problem before a change",
    "unsigned-moved",
    "Domain DKIM signing unavailable (dkim_kek_mismatch)",
  ],
  ["an absent Domain or Mail Account", "absent", "Domain or sending Mail Account was not found"],
  [
    "a change before queueing",
    "moved",
    "The Domain owner or Sending Connection changed before queueing",
  ],
  [
    "the Test Send already running",
    "busy",
    `Test Send ${runningTest} is already running for this Domain`,
  ],
])(
  "names %s",
  async (_, mailAccount, message) => {
    expectFailure(await run(mailAccount), message);
  },
  testLimit,
);

test.concurrent(
  "shows the status of a refusal without a reason",
  async () => {
    const result = await run("rejected");
    const testId = testIds.get("rejected");
    expectFailure(result, `Compute could not queue Test Send ${testId} (HTTP 422)`);
  },
  testLimit,
);

test.concurrent(
  "rejects a conflict that does not name the running Test Send",
  async () => {
    const result = await run("busy-unnamed");
    const testId = testIds.get("busy-unnamed");
    expectFailure(result, `Invalid response for Test Send ${testId}`);
  },
  testLimit,
);

test.concurrent(
  "names the Test Send whose queueing it could not confirm",
  async () => {
    const result = await run("ready", "http://127.0.0.1:1");
    expectFailure(result, "Could not confirm queueing Test Send test_");
  },
  testLimit,
);

test.concurrent(
  "names the Test Send whose answer was lost halfway",
  async () => {
    const result = await run("dropped");
    const testId = testIds.get("dropped");
    expect(testId).toBeDefined();
    expectFailure(result, `Could not confirm queueing Test Send ${testId}`);
  },
  testLimit,
);

test.concurrent(
  "rejects a success that does not name the Test Send",
  async () => {
    const result = await run("unexpected");
    expectFailure(result, `Invalid response for Test Send ${testIds.get("unexpected")}`);
  },
  testLimit,
);
