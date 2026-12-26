/** Runs the seed command against a migrated, disposable Platform Registry and a fake Compute. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { InstanceId, MailAccountId, type UserId } from "@haku/id";
import { eq } from "drizzle-orm";
import { Effect, Redacted } from "effect";

import { Registry } from "../src/database";
import { deploymentSettings, domains, instances, memberships, organizations } from "../src/schema";
import { startCompute } from "./compute";
import { deploymentSecret, startManagementApi } from "./management";

const GiB = 1024n ** 3n;
const compute = startCompute({
  "/internal/mail-accounts": () =>
    Response.json({ created: true, id: MailAccountId.make() }, { status: 201 }),
});

let api: Awaited<ReturnType<typeof startManagementApi>>;
const seeded: InstanceId[] = [];

beforeAll(async () => {
  api = await startManagementApi();
});

afterAll(async () => {
  for (const instanceId of seeded) {
    await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.transaction((transaction) =>
          transaction
            .delete(domains)
            .where(eq(domains.instanceId, instanceId))
            .pipe(
              Effect.andThen(
                transaction
                  .delete(instances)
                  .where(eq(instances.id, instanceId))
                  .returning({ id: instances.organizationId }),
              ),
              Effect.flatMap(([organization]) =>
                organization === undefined
                  ? Effect.void
                  : transaction.delete(organizations).where(eq(organizations.id, organization.id)),
              ),
            ),
        ),
      ),
    );
  }
  await forgetDefaults();
  await api.dispose();
  await compute.stop(true);
});

const newInstance = () => {
  const id = InstanceId.make();
  seeded.push(id);
  return id;
};

const forgetDefaults = () =>
  api.runtime.runPromise(Registry.use((registry) => registry.delete(deploymentSettings)));

async function runSeed(instanceId: InstanceId, ...flags: string[]) {
  const command = Bun.spawn([process.execPath, "src/seed.ts", ...flags], {
    cwd: `${import.meta.dir}/..`,
    env: {
      ...process.env,
      HAKU_COMPUTE_URL: compute.url.href,
      HAKU_CONTROL_PLANE_SECRET: Redacted.value(deploymentSecret),
      HAKU_SEED_INSTANCE_ID: instanceId,
      HAKU_SEED_MAIL_ADDRESS: `seed@${instanceId.replace("_", "-")}.example.test`,
      HAKU_SEED_MAIL_PASSWORD: "synthetic password",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  return { code, output: stdout + stderr };
}

async function seed(instanceId: InstanceId, ...flags: string[]) {
  const { code, output } = await runSeed(instanceId, ...flags);
  expect(code, output).toBe(0);
  return output;
}

const ownersOf = (instanceId: InstanceId): Promise<readonly { userId: UserId }[]> =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({ userId: memberships.userId })
        .from(memberships)
        .innerJoin(instances, eq(instances.organizationId, memberships.organizationId))
        .where(eq(instances.id, instanceId)),
    ),
  );

const savedDefaults = () =>
  api.runtime.runPromise(
    Registry.use((registry) =>
      registry
        .select({
          configured: deploymentSettings.defaultStorageQuotasConfigured,
          limit: deploymentSettings.defaultInstanceStorageLimitBytes,
          mailAccountDefault: deploymentSettings.defaultMailAccountStorageDefaultBytes,
        })
        .from(deploymentSettings),
    ),
  );

test("the Administrator owns the seeded Organization, also when a rerun finds it without owners", async () => {
  const instanceId = newInstance();
  await seed(instanceId, "--limit", "10GiB", "--mail-account-default", "1GiB");
  expect(await ownersOf(instanceId)).toEqual([{ userId: api.administrator.id }]);

  // As after a seed that ran before the Administrator existed.
  await api.runtime.runPromise(
    Registry.use((registry) =>
      registry.delete(memberships).where(eq(memberships.userId, api.administrator.id)),
    ),
  );
  await seed(instanceId);
  await seed(instanceId);
  expect(await ownersOf(instanceId)).toEqual([{ userId: api.administrator.id }]);

  const read = await api.request(
    { path: `/v1/instances/${instanceId}/domains` },
    api.administrator.fullKey,
  );
  expect(read.status).toBe(200);
});

test("the seed saves its limits as the deployment's defaults, and a rerun without flags keeps them", async () => {
  await forgetDefaults();
  const instanceId = newInstance();
  await seed(instanceId, "--limit", "10GiB", "--mail-account-default", "1GiB");
  const saved = { configured: true, limit: 10n * GiB, mailAccountDefault: GiB };
  expect(await savedDefaults()).toEqual([saved]);

  await seed(instanceId);
  expect(await savedDefaults()).toEqual([saved]);

  await seed(instanceId, "--limit", "unlimited");
  expect(await savedDefaults()).toEqual([{ ...saved, limit: null }]);
});

test("one flag never makes the other default unlimited", async () => {
  const instanceId = newInstance();
  await seed(instanceId, "--limit", "10GiB", "--mail-account-default", "1GiB");
  await forgetDefaults();

  const output = await seed(instanceId, "--limit", "5GiB");
  expect(output).toContain("needs both");
  expect(await savedDefaults()).toEqual([]);
});

test("the seed refuses an Instance that is being deleted and does not route its Domain again", async () => {
  const instanceId = newInstance();
  await seed(instanceId, "--limit", "10GiB", "--mail-account-default", "1GiB");
  const deletion = await api.request(
    {
      path: `/v1/instances/${instanceId}?confirm=${instanceId.replace("_", "-")}.example.test`,
      method: "DELETE",
    },
    api.administrator.fullKey,
  );
  // This API has no Compute to reach, so the deletion stops after it ended the routing.
  expect(deletion.status).toBe(503);

  const { code, output } = await runSeed(instanceId);
  expect(code).toBe(1);
  expect(output).toContain("The Instance is being deleted");
  const routes = await api.runtime.runPromise(
    Registry.use((registry) =>
      registry.select().from(domains).where(eq(domains.instanceId, instanceId)),
    ),
  );
  expect(routes).toEqual([]);
});
