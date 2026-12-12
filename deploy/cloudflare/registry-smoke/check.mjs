import assert from "node:assert/strict";
import pg from "pg";
import {
  WAKE_SIGNATURE_HEADER,
  WAKE_TIMESTAMP_HEADER,
  signWakeRequest,
} from "./auth.mjs";
import { publishAndWake, publishJob, sendWake } from "./compute.mjs";

const workerUrl = process.argv[2] ?? "http://127.0.0.1:8787";
const connectionString = process.env.HAKU_SMOKE_PG_URL;
const wakeSecret = process.env.HAKU_SMOKE_WAKE_SECRET;

assert.ok(connectionString, "Set HAKU_SMOKE_PG_URL to a disposable PostgreSQL database");
assert.ok(wakeSecret, "Set HAKU_SMOKE_WAKE_SECRET to the Worker WAKE_SECRET value");

const INSTANCE_ID = "00000000-0000-4000-8000-000000000105";
const HAPPY_PATH_RUNS = 10;

function roundMs(value) {
  return Number(value.toFixed(2));
}

function summarizeMs(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const percentile = (p) => {
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[index];
  };
  return {
    count: sorted.length,
    minMs: roundMs(sorted[0]),
    p50Ms: roundMs(percentile(50)),
    p95Ms: roundMs(percentile(95)),
    maxMs: roundMs(sorted[sorted.length - 1]),
    meanMs: roundMs(sum / sorted.length),
  };
}

async function runAuthRejectionChecks() {
  const wakeEndpoint = new URL("/wake", workerUrl);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ instanceId: INSTANCE_ID, jobId: 0 });
  const validHeaders = signWakeRequest({
    secret: wakeSecret,
    method: "POST",
    pathname: "/wake",
    body,
    timestampSeconds: nowSeconds,
  });

  const cases = [
    {
      name: "missing_headers",
      url: wakeEndpoint,
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      expectedStatus: 401,
    },
    {
      name: "missing_signature",
      url: wakeEndpoint,
      method: "POST",
      headers: {
        "content-type": "application/json",
        [WAKE_TIMESTAMP_HEADER]: validHeaders[WAKE_TIMESTAMP_HEADER],
      },
      body,
      expectedStatus: 401,
    },
    {
      name: "malformed_signature",
      url: wakeEndpoint,
      method: "POST",
      headers: {
        "content-type": "application/json",
        [WAKE_TIMESTAMP_HEADER]: validHeaders[WAKE_TIMESTAMP_HEADER],
        [WAKE_SIGNATURE_HEADER]: "v1=not-a-valid-hex-digest",
      },
      body,
      expectedStatus: 401,
    },
    {
      name: "wrong_secret",
      url: wakeEndpoint,
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...signWakeRequest({
          secret: `${wakeSecret}-wrong`,
          method: "POST",
          pathname: "/wake",
          body,
          timestampSeconds: nowSeconds,
        }),
      },
      body,
      expectedStatus: 401,
    },
    {
      name: "expired_timestamp",
      url: wakeEndpoint,
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...signWakeRequest({
          secret: wakeSecret,
          method: "POST",
          pathname: "/wake",
          body,
          timestampSeconds: nowSeconds - 600,
        }),
      },
      body,
      expectedStatus: 401,
    },
    {
      name: "future_timestamp",
      url: wakeEndpoint,
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...signWakeRequest({
          secret: wakeSecret,
          method: "POST",
          pathname: "/wake",
          body,
          timestampSeconds: nowSeconds + 600,
        }),
      },
      body,
      expectedStatus: 401,
    },
    {
      name: "tampered_body",
      url: wakeEndpoint,
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...validHeaders,
      },
      body: JSON.stringify({ instanceId: INSTANCE_ID, jobId: 99999 }),
      expectedStatus: 401,
    },
    {
      name: "wrong_method_get",
      url: wakeEndpoint,
      method: "GET",
      headers: {},
      body: undefined,
      expectedStatus: 404,
    },
  ];

  const results = [];
  for (const testCase of cases) {
    const response = await fetch(testCase.url, {
      method: testCase.method,
      headers: testCase.headers,
      body: testCase.body,
    });
    const text = await response.text();
    let error = null;
    try {
      error = text ? JSON.parse(text).error ?? null : null;
    } catch {
      error = null;
    }
    assert.equal(
      response.status,
      testCase.expectedStatus,
      `Auth case ${testCase.name}: expected ${testCase.expectedStatus}, got ${response.status} (${text})`,
    );
    results.push({ name: testCase.name, status: response.status, error });
  }
  return results;
}

