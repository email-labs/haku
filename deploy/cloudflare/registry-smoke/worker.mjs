import pg from "pg";
import {
  WAKE_SIGNATURE_HEADER,
  WAKE_TIMESTAMP_HEADER,
  verifyWakeRequest,
} from "./auth.mjs";

// Matches RECOVERY_BATCH in crates/jobs/src/submission/takeover.rs so a single cron tick cannot monopolize the Worker.
const MAX_SCHEDULED_BATCH = 32;

const CLAIM_SQL = `
  WITH candidate AS (
    SELECT job_id FROM smoke_jobs
    WHERE completed_at IS NULL
      AND due_at <= clock_timestamp()
      AND (claim_expires_at IS NULL OR claim_expires_at <= clock_timestamp())
    ORDER BY due_at, job_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE smoke_jobs AS job
  SET claimed_by = $1,
      claim_expires_at = clock_timestamp() + INTERVAL '30 seconds',
      claim_count = job.claim_count + 1
  FROM candidate
  WHERE job.job_id = candidate.job_id
  RETURNING job.job_id, job.instance_id, job.claim_count
`;

const COMPLETE_SQL = `
  UPDATE smoke_jobs
  SET completed_at = clock_timestamp(),
      claim_expires_at = NULL
  WHERE job_id = $1
    AND claimed_by = $2
    AND claim_count = $3
    AND completed_at IS NULL
    AND claim_expires_at > clock_timestamp()
  RETURNING job_id, instance_id, claim_count
`;

async function claimAndComplete(client, trigger) {
  const claimStart = performance.now();
  const claimed = await client.query(CLAIM_SQL, [trigger]);
  const claimMs = performance.now() - claimStart;
  const row = claimed.rows[0];
  if (!row) {
    return { jobId: null, instanceId: null, claimCount: 0, status: "idle", claimMs };
  }

  const completed = await client.query(COMPLETE_SQL, [row.job_id, trigger, row.claim_count]);
  if (completed.rows.length === 0) {
    return {
      jobId: row.job_id,
      instanceId: row.instance_id,
      claimCount: row.claim_count,
      status: "lease_lost",
      claimMs,
    };
  }

  return {
    jobId: row.job_id,
    instanceId: row.instance_id,
    claimCount: row.claim_count,
    status: "completed",
    claimMs,
  };
}

async function withRegistryClient(registry, fn) {
  const client = new pg.Client({ connectionString: registry.connectionString });
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.end();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/wake") {
      return new Response(null, { status: 404 });
    }

    const totalStart = performance.now();
    const body = await request.text();
    const auth = verifyWakeRequest({
      secret: env.WAKE_SECRET,
      method: request.method,
      pathname: url.pathname,
      body,
      timestampHeader: request.headers.get(WAKE_TIMESTAMP_HEADER),
      signatureHeader: request.headers.get(WAKE_SIGNATURE_HEADER),
      nowSeconds: Math.floor(Date.now() / 1000),
    });

    if (!auth.ok) {
      return Response.json({ error: auth.reason }, { status: auth.status });
    }

    const outcome = await withRegistryClient(env.REGISTRY, (client) =>
      claimAndComplete(client, "wake"),
    );

    return Response.json({
      ...outcome,
      totalMs: performance.now() - totalStart,
    });
  },

  async scheduled(_controller, env) {
    await withRegistryClient(env.REGISTRY, async (client) => {
      for (let i = 0; i < MAX_SCHEDULED_BATCH; i += 1) {
        const outcome = await claimAndComplete(client, "scheduled");
        if (outcome.jobId === null) {
          break;
        }
      }
    });
  },
};
