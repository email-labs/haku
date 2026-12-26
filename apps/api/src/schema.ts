/** Platform registry tables and their mail routing projection. */

import {
  ApiKeyId,
  AttemptId,
  CredentialId,
  DomainId,
  InstanceId,
  InvitationId,
  JobId,
  MailAccountId,
  MembershipId,
  OrganizationId,
  SessionId,
  SubmissionId,
  TestSendId,
  UserId,
  VerificationId,
  WorkerId,
} from "@haku/id";
import { type AnyColumn, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSequence,
  pgTable,
  pgView,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Refuses text that is not an ID of the given type. A column that references another table needs
 * no check of its own. The suffix pattern is the one `@haku/id` accepts.
 */
const isId = (column: AnyColumn, { prefix }: { readonly prefix: string }) =>
  sql`${column} ~ ${sql.raw(`'^${prefix}_[0-7][0-9a-hjkmnp-tv-z]{25}$'`)}`;

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();

// Better Auth reads and writes the tables from here to `apiKeys` by their property names, so each
// property keeps the name its plugin documents (`src/auth.ts` maps the tables themselves).

/** People who sign in to manage Organizations. */
export const users = pgTable(
  "users",
  {
    id: text("id").$type<UserId>().primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    isAdministrator: boolean("is_administrator").default(false).notNull(),
    /**
     * What the next sign-in opens, because the session that knew may be gone. A trigger on
     * `sessions` writes it in the statement that opens an Organization, so the two always agree.
     */
    lastOrganizationId: text("last_organization_id")
      .$type<OrganizationId>()
      .references((): AnyPgColumn => organizations.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [check("users_id_type", isId(table.id, UserId))],
);

/** Owners of Instances. Better Auth requires a slug, which holds the ID and is never shown. */
export const organizations = pgTable(
  "organizations",
  {
    id: text("id").$type<OrganizationId>().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    logo: text("logo"),
    metadata: text("metadata"),
    createdAt: createdAt(),
  },
  (table) => [
    check("organizations_id_type", isId(table.id, OrganizationId)),
    check("organizations_slug_is_id", sql`${table.slug} = ${table.id}`),
  ],
);

/** The owners of each Organization: its User and, on Self-hosted Haku, the Administrator. */
export const memberships = pgTable(
  "memberships",
  {
    id: text("id").$type<MembershipId>().primaryKey(),
    organizationId: text("organization_id")
      .$type<OrganizationId>()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    // No cascade: deleting a User must not change who owns an Organization.
    userId: text("user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    check("memberships_id_type", isId(table.id, MembershipId)),
    check("memberships_owner", sql`${table.role} = 'owner'`),
    uniqueIndex("memberships_user_organization").on(table.userId, table.organizationId),
    index("memberships_organization").on(table.organizationId),
  ],
);

/** Required by the organization plugin, and empty: invitations are refused. */
export const invitations = pgTable(
  "invitations",
  {
    id: text("id").$type<InvitationId>().primaryKey(),
    organizationId: text("organization_id")
      .$type<OrganizationId>()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").default("pending").notNull(),
    inviterId: text("inviter_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [check("invitations_id_type", isId(table.id, InvitationId))],
);

/** Signed-in browser sessions of Users. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").$type<SessionId>().primaryKey(),
    userId: text("user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    activeOrganizationId: text("active_organization_id")
      .$type<OrganizationId>()
      .references(() => organizations.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("sessions_id_type", isId(table.id, SessionId)),
    index("sessions_user").on(table.userId),
  ],
);

/** How a User signs in, such as with a linked GitHub account. */
export const credentials = pgTable(
  "credentials",
  {
    id: text("id").$type<CredentialId>().primaryKey(),
    userId: text("user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("credentials_id_type", isId(table.id, CredentialId)),
    uniqueIndex("credentials_provider_account").on(table.providerId, table.accountId),
    index("credentials_user").on(table.userId),
  ],
);

/** Short-lived values Better Auth checks once, such as sign-in tokens. */
export const verifications = pgTable(
  "verifications",
  {
    id: text("id").$type<VerificationId>().primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("verifications_id_type", isId(table.id, VerificationId)),
    index("verifications_identifier").on(table.identifier),
  ],
);

/** API Keys, of which only a hash is stored. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").$type<ApiKeyId>().primaryKey(),
    /** The plugin configuration that issued the key, which decides its owner and access. */
    configId: text("config_id").notNull(),
    /** The owner, a User or an Organization by `configId`, so no foreign key fits. */
    referenceId: text("reference_id").notNull(),
    name: text("name"),
    start: text("start"),
    prefix: text("prefix"),
    key: text("key").notNull().unique(),
    enabled: boolean("enabled").default(true).notNull(),
    rateLimitEnabled: boolean("rate_limit_enabled").notNull(),
    rateLimitTimeWindow: integer("rate_limit_time_window"),
    rateLimitMax: integer("rate_limit_max"),
    requestCount: integer("request_count").default(0).notNull(),
    remaining: integer("remaining"),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at", { withTimezone: true }),
    lastRequest: timestamp("last_request", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    permissions: text("permissions"),
    metadata: text("metadata"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("api_keys_id_type", isId(table.id, ApiKeyId)),
    index("api_keys_reference").on(table.referenceId),
  ],
);

/** Stable identities for isolated email environments. */
export const instances = pgTable(
  "instances",
  {
    id: text("id").$type<InstanceId>().primaryKey(),
    organizationId: text("organization_id")
      .$type<OrganizationId>()
      .notNull()
      .references(() => organizations.id),
    /** One of the Instance's own Domains, through a constraint that waits for the commit. */
    primaryDomainId: text("primary_domain_id").$type<DomainId>().notNull(),
    storageLimitBytes: bigint("storage_limit", { mode: "bigint" }),
    mailAccountStorageDefaultBytes: bigint("mail_account_storage_default_bytes", {
      mode: "bigint",
    }),
    storageLimitBillingManaged: boolean("storage_limit_billing_managed").notNull().default(false),
    /** When its deletion first started. Once set, it gets no new Domain or Mail Account. */
    deletionStartedAt: timestamp("deletion_started_at", { withTimezone: true }),
  },
  (table) => [
    check("instances_id_type", isId(table.id, InstanceId)),
    // The migration adds `DEFERRABLE INITIALLY DEFERRED`, which Drizzle cannot declare: an Instance
    // and its first Domain refer to each other, so one exists before the other until the commit.
    foreignKey({
      name: "instances_primary_domain",
      columns: [table.id, table.primaryDomainId],
      foreignColumns: [domainClaims.instanceId, domainClaims.id],
    }),
    index("instances_organization").on(table.organizationId),
    check("instance_storage_limit_nonnegative", sql`${table.storageLimitBytes} >= 0`),
    check(
      "mail_account_storage_default_nonnegative",
      sql`${table.mailAccountStorageDefaultBytes} >= 0`,
    ),
  ],
);

/** Index mapping each Mail Account's ID to its Instance and canonical address. */
export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: text("id").$type<MailAccountId>().primaryKey(),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    domain: text("domain").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    check("mail_accounts_id_type", isId(table.id, MailAccountId)),
    uniqueIndex("mail_accounts_instance_address").on(table.instanceId, table.address),
    index("mail_accounts_instance_domain").on(table.instanceId, table.domain),
  ],
);

/** Storage overrides for individual Mail Accounts. A missing row inherits the Instance default. */
export const mailAccountStorageLimits = pgTable(
  "mail_account_storage_limits",
  {
    mailAccountId: text("mail_account_id")
      .$type<MailAccountId>()
      .primaryKey()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    bytes: bigint("bytes", { mode: "bigint" }).notNull(),
  },
  (table) => [
    check(
      "mail_account_storage_limits_mail_account_id_type",
      isId(table.mailAccountId, MailAccountId),
    ),
    check("mail_account_storage_limit_nonnegative", sql`${table.bytes} >= 0`),
  ],
);

/** Domains admitted to mail routing, each owned by exactly one instance. */
export const domains = pgTable("domains", {
  name: text("name").primaryKey(),
  instanceId: text("instance_id")
    .$type<InstanceId>()
    .notNull()
    .references(() => instances.id),
});

/** Canonical domain lookup for the mail engine's PostgreSQL readers. */
export const domainRoutes = pgView("domain_routes").as((query) =>
  query
    .select({ domain: sql<string>`${domains.name}`.as("domain"), instanceId: domains.instanceId })
    .from(domains),
);

/** Stable ownership tokens issued for a Domain and Instance, including before admission. */
export const domainClaims = pgTable(
  "domain_claims",
  {
    id: text("id").$type<DomainId>().notNull().unique(),
    domain: text("domain").notNull(),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references((): AnyPgColumn => instances.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.domain, table.instanceId] }),
    unique("domain_claims_instance_domain").on(table.instanceId, table.id),
    check("domain_claims_id_type", isId(table.id, DomainId)),
  ],
);

/** What a Required Record is for. */
export const recordCheckPurpose = pgEnum("record_check_purpose", ["ownership", "mx", "dkim"]);

/** What Compute determined about a Required Record. */
export const recordCheckResult = pgEnum("record_check_result", [
  "passes",
  "missing",
  "mismatched",
  "unknown",
]);

/** The most recent set of Record Checks saved for an Instance's Domain. */
export const recordChecks = pgTable(
  "record_checks",
  {
    domain: text("domain").notNull(),
    instanceId: text("instance_id").$type<InstanceId>().notNull(),
    purpose: recordCheckPurpose("purpose").notNull(),
    recordType: text("record_type").notNull(),
    recordName: text("record_name").notNull(),
    expectedValue: text("expected_value").notNull(),
    foundValue: text("found_value"),
    result: recordCheckResult("result").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.domain, table.instanceId, table.recordType, table.recordName] }),
    foreignKey({
      columns: [table.domain, table.instanceId],
      foreignColumns: [domainClaims.domain, domainClaims.instanceId],
    }).onDelete("cascade"),
  ],
);

