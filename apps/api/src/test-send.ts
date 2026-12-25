/** Queues a Test Send through Compute and waits for its durable registry result. */

import { mailAccountAddress } from "@haku/contract/mail-accounts";
import { InstanceId, TestSendId } from "@haku/id";
import { and, eq, sql } from "drizzle-orm";
import { Console, Data, Effect, Schema } from "effect";

import { askCompute, type ComputeConfig, type ComputeRefused } from "./compute";
import { domainName, type testSendConfig } from "./config";
import { Registry } from "./database";
import { domains, sendingCatalog, testSendResults } from "./schema";

class TestSendFailed extends Data.TaggedError("TestSendFailed")<{
  message: string;
  cause?: unknown;
}> {}

const usage = "Usage: sending test --domain DOMAIN --from ADDRESS --to ADDRESS [--connection NAME]";
const connectionName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+(?![\s\S])/));
const testArguments = Schema.Struct({
  "--domain": domainName,
  "--from": mailAccountAddress,
  "--to": mailAccountAddress,
  "--connection": Schema.optionalKey(connectionName),
});

const ticket = Schema.Struct({ test_id: TestSendId.schema });
const isDkimReason = Schema.is(
  Schema.Literals([
    "dkim_no_active_selector",
    "dkim_kek_missing",
    "dkim_kek_mismatch",
    "dkim_unavailable",
  ]),
);
const externalSettings = Schema.Struct({
  kind: Schema.Literal("external_smtp"),
  host: Schema.String,
  port: Schema.Number,
  tls: Schema.Literals(["implicit_tls", "starttls"]),
  username: Schema.String,
});
const settings = Schema.Union([
  externalSettings,
  Schema.Struct({ kind: Schema.Literal("haku_relay") }),
]);
const catalogRows = Schema.Array(
  Schema.Struct({
    instanceId: InstanceId.schema,
    workerReporting: Schema.Boolean,
    stale: Schema.Boolean,
    candidate: Schema.NullOr(connectionName),
    settings: Schema.NullOr(settings),
  }),
);

/** All Test Send states shown to the Administrator. */
export const testSendState = Schema.Literals([
  "queued",
  "running",
  "passed",
  "failed",
  "interrupted",
]);

const resultSelection = {
  state: testSendResults.state,
  connection: testSendResults.connectionName,
  settings: testSendResults.connectionSettings,
  stage: testSendResults.failedStage,
  reason: testSendResults.failureReason,
  code: testSendResults.smtpCode,
  enhancedStatus: testSendResults.enhancedStatus,
  summary: testSendResults.smtpReplySummary,
  deliveryUncertain: testSendResults.deliveryUncertain,
  activated: testSendResults.activated,
  activationFailureReason: testSendResults.activationFailureReason,
};

const resultRows = Schema.Array(
  Schema.Struct({
    state: testSendState,
    connection: connectionName,
    settings,
    stage: Schema.NullOr(Schema.String),
    reason: Schema.NullOr(Schema.String),
    code: Schema.NullOr(Schema.Number),
    enhancedStatus: Schema.NullOr(Schema.String),
    summary: Schema.NullOr(Schema.String),
    deliveryUncertain: Schema.Boolean,
    activated: Schema.Boolean,
    activationFailureReason: Schema.NullOr(Schema.String),
  }),
);

const parseTestArgs = Effect.fn("parseTestArgs")(function* (args: readonly string[]) {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key || !Object.hasOwn(testArguments.fields, key) || !value || values.has(key)) {
      return yield* new TestSendFailed({ message: usage });
    }
    values.set(key, value);
  }
  return yield* Schema.decodeUnknownEffect(testArguments)(Object.fromEntries(values)).pipe(
    Effect.mapError((cause) => new TestSendFailed({ message: usage, cause })),
  );
});

const selectCandidate = Effect.fn("selectCandidate")(function* (
  domain: string,
  requested: string | undefined,
  staleSeconds: number,
) {
  const registry = yield* Registry;
  const candidate = sql<string | null>`coalesce(
    ${requested ?? null}::text,
    ${sendingCatalog.assignments} -> ${domains.instanceId} -> 'domains' ->> ${domains.name},
    ${sendingCatalog.assignments} -> ${domains.instanceId} ->> 'default'
  )`;
  const [row] = yield* registry
    .select({
      instanceId: domains.instanceId,
      workerReporting: sql<boolean>`${sendingCatalog.singleton} IS NOT NULL`,
      stale: sql<boolean>`coalesce(
        ${sendingCatalog.refreshedAt} < clock_timestamp() - make_interval(secs => ${staleSeconds}),
        false
      )`,
      candidate,
      settings: sql<unknown>`${sendingCatalog.connections} -> (${candidate})`,
    })
    .from(domains)
    .leftJoin(sendingCatalog, eq(sendingCatalog.singleton, true))
    .where(eq(domains.name, domain))
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(catalogRows)),
      Effect.mapError(
        (cause) => new TestSendFailed({ message: "Could not read the sending catalog", cause }),
      ),
    );
  if (!row) {
    return yield* new TestSendFailed({ message: "Domain is absent from the Platform Registry" });
  }
  if (!row.workerReporting) {
    return yield* new TestSendFailed({
      message: "Worker has not published a Sending Connection catalog",
    });
  }
  if (!row.candidate) {
    return yield* new TestSendFailed({
      message: "No desired Sending Connection. Specify --connection.",
    });
  }
  if (!row.settings) {
    return yield* new TestSendFailed({ message: `Unknown Sending Connection ${row.candidate}` });
  }
  if (row.stale) {
    yield* Effect.logWarning("Sending Connection catalog is stale");
  }
  return { instanceId: row.instanceId, connection: row.candidate };
});

