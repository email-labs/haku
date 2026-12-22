import {
  DomainId,
  InstanceId,
  JobId,
  MailAccountId,
  OrganizationId,
  SubmissionId,
  WorkerId,
} from "@haku/id";
import { afterAll, beforeAll, expect, test } from "bun:test";

// Run against a migrated, disposable Platform Registry using HAKU_REGISTRY_URL.
const url = process.env.HAKU_REGISTRY_URL;
if (!url) throw new Error("HAKU_REGISTRY_URL is required");
const organization = OrganizationId.make();
const instance = InstanceId.make();
const domain = DomainId.make();
const stalled = JobId.make();
const failed = JobId.make();
const deferred = JobId.make();
const succeeded = JobId.make();
const account = MailAccountId.make();
const submission = SubmissionId.make();
const address = "private-recipient@example.test";
const progress = {
  outcome: "confirmed_failed",
  delivery_uncertain: false,
  smtp_reply_summary: `550 <${address}> rejected`,
};
const recipients = JSON.stringify({
  addresses: [address, `other@example.test`],
  progress: [progress, { ...progress, smtp_reply_summary: "550 <other@example.test> rejected" }],
});
const sql = (query: string) => {
  const result = Bun.spawnSync(["psql", url, "-v", "ON_ERROR_STOP=1", "-c", query]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
};
// Each run is a process of its own, so a test that needs several starts them together.
const run = async (...args: string[]) => {
  const command = Bun.spawn(
    [process.execPath, `${import.meta.dir}/../src/haku.ts`, "sending", ...args],
    {
      env: process.env,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
    command.exited,
  ]);
  return { output: stdout + stderr, code };
};
const records = (output: string) =>
  output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
beforeAll(() => {
  sql(`INSERT INTO organizations(id, name, slug) VALUES ('${organization}', 'Sending Diagnostics', '${organization}');
    WITH claim AS (INSERT INTO domain_claims(id, domain, instance_id, token) VALUES ('${domain}', 'diagnostics.example.test', '${instance}', '${domain}'))
    INSERT INTO instances(id, organization_id, primary_domain_id) VALUES ('${instance}', '${organization}', '${domain}');
    INSERT INTO instance_outbox_flags(instance_id, flagged_at) VALUES ('${instance}', now() - interval '1 minute');
    INSERT INTO jobs(job_id, instance_id, domain, mail_account_id, submission_id, message_object, message_size, envelope_sender, recipients, expires_at, created_at, due_at, claimed_by, claim_expires_at, claim_generation, pending_compute_updates)
    VALUES ('${stalled}', '${instance}', 'sender.test', '${account}', '${submission}', 'object', 1, 'sender@sender.test', '${recipients}', now() + interval '1 day', now() - interval '1 hour', now() - interval '1 minute', '${WorkerId.make()}', now() - interval '1 second', 3, '[{"retry_at":1}]');
    INSERT INTO jobs(job_id, instance_id, domain, mail_account_id, submission_id, message_object, message_size, envelope_sender, recipients, expires_at, due_at) VALUES ('${deferred}', '${instance}', 'sender.test', '${account}', '${SubmissionId.make()}', 'object', 1, 'sender@sender.test', '${recipients}', now() + interval '1 day', now() + interval '1 hour');
    INSERT INTO jobs(job_id, instance_id, domain, mail_account_id, submission_id, recipients, expires_at, completed_at)
    VALUES ('${failed}', '${instance}', 'sender.test', '${account}', '${SubmissionId.make()}', '${JSON.stringify({ destination_domains: ["example.test"], progress: [progress] })}', now(), now()),
      ('${succeeded}', '${instance}', 'sender.test', '${account}', '${SubmissionId.make()}', '{"progress":[{"outcome":"accepted_by_remote"}]}', now(), now());`);
});
afterAll(() =>
  sql(
    `DELETE FROM jobs WHERE instance_id = '${instance}'; DELETE FROM instance_outbox_flags WHERE instance_id = '${instance}'; DELETE FROM instances WHERE id = '${instance}'; DELETE FROM organizations WHERE id = '${organization}';`,
  ),
);
test("queue and inspection classify and redact registry jobs", async () => {
  const inspectAll = (...ids: string[]) => Promise.all(ids.map((id) => run("inspect", id)));
  const [queue, found, [completed], missing] = await Promise.all([
    run("queue"),
    inspectAll(submission, stalled),
    inspectAll(succeeded),
    inspectAll(JobId.make(), SubmissionId.make(), instance, "not-an-id"),
  ]);
  expect(queue.code).toBe(0);
  expect(queue.output).not.toContain(address);
  const entries = records(queue.output);
  expect(entries.find((entry) => entry.job_id === stalled).state).toBe("stalled");
  expect(entries.find((entry) => entry.job_id === failed).state).toBe("failed");
  expect(entries.find((entry) => entry.job_id === succeeded)).toBeUndefined();
  for (const result of found) {
    expect(result.code).toBe(0);
    expect(result.output).not.toContain(address);
    expect(result.output).not.toContain("other@");
    const item = records(result.output)[0];
    expect(item.claim_generation).toBe(3);
    expect(item.pending_compute_updates).toBe(1);
    expect(item.outcomes[0]).toMatchObject({
      destination_domain: "example.test",
      outcome: "confirmed_failed",
      count: 2,
      smtp_reply_summary: "550 <[redacted]> rejected",
    });
  }
  const oldSucceeded = records(completed?.output ?? "")[0];
  expect(oldSucceeded.state).toBe("completed");
  expect(oldSucceeded.outcomes[0].destination_domain).toBeNull();
  for (const { code, output } of missing) {
    expect(code).toBe(1);
    expect(output).toContain("No sending Job found");
  }
});
test("status summarizes the instance queue and flag", async () => {
  const result = await run("status");
  expect(result.code).toBe(0);
  expect(result.output).not.toContain(address);
  const summary = records(result.output).find((row) => row.instance_id === instance);
  expect(summary).toMatchObject({
    due: 1,
    claimed: 0,
    deferred: 1,
    pending_compute_updates: 1,
    outbox_flag_set: true,
  });
  expect(summary.oldest_active_age_ms).toBeGreaterThanOrEqual(3600000);
  expect(summary.outbox_flag_age_ms).toBeGreaterThanOrEqual(60000);
  expect(summary.next_retry_at).toBeTruthy();
});