/** How a Sending Connection reaches recipients: an external SMTP provider or the Haku relay. */
export const connectionKind = pgEnum("sending_connection_kind", ["external_smtp", "haku_relay"]);
/** Whether a Sending Connection's stored settings and secret match what Worker loaded. */
export const verificationStatus = pgEnum("sending_verification_status", [
  "ready",
  "missing_connection",
  "settings_mismatch",
  "secret_mismatch",
]);
/** Where a Test Send is in its run, from queued to a passing or failing result. */
export const testSendState = pgEnum("test_send_state", [
  "queued",
  "running",
  "passed",
  "failed",
  "interrupted",
]);

/** The latest Worker report for this deployment. The singleton key makes refresh atomic. */
export const sendingCatalog = pgTable(
  "sending_catalog",
  {
    singleton: boolean("singleton").primaryKey().default(true),
    connections: jsonb("connections").notNull(),
    assignments: jsonb("assignments").notNull(),
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull(),
    workerId: text("worker_id").$type<WorkerId>().notNull(),
  },
  (table) => [
    check("sending_catalog_singleton", sql`${table.singleton}`),
    check("sending_catalog_worker_id_type", isId(table.workerId, WorkerId)),
  ],
);

/** A Domain's last passing Test Send for its current owner and verification of that generation. */
export const sendingActivations = pgTable(
  "sending_activations",
  {
    // Deletion cascades here. The Domain move trigger handles ownership changes.
    domain: text("domain")
      .notNull()
      .references(() => domains.name, { onDelete: "cascade" }),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id),
    connectionName: text("connection_name").notNull(),
    connectionKind: connectionKind("connection_kind").notNull(),
    connectionSettings: jsonb("connection_settings").notNull(),
    credentialFingerprint: text("credential_fingerprint").notNull(),
    credentialSalt: text("credential_salt").notNull(),
    activationGeneration: bigint("activation_generation", { mode: "bigint" }).notNull(),
    activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
    verifiedGeneration: bigint("verified_generation", { mode: "bigint" }),
    verifiedStatus: verificationStatus("verified_status"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedWorkerId: text("verified_worker_id").$type<WorkerId>(),
  },
  (table) => [
    primaryKey({ columns: [table.domain, table.instanceId] }),
    check("sending_activations_verified_worker_id_type", isId(table.verifiedWorkerId, WorkerId)),
    check("sending_activations_positive_generation", sql`${table.activationGeneration} > 0`),
  ],
);

