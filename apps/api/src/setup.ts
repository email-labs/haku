/** First-run setup: creates everything a fresh install needs, at once and only once. */

import { mailAccountAddress } from "@haku/contract/mail-accounts";
import { domainName } from "@haku/contract/domains";
import { organizationName } from "@haku/contract/organizations";
import { Conflict } from "@haku/contract/problems";
import { limitBytes } from "@haku/contract/storage-quotas";
import { UserId } from "@haku/id";
import { eq } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { callAuth, withAuthTransaction } from "./auth";
import type { ComputeConfig } from "./compute";
import { Registry } from "./database";
import { insertInstance, prepareInstance } from "./instances";
import { createOrganization, ownEveryOrganization } from "./organizations";
import { deploymentSettings } from "./schema";

/** What setup asks for. The limits become the deployment's default Storage Quotas. */
export const setupAnswers = Schema.Struct({
  administrator: Schema.Struct({
    name: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(200)),
    email: mailAccountAddress,
  }),
  organizationName,
  instanceLimitBytes: limitBytes,
  mailAccountDefaultBytes: limitBytes,
  domain: domainName,
});

const alreadySetUp = () => new Conflict({ detail: "Haku is already set up" });

/** Whether first-run setup is complete. */
export const isSetupComplete = Effect.fn("isSetupComplete")(function* () {
  const registry = yield* Registry;
  const [settings] = yield* registry
    .select({ setupComplete: deploymentSettings.setupComplete })
    .from(deploymentSettings);
  return settings?.setupComplete === true;
});

/** Fails with `Conflict` once setup is complete. */
export const requireSetupOpen = Effect.fn("requireSetupOpen")(function* () {
  if (yield* isSetupComplete()) {
    return yield* alreadySetUp();
  }
});

/**
 * Marks setup complete and saves the default Storage Quotas, or fails with `Conflict` when it
 * already is. An overlapping attempt waits here until the first one commits or is undone.
 */
const claimSetup = Effect.fn("claimSetup")(function* ({
  instanceLimitBytes,
  mailAccountDefaultBytes,
}: typeof setupAnswers.Type) {
  const registry = yield* Registry;
  const settings = {
    setupComplete: true,
    defaultStorageQuotasConfigured: true,
    defaultInstanceStorageLimitBytes:
      instanceLimitBytes === null ? null : BigInt(instanceLimitBytes),
    defaultMailAccountStorageDefaultBytes:
      mailAccountDefaultBytes === null ? null : BigInt(mailAccountDefaultBytes),
  };
  const claimed = yield* registry
    .insert(deploymentSettings)
    .values(settings)
    .onConflictDoUpdate({
      target: deploymentSettings.singleton,
      set: settings,
      setWhere: eq(deploymentSettings.setupComplete, false),
    })
    .returning({ singleton: deploymentSettings.singleton });
  if (claimed.length === 0) {
    return yield* alreadySetUp();
  }
});

const createAdministrator = Effect.fn("createAdministrator")(function* ({
  name,
  email,
}: (typeof setupAnswers.Type)["administrator"]) {
  const { id } = yield* callAuth(async ({ $context }) =>
    (await $context).internalAdapter.createUser(
      // GitHub sign-in only links to a User whose address counts as verified.
      { name, email, emailVerified: true, isAdministrator: true },
      { method: "setup" },
    ),
  );
  return yield* Schema.decodeUnknownEffect(UserId.schema)(id);
});

/**
 * Creates the Administrator, their Organization, the default Storage Quotas and the first Instance
 * with its Pending Domain in one transaction, and makes the Administrator an owner of every
 * existing Organization. Fails with `Conflict`, having written nothing, when Haku is already set
 * up. Deciding who may set Haku up is the caller's part.
 */
export const setUp = Effect.fn("setUp")(function* (
  config: ComputeConfig,
  answers: typeof setupAnswers.Type,
) {
  yield* requireSetupOpen();
  // Compute is asked first, so that no lock is held while it looks up the DNS records.
  const prepared = yield* prepareInstance(config, answers.domain);
  return yield* withAuthTransaction(
    Effect.gen(function* () {
      yield* claimSetup(answers);
      const administratorId = yield* createAdministrator(answers.administrator);
      yield* ownEveryOrganization(administratorId);
      const organization = yield* createOrganization({
        name: answers.organizationName,
        userId: administratorId,
      });
      const instance = yield* insertInstance(organization.id, prepared);
      return { administratorId, organization, instance };
    }),
  );
});
