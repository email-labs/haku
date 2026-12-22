/** First-run setup: creates everything a fresh install needs, at once and only once. */

import { Conflict, NotFound } from "@haku/contract/problems";
import type { setupAnswers } from "@haku/contract/setup";
import { UserId } from "@haku/id";
import { eq, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { callAuth, withAuthTransaction } from "./auth";
import type { ComputeConfig } from "./compute";
import { Registry } from "./database";
import { insertInstance, prepareInstance } from "./instances";
import { hashLinkToken, makeLinkToken } from "./link-tokens";
import { createOrganization, ownEveryOrganization } from "./organizations";
import { deploymentSettings } from "./schema";

/** The answers setup needs, decoded. */
export type SetupAnswers = typeof setupAnswers.Type;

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
 * Issues a setup link to the console at `origin`, which replaces the previous one, or fails with
 * `Conflict` once setup is complete. The URL carries the token in its fragment, which browsers
 * never send. Whoever has it can become the Administrator.
 */
export const issueSetupLink = Effect.fn("issueSetupLink")(function* (origin: URL) {
  const registry = yield* Registry;
  const token = yield* makeLinkToken();
  const settings = { setupTokenHash: yield* hashLinkToken(token) };
  const issued = yield* registry
    .insert(deploymentSettings)
    .values(settings)
    .onConflictDoUpdate({
      target: deploymentSettings.singleton,
      set: settings,
      setWhere: eq(deploymentSettings.setupComplete, false),
    })
    .returning({ singleton: deploymentSettings.singleton });
  if (issued.length === 0) {
    return yield* alreadySetUp();
  }
  const url = new URL("/setup", origin);
  url.hash = new URLSearchParams({ token }).toString();
  return url;
});

/**
 * Checks the token of a setup link. Fails with `Conflict` once setup is complete, and with
 * `NotFound` when the link was replaced or never existed.
 */
export const requireSetupToken = Effect.fn("requireSetupToken")(function* (token: string) {
  const registry = yield* Registry;
  yield* requireSetupOpen();
  const [current] = yield* registry
    .select({ singleton: deploymentSettings.singleton })
    .from(deploymentSettings)
    .where(eq(deploymentSettings.setupTokenHash, yield* hashLinkToken(token)));
  if (current === undefined) {
    return yield* new NotFound();
  }
});

/** Who may set Haku up: whoever holds the current setup link, or has shell access. */
export type SetupAuthorization = { readonly token: string } | "shell";

/**
 * Marks setup complete, saves the default Storage Quotas and uses the setup link up. Fails with
 * `Conflict` when setup already is complete, and with `NotFound` when a new link has replaced this
 * one. An overlapping attempt waits here until the first one commits or is undone.
 */
const claimSetup = Effect.fn("claimSetup")(function* (
  { instanceLimitBytes, mailAccountDefaultBytes }: SetupAnswers,
  authorization: SetupAuthorization,
) {
  const registry = yield* Registry;
  const settings = {
    setupComplete: true,
    setupTokenHash: null,
    defaultStorageQuotasConfigured: true,
    defaultInstanceStorageLimitBytes:
      instanceLimitBytes === null ? null : BigInt(instanceLimitBytes),
    defaultMailAccountStorageDefaultBytes:
      mailAccountDefaultBytes === null ? null : BigInt(mailAccountDefaultBytes),
  };
  const open = eq(deploymentSettings.setupComplete, false);
  const claimed = yield* registry
    .insert(deploymentSettings)
    .values(settings)
    .onConflictDoUpdate({
      target: deploymentSettings.singleton,
      set: settings,
      setWhere:
        authorization === "shell"
          ? open
          : sql`${open} AND ${eq(deploymentSettings.setupTokenHash, yield* hashLinkToken(authorization.token))}`,
    })
    .returning({ singleton: deploymentSettings.singleton });
  if (claimed.length === 0) {
    yield* requireSetupOpen();
    return yield* new NotFound();
  }
});

const createAdministrator = Effect.fn("createAdministrator")(function* ({
  name,
  email,
}: SetupAnswers["administrator"]) {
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
 * existing Organization. Fails, having written nothing, with `Conflict` when Haku is already set
 * up and with `NotFound` when the setup link does not authorize it.
 */
export const setUp = Effect.fn("setUp")(function* (
  config: ComputeConfig,
  answers: SetupAnswers,
  authorization: SetupAuthorization,
) {
  yield* authorization === "shell" ? requireSetupOpen() : requireSetupToken(authorization.token);
  // Compute is asked first, so that no lock is held while it looks up the DNS records.
  const prepared = yield* prepareInstance(config, answers.domain);
  return yield* withAuthTransaction(
    Effect.gen(function* () {
      yield* claimSetup(answers, authorization);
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