/**
 * Readiness of each Sending Activation for its owning Instance. Compute decides Submissions from
 * it and `sending status` shows it, so the two cannot disagree. A Domain with no row has no
 * activation.
 */
export const sendingReadiness = pgView("sending_readiness").as((query) =>
  query
    .select({
      domain: sendingActivations.domain,
      instanceId: sendingActivations.instanceId,
      connectionName: sendingActivations.connectionName,
      activationGeneration: sendingActivations.activationGeneration,
      verifiedAt: sendingActivations.verifiedAt,
      readiness: sql<string>`CASE
        WHEN ${sendingActivations.verifiedGeneration} IS DISTINCT FROM ${sendingActivations.activationGeneration}
          OR ${sendingActivations.verifiedStatus} IS NULL THEN 'not_verified'
        ELSE ${sendingActivations.verifiedStatus}::text
      END`.as("readiness"),
    })
    .from(sendingActivations),
);

/** Durable results, including the activation generation and candidate the test started from. */
export const testSendResults = pgTable(
  "test_send_results",
  {
    testId: text("test_id").$type<TestSendId>().primaryKey(),
    domain: text("domain").notNull(),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id),
    connectionName: text("connection_name").notNull(),
    connectionKind: connectionKind("connection_kind").notNull(),
    connectionSettings: jsonb("connection_settings").notNull(),
    // Worker records the candidate fingerprint when it starts the test.
    credentialFingerprint: text("credential_fingerprint"),
    credentialSalt: text("credential_salt"),
    startingActivationGeneration: bigint("starting_activation_generation", { mode: "bigint" }),
    state: testSendState("state").default("queued").notNull(),
    failedStage: text("failed_stage"),
    failureReason: text("failure_reason"),
    smtpCode: integer("smtp_code"),
    enhancedStatus: text("enhanced_status"),
    smtpReplySummary: text("smtp_reply_summary"),
    activated: boolean("activated").default(false).notNull(),
    activationFailureReason: text("activation_failure_reason"),
    deliveryUncertain: boolean("delivery_uncertain").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    check("test_send_results_test_id_type", isId(table.testId, TestSendId)),
    uniqueIndex("test_send_results_open_domain")
      .on(table.domain)
      .where(sql`${table.state} IN ('queued', 'running')`),
  ],
);

