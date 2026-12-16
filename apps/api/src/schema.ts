/** Platform registry tables and their mail routing projection. */

import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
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
  uuid,
} from "drizzle-orm/pg-core";

/** Stable identities for isolated email environments. */
export const instances = pgTable(
  "instances",
  {
    id: uuid("id").primaryKey(),
    storageLimitBytes: bigint("storage_limit", { mode: "bigint" }),
    mailAccountStorageDefaultBytes: bigint("mail_account_storage_default_bytes", {
      mode: "bigint",
    }),
    storageLimitBillingManaged: boolean("storage_limit_billing_managed").notNull().default(false),
  },
  (table) => [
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
    instanceId: uuid("instance_id")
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
  instanceId: uuid("instance_id")
    .notNull()
    .references(() => instances.id),
});

/** Canonical domain lookup for the mail engine's PostgreSQL readers. */
export const domainRoutes = pgView("domain_routes").as((query) =>
  query
    .select({ domain: sql<string>`${domains.name}`.as("domain"), instanceId: domains.instanceId })
    .from(domains),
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
    workerId: uuid("worker_id").notNull(),
  },
  (table) => [check("sending_catalog_singleton", sql`${table.singleton}`)],
);

/** A Domain's last passing Test Send for its current owner and verification of that generation. */
export const sendingActivations = pgTable(
  "sending_activations",
  {
    // Deletion cascades here. The Domain move trigger handles ownership changes.
    domain: text("domain")
      .notNull()
      .references(() => domains.name, { onDelete: "cascade" }),
    instanceId: uuid("instance_id")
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
    verifiedWorkerId: uuid("verified_worker_id"),
  },
  (table) => [
    primaryKey({ columns: [table.domain, table.instanceId] }),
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
    testId: uuid("test_id").primaryKey(),
    domain: text("domain").notNull(),
    instanceId: uuid("instance_id")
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
    instanceId: uuid("instance_id")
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
    jobId: uuid("job_id").primaryKey(),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => instances.id),
    domain: text("domain").notNull(),
    mailAccountId: text("mail_account_id").notNull(),
    submissionId: text("submission_id"),
    testId: uuid("test_id").references(() => testSendResults.testId),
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
    checkpointedAttemptId: uuid("checkpointed_attempt_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimGeneration: bigint("claim_generation", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
    claimedBy: uuid("claimed_by"),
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
    jobId: uuid("job_id").primaryKey(),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => instances.id),
    outboxVersion: bigint("outbox_version", { mode: "bigint" }).notNull(),
  },
  (table) => [index("completed_jobs_outbox_version").on(table.instanceId, table.outboxVersion)],
);

/** Relay IP pool assigned to an Instance in Haku Cloud. */
export const sendingIpPool = pgEnum("sending_ip_pool", [
  "probation_stage_1",
  "probation_stage_2",
  "standard",
  "dedicated",
]);

/** Outbound sending enforcement state for an Instance. */
export const sendingState = pgEnum("sending_state", ["healthy", "warning", "throttled", "paused"]);

/** External delivery outcome recorded for rolling reputation windows. */
export const sendingReputationEventKind = pgEnum("sending_reputation_event_kind", [
  "accepted_external",
  "hard_bounce",
  "spam_complaint",
]);

/** Why a recipient address is suppressed for an Instance. */
export const sendingSuppressionReason = pgEnum("sending_suppression_reason", [
  "hard_bounce",
  "spam_complaint",
]);

/** Reputation state transition notification emitted for an Instance owner. */
export const reputationNotificationKind = pgEnum("reputation_notification_kind", [
  "approaching_threshold",
  "sending_throttled",
  "sending_paused",
  "sending_resumed",
]);

/** Per-Instance outbound IP pool and reputation enforcement state. */
export const instanceSendingControls = pgTable("instance_sending_controls", {
  instanceId: uuid("instance_id")
    .primaryKey()
    .references(() => instances.id),
  ipPool: sendingIpPool("ip_pool").default("probation_stage_1").notNull(),
  sendingState: sendingState("sending_state").default("healthy").notNull(),
  demotedToProbation: boolean("demoted_to_probation").default(false).notNull(),
  pauseTriggers: jsonb("pause_triggers").default([]).notNull(),
  probationStartedAt: timestamp("probation_started_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  autoPauseCount: integer("auto_pause_count").default(0).notNull(),
  pausedAt: timestamp("paused_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Time-series external delivery events aggregated over rolling 1h, 24h and 7d windows. */
export const sendingReputationEvents = pgTable(
  "sending_reputation_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => instances.id),
    eventKind: sendingReputationEventKind("event_kind").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("sending_reputation_events_instance_occurred").on(table.instanceId, table.occurredAt),
  ],
);

/** Per-Instance recipient addresses suppressed after a hard bounce or spam complaint. */
export const sendingSuppressions = pgTable(
  "sending_suppressions",
  {
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => instances.id),
    recipientAddress: text("recipient_address").notNull(),
    reason: sendingSuppressionReason("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.instanceId, table.recipientAddress] })],
);

/** Durable reputation notifications emitted on reputation state transitions. */
export const reputationNotifications = pgTable(
  "reputation_notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    instanceId: uuid("instance_id")
      .notNull()
      .references(() => instances.id),
    kind: reputationNotificationKind("kind").notNull(),
    triggers: jsonb("triggers").default([]).notNull(),
    guidance: text("guidance").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [
    index("reputation_notifications_instance_created").on(table.instanceId, table.createdAt),
  ],
);
