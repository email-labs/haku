/** Platform registry tables and their mail routing projection. */

import {
  AttemptId,
  InstanceId,
  JobId,
  MailAccountId,
  SubmissionId,
  TestSendId,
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
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Refuses text that is not an ID of the given type. A column that references another table needs
 * no check of its own. The suffix pattern is the one `@haku/id` accepts.
 */
const isId = (column: AnyColumn, { prefix }: { readonly prefix: string }) =>
  sql`${column} ~ ${sql.raw(`'^${prefix}_[0-7][0-9a-hjkmnp-tv-z]{25}$'`)}`;

/** Stable identities for isolated email environments. */
export const instances = pgTable(
  "instances",
  {
    id: text("id").$type<InstanceId>().primaryKey(),
    storageLimitBytes: bigint("storage_limit", { mode: "bigint" }),
    mailAccountStorageDefaultBytes: bigint("mail_account_storage_default_bytes", {
      mode: "bigint",
    }),
    storageLimitBillingManaged: boolean("storage_limit_billing_managed").notNull().default(false),
  },
  (table) => [
    check("instances_id_type", isId(table.id, InstanceId)),
    check("instance_storage_limit_nonnegative", sql`${table.storageLimitBytes} >= 0`),
    check(
      "mail_account_storage_default_nonnegative",
      sql`${table.mailAccountStorageDefaultBytes} >= 0`,
    ),
  ],
);

/** Storage overrides for individual Mail Accounts. A missing row inherits the Instance default. */
export const mailAccountStorageLimits = pgTable(
  "mail_account_storage_limits",
  {
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id),
    address: text("address").notNull(),
    bytes: bigint("bytes", { mode: "bigint" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.instanceId, table.address] }),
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
    domain: text("domain").notNull(),
    instanceId: text("instance_id")
      .$type<InstanceId>()
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.domain, table.instanceId] })],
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

/** The most recent set of Record Checks saved for a Domain claim. */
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