/** Allocates increasing Outbox versions across flag lifetimes. */
export const outboxFlagVersion = pgSequence("outbox_flag_version");

/** Clearing the flag removes its timestamp while keeping the last allocated version. */
export const instanceOutboxFlags = pgTable(
  "instance_outbox_flags",
  {
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .primaryKey()
      .references(() => instances.id),
    version: bigint("version", { mode: "bigint" })
      .default(sql`nextval('outbox_flag_version')`)
      .notNull(),
    flaggedAt: timestamp("flagged_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("instance_outbox_flags_open")
      .on(table.flaggedAt)
      .where(sql`${table.flaggedAt} IS NOT NULL`),
  ],
);

/** A published Job and its mutable delivery state. Message bytes stay in Message Storage. */
export const jobs = pgTable(
  "jobs",
  {
    jobId: text("job_id").$type<JobId>().primaryKey(),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id),
    domain: text("domain").notNull(),
    mailAccountId: text("mail_account_id").$type<MailAccountId>().notNull(),
    submissionId: text("submission_id").$type<SubmissionId>(),
    testId: text("test_id")
      .$type<TestSendId>()
      .references(() => testSendResults.testId),
    outboxVersion: bigint("outbox_version", { mode: "bigint" }),
    formatVersion: integer("format_version").default(1).notNull(),
    messageObject: text("message_object"),
    messageSize: bigint("message_size", { mode: "bigint" }),
    requires8BitMime: boolean("requires_8bit_mime").default(false).notNull(),
    hakuDkimSigned: boolean("haku_dkim_signed").default(false).notNull(),
    envelopeSender: text("envelope_sender"),
    recipients: jsonb("recipients").notNull(),
    pendingComputeUpdates: jsonb("pending_compute_updates").default([]).notNull(),
    possibleHandoff: jsonb("possible_handoff"),
    checkpointedAttemptId: text("checkpointed_attempt_id").$type<AttemptId>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimGeneration: bigint("claim_generation", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
    claimedBy: text("claimed_by").$type<WorkerId>(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("jobs_due")
      .on(table.dueAt)
      .where(sql`${table.completedAt} IS NULL`),
    index("jobs_instance_claims")
      .on(table.instanceId, table.claimExpiresAt)
      .where(sql`${table.claimExpiresAt} IS NOT NULL AND ${table.completedAt} IS NULL`),
    index("jobs_claim_expiry")
      .on(table.claimExpiresAt)
      .where(sql`${table.claimExpiresAt} IS NOT NULL AND ${table.completedAt} IS NULL`),
    index("jobs_submission_id").on(table.submissionId),
    index("jobs_diagnostics_prune")
      .on(table.completedAt)
      .where(
        sql`${table.submissionId} IS NOT NULL AND ${table.completedAt} IS NOT NULL AND ${table.pendingComputeUpdates} = '[]'::jsonb`,
      ),
    index("jobs_sending_active")
      .on(table.createdAt.desc())
      .where(sql`${table.submissionId} IS NOT NULL AND ${table.completedAt} IS NULL`),
    index("jobs_sending_completed")
      .on(table.completedAt, table.createdAt.desc())
      .where(sql`${table.submissionId} IS NOT NULL AND ${table.completedAt} IS NOT NULL`),
    uniqueIndex("jobs_test_id").on(table.testId),
    // Worker reads the status updates Compute has not acknowledged on every poll.
    index("jobs_pending_compute_updates")
      .on(sql`((${table.pendingComputeUpdates} -> 0 ->> 'retry_at')::bigint)`)
      .where(sql`${table.pendingComputeUpdates} <> '[]'::jsonb`),
    index("jobs_test_objects_to_release")
      .on(table.completedAt)
      .where(
        sql`${table.testId} IS NOT NULL AND ${table.completedAt} IS NOT NULL AND ${table.messageObject} IS NOT NULL`,
      ),
    check("jobs_job_id_type", isId(table.jobId, JobId)),
    check("jobs_mail_account_id_type", isId(table.mailAccountId, MailAccountId)),
    check("jobs_submission_id_type", isId(table.submissionId, SubmissionId)),
    check("jobs_checkpointed_attempt_id_type", isId(table.checkpointedAttemptId, AttemptId)),
    check("jobs_claimed_by_type", isId(table.claimedBy, WorkerId)),
    check("jobs_one_source", sql`num_nonnulls(${table.submissionId}, ${table.testId}) = 1`),
    check(
      "jobs_claim_owner_expiry",
      sql`(${table.claimedBy} IS NULL) = (${table.claimExpiresAt} IS NULL)`,
    ),
    check(
      "jobs_active_has_message",
      sql`${table.completedAt} IS NOT NULL OR (${table.messageObject} IS NOT NULL AND ${table.messageSize} IS NOT NULL AND ${table.envelopeSender} IS NOT NULL)`,
    ),
  ],
);

/** Deduplication survives the removal of the completed Job's diagnostics. */
export const completedJobs = pgTable(
  "completed_jobs",
  {
    jobId: text("job_id").$type<JobId>().primaryKey(),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id),
    outboxVersion: bigint("outbox_version", { mode: "bigint" }).notNull(),
  },
  (table) => [
    check("completed_jobs_job_id_type", isId(table.jobId, JobId)),
    index("completed_jobs_outbox_version").on(table.instanceId, table.outboxVersion),
  ],
);

/** Deployment-wide settings changed without a restart, read on each request. */
export const deploymentSettings = pgTable(
  "deployment_settings",
  {
    singleton: boolean("singleton").primaryKey().default(true),
    setupComplete: boolean("setup_complete").default(false).notNull(),
    /** Hash of the current setup link's token, until setup is complete. */
    setupTokenHash: text("setup_token_hash"),
    usersCanCreateOrganizations: boolean("users_can_create_organizations").default(true).notNull(),
    defaultStorageQuotasConfigured: boolean("default_storage_quotas_configured")
      .default(false)
      .notNull(),
    defaultInstanceStorageLimitBytes: bigint("default_instance_storage_limit_bytes", {
      mode: "bigint",
    }),
    defaultMailAccountStorageDefaultBytes: bigint("default_mail_account_storage_default_bytes", {
      mode: "bigint",
    }),
  },
  (table) => [
    check("deployment_settings_singleton", sql`${table.singleton}`),
    check(
      "deployment_settings_default_instance_storage_nonnegative",
      sql`${table.defaultInstanceStorageLimitBytes} >= 0`,
    ),
    check(
      "deployment_settings_default_mail_account_storage_nonnegative",
      sql`${table.defaultMailAccountStorageDefaultBytes} >= 0`,
    ),
    check(
      "deployment_settings_default_storage_quotas_consistent",
      sql`${table.defaultStorageQuotasConfigured} OR (${table.defaultInstanceStorageLimitBytes} IS NULL AND ${table.defaultMailAccountStorageDefaultBytes} IS NULL)`,
    ),
  ],
);
