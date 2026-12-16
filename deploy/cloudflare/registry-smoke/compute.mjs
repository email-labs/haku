import { signWakeRequest } from "./auth.mjs";

const PUBLISH_JOB_SQL = `
  INSERT INTO smoke_jobs (job_id, instance_id, due_at, claimed_by, claim_expires_at, claim_count, completed_at)
  VALUES ($1, $2, COALESCE($3::timestamptz, clock_timestamp()), NULL, NULL, 0, NULL)
  RETURNING job_id, instance_id, due_at
`;

/**
 * Inserts a Job into the PostgreSQL queue, standing in for Compute's Outbox publisher.
 */
export async function publishJob(client, { jobId, instanceId, dueAt = null }) {
  const start = performance.now();
  const result = await client.query(PUBLISH_JOB_SQL, [jobId, instanceId, dueAt]);
  return {
    row: result.rows[0],
    publishMs: performance.now() - start,
  };
}

/**
 * Sends an authenticated HTTP wake signal from Compute to the on-demand Worker.
 */
export async function sendWake({
  workerUrl,
  secret,
  payload = {},
  nowSeconds = Math.floor(Date.now() / 1000),
  fetchImpl = fetch,
}) {
  const url = new URL("/wake", workerUrl);
  const body = JSON.stringify(payload);
  const headers = {
    "content-type": "application/json",
    ...signWakeRequest({
      secret,
      method: "POST",
      pathname: url.pathname,
      body,
      timestampSeconds: nowSeconds,
    }),
  };

  const start = performance.now();
  const response = await fetchImpl(url, { method: "POST", headers, body });
  const wakeMs = performance.now() - start;
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return {
    ok: response.ok,
    status: response.status,
    json,
    text,
    wakeMs,
  };
}

/**
 * Publishes a due Job to PostgreSQL and optionally dispatches an immediate Worker wake.
 *
 * When the wake is dropped or fails, the Job remains durable in PostgreSQL for scheduled recovery.
 */
export async function publishAndWake(
  client,
  { workerUrl, secret, jobId, instanceId, dueAt = null, dropWake = false },
) {
  const totalStart = performance.now();
  const { row, publishMs } = await publishJob(client, { jobId, instanceId, dueAt });

  if (dropWake) {
    return {
      row,
      publishMs,
      wakeMs: null,
      endToEndMs: performance.now() - totalStart,
      wakeDropped: true,
      wakeResult: null,
      wakeError: null,
    };
  }

  try {
    const wakeResult = await sendWake({
      workerUrl,
      secret,
      payload: { instanceId, jobId },
    });
    return {
      row,
      publishMs,
      wakeMs: wakeResult.wakeMs,
      endToEndMs: performance.now() - totalStart,
      wakeDropped: false,
      wakeResult,
      wakeError: wakeResult.ok ? null : `http_${wakeResult.status}`,
    };
  } catch (error) {
    return {
      row,
      publishMs,
      wakeMs: null,
      endToEndMs: performance.now() - totalStart,
      wakeDropped: false,
      wakeResult: null,
      wakeError: error instanceof Error ? error.message : String(error),
    };
  }
}