const invalidResponse = (testId: TestSendId, cause: unknown) =>
  new TestSendFailed({ message: `Invalid response for Test Send ${testId}`, cause });

/** Compute may have queued the test, because its answer was lost or late. */
const unconfirmed = (testId: TestSendId, cause: unknown) =>
  new TestSendFailed({ message: `Could not confirm queueing Test Send ${testId}`, cause });

/**
 * Explains why Compute queued nothing. Compute names a refusal that its status does not, so a
 * status shared with a rejected request body is never read as that refusal.
 */
const refused = Effect.fn("refused")(function* (testId: TestSendId, refusal: ComputeRefused) {
  const { status, reason, answer } = refusal;
  if (status === 409) {
    const running = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ticket))(answer).pipe(
      Effect.mapError((cause) => invalidResponse(testId, cause)),
    );
    return yield* new TestSendFailed({
      message: `Test Send ${running.test_id} is already running for this Domain`,
    });
  }
  if (isDkimReason(reason)) {
    return yield* new TestSendFailed({
      message: `Domain DKIM signing unavailable (${reason})`,
    });
  }
  if (status === 404) {
    return yield* new TestSendFailed({ message: "Domain or sending Mail Account was not found" });
  }
  if (status === 412) {
    return yield* new TestSendFailed({
      message: "The Domain owner or Sending Connection changed before queueing",
    });
  }
  return yield* new TestSendFailed({
    message: `Compute could not queue Test Send ${testId} (HTTP ${status})`,
    cause: refusal,
  });
});

const queueTest = (
  config: ComputeConfig,
  body: {
    readonly test_id: TestSendId;
    readonly expected_instance_id: InstanceId;
    readonly domain: string;
    readonly from: string;
    readonly to: string;
    readonly connection: string;
  },
) =>
  askCompute(config, { path: "/internal/sending/test", body }, ticket).pipe(
    Effect.map(({ test_id }) => test_id),
    Effect.catchTags({
      ComputeUnavailable: (cause) => Effect.fail(unconfirmed(body.test_id, cause)),
      ComputeRefused: (refusal) => refused(body.test_id, refusal),
      InvalidComputeResponse: (cause) =>
        Effect.fail((cause.lost ? unconfirmed : invalidResponse)(body.test_id, cause)),
    }),
  );

const readResult = Effect.fn("readTestResult")(function* (id: TestSendId, instanceId: InstanceId) {
  const registry = yield* Registry;
  const [result] = yield* registry
    .select(resultSelection)
    .from(testSendResults)
    .where(and(eq(testSendResults.testId, id), eq(testSendResults.instanceId, instanceId)))
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(resultRows)),
      Effect.mapError(
        (cause) => new TestSendFailed({ message: `Could not read Test Send ${id}`, cause }),
      ),
    );
  return result;
});

const waitForTest = Effect.fn("waitForTest")(function* (id: TestSendId, instanceId: InstanceId) {
  for (let polls = 0; ; polls += 1) {
    const result = yield* readResult(id, instanceId);
    if (result && result.state !== "queued" && result.state !== "running") {
      return result;
    }
    yield* Effect.sleep(polls < 10 ? "100 millis" : "500 millis");
  }
});

/** Resolves a candidate, queues it as the Administrator, and prints its terminal result. */
export const sendingTest = Effect.fn("sendingTest")(function* (
  args: readonly string[],
  configuration: Effect.Success<typeof testSendConfig>,
) {
  const input = yield* parseTestArgs(args);
  const domain = input["--domain"].toLowerCase();
  const from = input["--from"];
  if (from.slice(from.lastIndexOf("@") + 1).toLowerCase() !== domain) {
    return yield* new TestSendFailed({
      message: "The sending Mail Account must belong to the Domain",
    });
  }
  const { instanceId, connection } = yield* selectCandidate(
    domain,
    input["--connection"],
    configuration.staleSeconds,
  );
  const testId = yield* Effect.sync(TestSendId.make);
  const id = yield* queueTest(configuration.compute, {
    test_id: testId,
    expected_instance_id: instanceId,
    domain,
    from,
    to: input["--to"],
    connection,
  });
  yield* Console.log(`Queued Test Send ${id}`);
  const result = yield* waitForTest(id, instanceId).pipe(
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () =>
        Effect.fail(new TestSendFailed({ message: `Stopped waiting for Test Send ${id}` })),
    }),
  );
  const { settings: connectionSettings } = result;
  // Output never repeats a configured credential. Worker has already removed both from the summary.
  const diagnosticSettings =
    connectionSettings.kind === "external_smtp"
      ? { ...connectionSettings, username: "[redacted]" }
      : connectionSettings;
  yield* Console.log(JSON.stringify({ testId: id, ...result, settings: diagnosticSettings }));
  if (result.state !== "passed" || !result.activated) {
    return yield* new TestSendFailed({
      message: `Test Send ${id} finished without activating the connection`,
    });
  }
});