async function runHappyPathLatency(client) {
  // Warm up one cycle so cold-start / first-TCP-handshake cost is reported separately.
  const warmup = await publishAndWake(client, {
    workerUrl,
    secret: wakeSecret,
    jobId: 100,
    instanceId: INSTANCE_ID,
  });
  assert.equal(warmup.wakeResult?.status, 200);
  assert.equal(warmup.wakeResult?.json?.jobId, 100);
  assert.equal(warmup.wakeResult?.json?.status, "completed");

  const publishSamples = [];
  const wakeSamples = [];
  const endToEndSamples = [];
  const workerClaimSamples = [];

  for (let i = 1; i <= HAPPY_PATH_RUNS; i += 1) {
    const jobId = 100 + i;
    const run = await publishAndWake(client, {
      workerUrl,
      secret: wakeSecret,
      jobId,
      instanceId: INSTANCE_ID,
    });
    assert.equal(run.wakeResult?.status, 200, `Happy path job ${jobId} wake failed`);
    assert.equal(run.wakeResult?.json?.jobId, jobId);
    assert.equal(run.wakeResult?.json?.status, "completed");

    publishSamples.push(run.publishMs);
    wakeSamples.push(run.wakeMs);
    endToEndSamples.push(run.endToEndMs);
    workerClaimSamples.push(run.wakeResult.json.claimMs);
  }

  const { rows } = await client.query(
    `SELECT count(*)::int AS completed_count
     FROM smoke_jobs
     WHERE job_id BETWEEN 100 AND $1
       AND claimed_by = 'wake'
       AND claim_count = 1
       AND completed_at IS NOT NULL`,
    [100 + HAPPY_PATH_RUNS],
  );
  assert.equal(rows[0].completed_count, HAPPY_PATH_RUNS + 1);

  return {
    warmupEndToEndMs: roundMs(warmup.endToEndMs),
    warmupWakeMs: roundMs(warmup.wakeMs),
    publish: summarizeMs(publishSamples),
    wakeHttp: summarizeMs(wakeSamples),
    workerClaimSql: summarizeMs(workerClaimSamples),
    endToEnd: summarizeMs(endToEndSamples),
  };
}

async function runConcurrentWakeDeduplication(client) {
  const jobId = 200;
  await publishJob(client, { jobId, instanceId: INSTANCE_ID });

  const responses = await Promise.all(
    Array.from({ length: 4 }, (_, index) =>
      sendWake({
        workerUrl,
        secret: wakeSecret,
        payload: { instanceId: INSTANCE_ID, jobId, contender: index + 1 },
      }),
    ),
  );

  for (const response of responses) {
    assert.equal(response.status, 200, `Concurrent wake failed: ${response.text}`);
  }

  const claimed = responses.filter((r) => r.json?.jobId !== null);
  const idle = responses.filter((r) => r.json?.jobId === null);

  assert.equal(claimed.length, 1, `Expected 1 claim, got ${claimed.length}`);
  assert.equal(idle.length, 3, `Expected 3 idle wakes, got ${idle.length}`);
  assert.equal(claimed[0].json.jobId, jobId);
  assert.equal(claimed[0].json.status, "completed");

  const { rows } = await client.query(
    "SELECT job_id, claimed_by, claim_count, completed_at IS NOT NULL AS completed FROM smoke_jobs WHERE job_id = $1",
    [jobId],
  );
  assert.deepEqual(rows, [{ job_id: jobId, claimed_by: "wake", claim_count: 1, completed: true }]);

  return {
    totalRequests: responses.length,
    claimedCount: claimed.length,
    idleCount: idle.length,
    claimedJobId: claimed[0].json.jobId,
    dbClaimCount: rows[0].claim_count,
  };
}

async function runDroppedWakeRecovery(client) {
  const droppedJobId = 301;
  const unreachableJobId = 302;

  const dropped = await publishAndWake(client, {
    workerUrl,
    secret: wakeSecret,
    jobId: droppedJobId,
    instanceId: INSTANCE_ID,
    dropWake: true,
  });
  assert.equal(dropped.wakeDropped, true);

  const unreachable = await publishAndWake(client, {
    workerUrl: "http://127.0.0.1:1",
    secret: wakeSecret,
    jobId: unreachableJobId,
    instanceId: INSTANCE_ID,
  });
  assert.equal(unreachable.wakeResult, null);
  assert.ok(unreachable.wakeError, "Expected network error against unreachable wake target");

  const beforeScheduled = await client.query(
    `SELECT job_id, claimed_by, claim_count, completed_at IS NOT NULL AS completed
     FROM smoke_jobs
     WHERE job_id IN ($1, $2)
     ORDER BY job_id`,
    [droppedJobId, unreachableJobId],
  );
  assert.deepEqual(beforeScheduled.rows, [
    { job_id: droppedJobId, claimed_by: null, claim_count: 0, completed: false },
    { job_id: unreachableJobId, claimed_by: null, claim_count: 0, completed: false },
  ]);

  const scheduledStart = performance.now();
  const scheduledResponse = await fetch(new URL("/cdn-cgi/local/scheduled", workerUrl));
  const scheduledMs = performance.now() - scheduledStart;
  assert.ok(scheduledResponse.ok, await scheduledResponse.text());

  const afterScheduled = await client.query(
    `SELECT job_id, claimed_by, claim_count, completed_at IS NOT NULL AS completed
     FROM smoke_jobs
     WHERE job_id IN ($1, $2)
     ORDER BY job_id`,
    [droppedJobId, unreachableJobId],
  );
  assert.deepEqual(afterScheduled.rows, [
    { job_id: droppedJobId, claimed_by: "scheduled", claim_count: 1, completed: true },
    { job_id: unreachableJobId, claimed_by: "scheduled", claim_count: 1, completed: true },
  ]);

  return {
    recoveredJobIds: [droppedJobId, unreachableJobId],
    unreachableWakeError: unreachable.wakeError,
    scheduledDrainMs: roundMs(scheduledMs),
  };
}

async function runExpiredLeaseAndFutureJobChecks(client) {
  const leasedJobId = 401;
  const futureJobId = 402;

  await client.query(
    `INSERT INTO smoke_jobs (job_id, instance_id, due_at, claimed_by, claim_expires_at, claim_count, completed_at)
     VALUES
       ($1, $3, clock_timestamp() - INTERVAL '1 minute', 'prior-worker', clock_timestamp() + INTERVAL '1 hour', 1, NULL),
       ($2, $3, clock_timestamp() + INTERVAL '1 hour', NULL, NULL, 0, NULL)`,
    [leasedJobId, futureJobId, INSTANCE_ID],
  );

  // Active lease and future Job must both be skipped by wake.
  const wakeBeforeExpiry = await sendWake({
    workerUrl,
    secret: wakeSecret,
    payload: { instanceId: INSTANCE_ID },
  });
  assert.equal(wakeBeforeExpiry.status, 200);
  assert.equal(wakeBeforeExpiry.json?.jobId, null);
  assert.equal(wakeBeforeExpiry.json?.status, "idle");

  // Expire the active lease and trigger scheduled recovery.
  await client.query(
    "UPDATE smoke_jobs SET claim_expires_at = clock_timestamp() - INTERVAL '1 second' WHERE job_id = $1",
    [leasedJobId],
  );

  const scheduledStart = performance.now();
  const scheduledResponse = await fetch(new URL("/cdn-cgi/local/scheduled", workerUrl));
  const scheduledMs = performance.now() - scheduledStart;
  assert.ok(scheduledResponse.ok, await scheduledResponse.text());

  const { rows } = await client.query(
    `SELECT job_id, claimed_by, claim_count, completed_at IS NOT NULL AS completed
     FROM smoke_jobs
     WHERE job_id IN ($1, $2)
     ORDER BY job_id`,
    [leasedJobId, futureJobId],
  );
  assert.deepEqual(rows, [
    { job_id: leasedJobId, claimed_by: "scheduled", claim_count: 2, completed: true },
    { job_id: futureJobId, claimed_by: null, claim_count: 0, completed: false },
  ]);

  return {
    leasedJobId,
    takenOverBy: rows[0].claimed_by,
    finalClaimCount: rows[0].claim_count,
    completed: rows[0].completed,
    scheduledTakeoverMs: roundMs(scheduledMs),
    futureJobId,
    futureJobClaimedBy: rows[1].claimed_by,
    futureJobClaimCount: rows[1].claim_count,
    futureJobCompleted: rows[1].completed,
  };
}

const client = new pg.Client({ connectionString });
try {
  await client.connect();
  await client.query(`
    CREATE TABLE smoke_jobs (
      job_id INTEGER PRIMARY KEY,
      instance_id UUID NOT NULL,
      due_at TIMESTAMPTZ NOT NULL,
      claimed_by TEXT,
      claim_expires_at TIMESTAMPTZ,
      claim_count INTEGER NOT NULL DEFAULT 0,
      completed_at TIMESTAMPTZ
    );
  `);

  const summary = {
    authRejections: await runAuthRejectionChecks(),
    happyPathLatency: await runHappyPathLatency(client),
    concurrentDeduplication: await runConcurrentWakeDeduplication(client),
    droppedWakeRecovery: await runDroppedWakeRecovery(client),
    expiredLeaseAndFutureJob: await runExpiredLeaseAndFutureJobChecks(client),
  };

  console.log(JSON.stringify(summary, null, 2));
} finally {
  await client.end();
}
