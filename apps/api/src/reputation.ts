/** Per-Instance sending reputation status, suppressions, notifications and resume controls. */

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";

import { Registry } from "./database";
import {
  instanceSendingControls,
  instances,
  reputationNotifications,
  sendingReputationEvents,
  sendingSuppressions,
} from "./schema";

/** Integer basis-point scale (`10_000` = 100.00%, `8` = 0.08%). */
export const BASIS_POINTS_SCALE = 10_000;

/** Default maximum number of notifications returned by `getInstanceReputationStatus`. */
const RECENT_NOTIFICATIONS_LIMIT = 20;
/** Default maximum number of notifications returned by `listReputationNotifications`. */
const DEFAULT_NOTIFICATIONS_LIMIT = 50;
/** Maximum allowed notification page size. */
const MAX_NOTIFICATIONS_LIMIT = 200;
/** Default maximum number of suppressions returned by `listSendingSuppressions`. */
const DEFAULT_SUPPRESSIONS_LIMIT = 100;
/** Maximum allowed suppression page size. */
const MAX_SUPPRESSIONS_LIMIT = 1_000;

/** Resume guidance written to `reputation_notifications` when outbound sending resumes. */
export const SENDING_RESUMED_GUIDANCE =
  "Outbound sending has been resumed and the Instance is healthy. Monitor hard bounce and spam complaint rates closely; any remaining probation pool assignment continues until graduation criteria are met.";

/** Relay IP pool assigned to an Instance in Haku Cloud. */
export const SendingIpPoolSchema = Schema.Literals([
  "probation_stage_1",
  "probation_stage_2",
  "standard",
  "dedicated",
]);
export type SendingIpPool = typeof SendingIpPoolSchema.Type;

/** Outbound sending enforcement state for an Instance. */
export const SendingStateSchema = Schema.Literals(["healthy", "warning", "throttled", "paused"]);
export type SendingState = typeof SendingStateSchema.Type;

/** Why a recipient address is suppressed for an Instance. */
export const SuppressionReasonSchema = Schema.Literals(["hard_bounce", "spam_complaint"]);
export type SuppressionReason = typeof SuppressionReasonSchema.Type;

/** Reputation state transition notification emitted for an Instance owner. */
export const ReputationNotificationKindSchema = Schema.Literals([
  "approaching_threshold",
  "sending_throttled",
  "sending_paused",
  "sending_resumed",
]);
export type ReputationNotificationKind = typeof ReputationNotificationKindSchema.Type;

/** Specific metric or circuit breaker that caused a reputation state transition. */
export const ReputationTriggerSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("complaint_rate"),
    window: Schema.String,
    rate: Schema.Number,
    complaints: Schema.Number,
    accepted: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("hard_bounce_rate"),
    window: Schema.String,
    rate: Schema.Number,
    hard_bounces: Schema.Number,
    attempts: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("hourly_bounce_spike"),
    hard_bounces: Schema.Number,
    attempts: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("low_volume_complaint_burst"),
    complaints: Schema.Number,
    accepted: Schema.Number,
  }),
]);
export type ReputationTrigger = typeof ReputationTriggerSchema.Type;

/** Raw external delivery event counts for one rolling window. */
export interface ReputationWindowCounts {
  readonly acceptedExternal: number;
  readonly hardBounces: number;
  readonly spamComplaints: number;
}

/** Rolling window counts paired with integer basis-point rates. */
export interface ReputationWindowMetrics extends ReputationWindowCounts {
  readonly terminalExternalAttempts: number;
  readonly hardBounceRateBps: number;
  readonly complaintRateBps: number;
}

/** Durable reputation notification emitted on a reputation state transition. */
export interface ReputationNotification {
  readonly id: string;
  readonly instanceId: string;
  readonly kind: ReputationNotificationKind;
  readonly triggers: readonly ReputationTrigger[];
  readonly guidance: string;
  readonly createdAt: Date;
  readonly deliveredAt: Date | null;
}

/** Per-Instance recipient suppression entry. */
export interface SendingSuppression {
  readonly instanceId: string;
  readonly recipientAddress: string;
  readonly reason: SuppressionReason;
  readonly createdAt: Date;
}

/** Defaultable sending control fields from `instance_sending_controls`. */
export interface InstanceControlState {
  readonly ipPool: SendingIpPool;
  readonly sendingState: SendingState;
  readonly demotedToProbation: boolean;
  readonly pauseTriggers: readonly ReputationTrigger[];
  readonly pausedAt: Date | null;
  readonly probationStartedAt: Date | null;
  readonly autoPauseCount: number;
  readonly updatedAt: Date | null;
}

/** Full per-Instance sending reputation status snapshot. */
export interface InstanceReputationStatus extends InstanceControlState {
  readonly instanceId: string;
  readonly window24h: ReputationWindowMetrics;
  readonly window7d: ReputationWindowMetrics;
  readonly suppressionCount: number;
  readonly notifications: readonly ReputationNotification[];
}

/** Options for listing reputation notifications. */
export interface ListReputationNotificationsOptions {
  readonly undeliveredOnly?: boolean;
  readonly limit?: number;
}

/** Result of removing a recipient address from an Instance's suppression list. */
export interface RemoveSendingSuppressionResult {
  readonly instanceId: string;
  readonly recipientAddress: string;
  readonly removed: boolean;
}

/** Result of explicitly resuming outbound sending for a paused or throttled Instance. */
export interface ResumeInstanceSendingResult {
  readonly instanceId: string;
  readonly previousState: "paused" | "throttled";
  readonly sendingState: "healthy";
  readonly ipPool: SendingIpPool;
  readonly demotedToProbation: boolean;
  readonly notificationId: string;
  readonly guidance: string;
}

/** Pure decision returned by `planSendingResume`. */
export type SendingResumePlan =
  | {
      readonly allowed: true;
      readonly previousState: "paused" | "throttled";
      readonly nextState: "healthy";
      readonly nextIpPool: SendingIpPool;
      readonly nextDemotedToProbation: boolean;
      readonly guidance: string;
    }
  | {
      readonly allowed: false;
      readonly currentState: "healthy" | "warning";
    };

/** Caller supplied an invalid identifier, recipient address or limit. */
export class ReputationInvalidInput extends Data.TaggedError("ReputationInvalidInput")<{
  readonly message: string;
}> {}

/** Target Instance does not exist in the Platform Registry. */
export class InstanceNotFound extends Data.TaggedError("InstanceNotFound")<{
  readonly instanceId: string;
  readonly message: string;
}> {}

/** Target Instance is not currently paused or throttled and cannot be resumed. */
export class InstanceSendingNotPaused extends Data.TaggedError("InstanceSendingNotPaused")<{
  readonly instanceId: string;
  readonly sendingState: "healthy" | "warning";
  readonly message: string;
}> {}

/** Target reputation notification does not exist. */
export class NotificationNotFound extends Data.TaggedError("NotificationNotFound")<{
  readonly notificationId: string;
  readonly message: string;
}> {}

/** Unexpected PostgreSQL or row-decoding failure during a reputation operation. */
export class ReputationQueryFailed extends Data.TaggedError("ReputationQueryFailed")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

const UuidSchema = Schema.String.check(Schema.isUUID());

const controlRowsSchema = Schema.Array(
  Schema.Struct({
    ipPool: SendingIpPoolSchema,
    sendingState: SendingStateSchema,
    demotedToProbation: Schema.Boolean,
    pauseTriggers: Schema.Array(ReputationTriggerSchema),
    pausedAt: Schema.NullOr(Schema.Date),
    probationStartedAt: Schema.Date,
    autoPauseCount: Schema.Number,
    updatedAt: Schema.Date,
  }),
);

const rollingWindowRowsSchema = Schema.Array(
  Schema.Struct({
    accepted24h: Schema.Number,
    bounces24h: Schema.Number,
    complaints24h: Schema.Number,
    accepted7d: Schema.Number,
    bounces7d: Schema.Number,
    complaints7d: Schema.Number,
  }),
);

const countRowsSchema = Schema.Array(Schema.Struct({ total: Schema.Number }));

const notificationRowSchema = Schema.Struct({
  id: UuidSchema,
  instanceId: UuidSchema,
  kind: ReputationNotificationKindSchema,
  triggers: Schema.Array(ReputationTriggerSchema),
  guidance: Schema.String,
  createdAt: Schema.Date,
  deliveredAt: Schema.NullOr(Schema.Date),
});

const notificationRowsSchema = Schema.Array(notificationRowSchema);

const suppressionRowsSchema = Schema.Array(
  Schema.Struct({
    instanceId: UuidSchema,
    recipientAddress: Schema.String,
    reason: SuppressionReasonSchema,
    createdAt: Schema.Date,
  }),
);

const instanceIdRowsSchema = Schema.Array(Schema.Struct({ id: UuidSchema }));

const queryFailed = (message: string) => (cause: unknown) =>
  new ReputationQueryFailed({ message, cause });

const parseUuid = Effect.fn("parseUuid")(function* (value: string, label: string) {
  return yield* Schema.decodeUnknownEffect(UuidSchema)(value).pipe(
    Effect.mapError(
      () => new ReputationInvalidInput({ message: `Invalid ${label}: expected UUID` }),
    ),
  );
});

const parseLimit = Effect.fn("parseLimit")(function* (
  value: number | undefined,
  defaultValue: number,
  maxValue: number,
) {
  if (value === undefined) {
    return defaultValue;
  }
  if (!Number.isInteger(value) || value < 1 || value > maxValue) {
    return yield* new ReputationInvalidInput({
      message: `Limit must be an integer between 1 and ${maxValue}`,
    });
  }
  return value;
});

/** Computes `floor(events * 10_000 / sample)` in integer basis points, or `0` when `sample <= 0`. */
export function computeRateBps(events: number, sample: number): number {
  if (!Number.isFinite(events) || !Number.isFinite(sample) || events <= 0 || sample <= 0) {
    return 0;
  }
  return Math.floor((events * BASIS_POINTS_SCALE) / sample);
}

/** Formats integer basis points as a two-decimal percentage string (e.g. `8` -> `"0.08%"`). */
export function formatRateBps(rateBps: number): string {
  const clamped = Number.isFinite(rateBps) && rateBps > 0 ? Math.floor(rateBps) : 0;
  const whole = Math.floor(clamped / 100);
  const fraction = String(clamped % 100).padStart(2, "0");
  return `${whole}.${fraction}%`;
}

/** Computes terminal attempt totals and integer basis-point rates for one rolling window. */
export function computeWindowMetrics(counts: ReputationWindowCounts): ReputationWindowMetrics {
  const acceptedExternal = Math.max(0, Math.floor(counts.acceptedExternal));
  const hardBounces = Math.max(0, Math.floor(counts.hardBounces));
  const spamComplaints = Math.max(0, Math.floor(counts.spamComplaints));
  const terminalExternalAttempts = acceptedExternal + hardBounces;

  return {
    acceptedExternal,
    hardBounces,
    spamComplaints,
    terminalExternalAttempts,
    hardBounceRateBps: computeRateBps(hardBounces, terminalExternalAttempts),
    complaintRateBps: computeRateBps(spamComplaints, acceptedExternal),
  };
}

/** Normalizes a recipient address before suppression lookup or deletion. */
export function normalizeRecipientAddress(recipientAddress: string): string {
  return recipientAddress.trim().toLowerCase();
}

/** Default control state for an Instance that has no `instance_sending_controls` row yet. */
export function defaultInstanceControlState(): InstanceControlState {
  return {
    ipPool: "probation_stage_1",
    sendingState: "healthy",
    demotedToProbation: false,
    pauseTriggers: [],
    pausedAt: null,
    probationStartedAt: null,
    autoPauseCount: 0,
    updatedAt: null,
  };
}

/**
 * Validates and plans an explicit sending resume transition.
 *
 * Only `paused` and `throttled` Instances can be resumed. Resuming transitions `sendingState` back
 * to `healthy`. A paused Instance in the standard pool returns to probation.
 */
export function planSendingResume(control: {
  readonly sendingState: SendingState;
  readonly ipPool: SendingIpPool;
  readonly demotedToProbation: boolean;
}): SendingResumePlan {
  if (control.sendingState !== "paused" && control.sendingState !== "throttled") {
    return {
      allowed: false,
      currentState: control.sendingState,
    };
  }

  const returnToProbation = control.sendingState === "paused" && control.ipPool === "standard";
  const demotedToProbation = control.demotedToProbation || returnToProbation;

  return {
    allowed: true,
    previousState: control.sendingState,
    nextState: "healthy",
    nextIpPool: demotedToProbation ? "probation_stage_2" : control.ipPool,
    nextDemotedToProbation: demotedToProbation,
    guidance: SENDING_RESUMED_GUIDANCE,
  };
}

/** Reads an Instance's sending reputation status, rolling rates, suppression count and notifications. */
export const getInstanceReputationStatus = Effect.fn("getInstanceReputationStatus")(function* (
  instanceId: string,
) {
  const validInstanceId = yield* parseUuid(instanceId, "instance ID");
  const registry = yield* Registry;

  const existingInstance = yield* registry
    .select({ id: instances.id })
    .from(instances)
    .where(eq(instances.id, validInstanceId))
    .limit(1)
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(instanceIdRowsSchema)),
      Effect.mapError(queryFailed("Could not verify Instance in the Platform Registry")),
    );

  if (existingInstance.length === 0) {
    return yield* new InstanceNotFound({
      instanceId: validInstanceId,
      message: `No Instance found for ID ${validInstanceId}`,
    });
  }

  const [controlRow] = yield* registry
    .select({
      ipPool: instanceSendingControls.ipPool,
      sendingState: instanceSendingControls.sendingState,
      demotedToProbation: instanceSendingControls.demotedToProbation,
      pauseTriggers: instanceSendingControls.pauseTriggers,
      pausedAt: instanceSendingControls.pausedAt,
      probationStartedAt: instanceSendingControls.probationStartedAt,
      autoPauseCount: instanceSendingControls.autoPauseCount,
      updatedAt: instanceSendingControls.updatedAt,
    })
    .from(instanceSendingControls)
    .where(eq(instanceSendingControls.instanceId, validInstanceId))
    .limit(1)
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(controlRowsSchema)),
      Effect.mapError(queryFailed("Could not read Instance sending controls")),
    );

  const [windowRow] = yield* registry
    .select({
      accepted24h: sql<number>`count(*) FILTER (WHERE ${sendingReputationEvents.eventKind} = 'accepted_external' AND ${sendingReputationEvents.occurredAt} >= now() - interval '24 hours')::integer`,
      bounces24h: sql<number>`count(*) FILTER (WHERE ${sendingReputationEvents.eventKind} = 'hard_bounce' AND ${sendingReputationEvents.occurredAt} >= now() - interval '24 hours')::integer`,
      complaints24h: sql<number>`count(*) FILTER (WHERE ${sendingReputationEvents.eventKind} = 'spam_complaint' AND ${sendingReputationEvents.occurredAt} >= now() - interval '24 hours')::integer`,
      accepted7d: sql<number>`count(*) FILTER (WHERE ${sendingReputationEvents.eventKind} = 'accepted_external' AND ${sendingReputationEvents.occurredAt} >= now() - interval '7 days')::integer`,
      bounces7d: sql<number>`count(*) FILTER (WHERE ${sendingReputationEvents.eventKind} = 'hard_bounce' AND ${sendingReputationEvents.occurredAt} >= now() - interval '7 days')::integer`,
      complaints7d: sql<number>`count(*) FILTER (WHERE ${sendingReputationEvents.eventKind} = 'spam_complaint' AND ${sendingReputationEvents.occurredAt} >= now() - interval '7 days')::integer`,
    })
    .from(sendingReputationEvents)
    .where(
      and(
        eq(sendingReputationEvents.instanceId, validInstanceId),
        sql`${sendingReputationEvents.occurredAt} >= now() - interval '7 days'`,
      ),
    )
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(rollingWindowRowsSchema)),
      Effect.mapError(queryFailed("Could not aggregate sending reputation events")),
    );

  const [suppressionCountRow] = yield* registry
    .select({ total: sql<number>`count(*)::integer` })
    .from(sendingSuppressions)
    .where(eq(sendingSuppressions.instanceId, validInstanceId))
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(countRowsSchema)),
      Effect.mapError(queryFailed("Could not count sending suppressions")),
    );

  const notifications = yield* listReputationNotifications(validInstanceId, {
    limit: RECENT_NOTIFICATIONS_LIMIT,
  });

  const control: InstanceControlState = controlRow ?? defaultInstanceControlState();
  const window24h = computeWindowMetrics({
    acceptedExternal: windowRow?.accepted24h ?? 0,
    hardBounces: windowRow?.bounces24h ?? 0,
    spamComplaints: windowRow?.complaints24h ?? 0,
  });
  const window7d = computeWindowMetrics({
    acceptedExternal: windowRow?.accepted7d ?? 0,
    hardBounces: windowRow?.bounces7d ?? 0,
    spamComplaints: windowRow?.complaints7d ?? 0,
  });

  const status: InstanceReputationStatus = {
    instanceId: validInstanceId,
    ...control,
    window24h,
    window7d,
    suppressionCount: suppressionCountRow?.total ?? 0,
    notifications,
  };
  return status;
});

/** Lists reputation notifications for an Instance, ordered newest first. */
export const listReputationNotifications = Effect.fn("listReputationNotifications")(function* (
  instanceId: string,
  options?: ListReputationNotificationsOptions,
) {
  const validInstanceId = yield* parseUuid(instanceId, "instance ID");
  const limit = yield* parseLimit(
    options?.limit,
    DEFAULT_NOTIFICATIONS_LIMIT,
    MAX_NOTIFICATIONS_LIMIT,
  );
  const registry = yield* Registry;

  const filter = options?.undeliveredOnly
    ? and(
        eq(reputationNotifications.instanceId, validInstanceId),
        isNull(reputationNotifications.deliveredAt),
      )
    : eq(reputationNotifications.instanceId, validInstanceId);

  const rows: readonly ReputationNotification[] = yield* registry
    .select({
      id: reputationNotifications.id,
      instanceId: reputationNotifications.instanceId,
      kind: reputationNotifications.kind,
      triggers: reputationNotifications.triggers,
      guidance: reputationNotifications.guidance,
      createdAt: reputationNotifications.createdAt,
      deliveredAt: reputationNotifications.deliveredAt,
    })
    .from(reputationNotifications)
    .where(filter)
    .orderBy(desc(reputationNotifications.createdAt), desc(reputationNotifications.id))
    .limit(limit)
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(notificationRowsSchema)),
      Effect.mapError(queryFailed("Could not list reputation notifications")),
    );

  return rows;
});

/** Marks an Instance’s reputation notification delivered idempotently by setting `delivered_at = coalesce(delivered_at, now())`. */
export const markReputationNotificationDelivered = Effect.fn("markReputationNotificationDelivered")(
  function* (instanceId: string, notificationId: string) {
    const validInstanceId = yield* parseUuid(instanceId, "instance ID");
    const validNotificationId = yield* parseUuid(notificationId, "notification ID");
    const registry = yield* Registry;

    const [updated] = yield* registry
      .update(reputationNotifications)
      .set({
        deliveredAt: sql`coalesce(${reputationNotifications.deliveredAt}, now())`,
      })
      .where(
        and(
          eq(reputationNotifications.instanceId, validInstanceId),
          eq(reputationNotifications.id, validNotificationId),
        ),
      )
      .returning({
        id: reputationNotifications.id,
        instanceId: reputationNotifications.instanceId,
        kind: reputationNotifications.kind,
        triggers: reputationNotifications.triggers,
        guidance: reputationNotifications.guidance,
        createdAt: reputationNotifications.createdAt,
        deliveredAt: reputationNotifications.deliveredAt,
      })
      .pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(notificationRowsSchema)),
        Effect.mapError(queryFailed("Could not mark reputation notification as delivered")),
      );

    if (!updated) {
      return yield* new NotificationNotFound({
        notificationId: validNotificationId,
        message: `No reputation notification found for ID ${validNotificationId}`,
      });
    }

    const notification: ReputationNotification = updated;
    return notification;
  },
);

/** Lists suppressed recipient addresses for an Instance, ordered newest first. */
export const listSendingSuppressions = Effect.fn("listSendingSuppressions")(function* (
  instanceId: string,
  limit?: number,
) {
  const validInstanceId = yield* parseUuid(instanceId, "instance ID");
  const effectiveLimit = yield* parseLimit(
    limit,
    DEFAULT_SUPPRESSIONS_LIMIT,
    MAX_SUPPRESSIONS_LIMIT,
  );
  const registry = yield* Registry;

  const rows: readonly SendingSuppression[] = yield* registry
    .select({
      instanceId: sendingSuppressions.instanceId,
      recipientAddress: sendingSuppressions.recipientAddress,
      reason: sendingSuppressions.reason,
      createdAt: sendingSuppressions.createdAt,
    })
    .from(sendingSuppressions)
    .where(eq(sendingSuppressions.instanceId, validInstanceId))
    .orderBy(desc(sendingSuppressions.createdAt), sendingSuppressions.recipientAddress)
    .limit(effectiveLimit)
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(suppressionRowsSchema)),
      Effect.mapError(queryFailed("Could not list sending suppressions")),
    );

  return rows;
});

/** Removes a suppressed recipient address for an Instance after lowercasing the address. */
export const removeSendingSuppression = Effect.fn("removeSendingSuppression")(function* (
  instanceId: string,
  recipientAddress: string,
) {
  const validInstanceId = yield* parseUuid(instanceId, "instance ID");
  const normalizedAddress = normalizeRecipientAddress(recipientAddress);
  if (normalizedAddress.length === 0) {
    return yield* new ReputationInvalidInput({
      message: "Recipient address must not be empty",
    });
  }
  const registry = yield* Registry;

  const deleted = yield* registry
    .delete(sendingSuppressions)
    .where(
      and(
        eq(sendingSuppressions.instanceId, validInstanceId),
        eq(sendingSuppressions.recipientAddress, normalizedAddress),
      ),
    )
    .returning({ recipientAddress: sendingSuppressions.recipientAddress })
    .pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Array(Schema.Struct({ recipientAddress: Schema.String })),
        ),
      ),
      Effect.mapError(queryFailed("Could not remove sending suppression")),
    );

  const result: RemoveSendingSuppressionResult = {
    instanceId: validInstanceId,
    recipientAddress: normalizedAddress,
    removed: deleted.length > 0,
  };
  return result;
});

/**
 * Explicitly resumes outbound sending for a `paused` or `throttled` Instance.
 *
 * Runs in one transaction: verifies the Instance exists and is paused or throttled, clears
 * `paused_at` and `pause_triggers`, applies the resume plan, and inserts a `sending_resumed` notification.
 */
export const resumeInstanceSending = Effect.fn("resumeInstanceSending")(function* (
  instanceId: string,
) {
  const validInstanceId = yield* parseUuid(instanceId, "instance ID");
  const registry = yield* Registry;

  return yield* registry
    .transaction((transaction) =>
      Effect.gen(function* () {
        const existingInstance = yield* transaction
          .select({ id: instances.id })
          .from(instances)
          .where(eq(instances.id, validInstanceId))
          .limit(1)
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(instanceIdRowsSchema)));

        if (existingInstance.length === 0) {
          return yield* new InstanceNotFound({
            instanceId: validInstanceId,
            message: `No Instance found for ID ${validInstanceId}`,
          });
        }

        const [controlRow] = yield* transaction
          .select({
            ipPool: instanceSendingControls.ipPool,
            sendingState: instanceSendingControls.sendingState,
            demotedToProbation: instanceSendingControls.demotedToProbation,
            pauseTriggers: instanceSendingControls.pauseTriggers,
            pausedAt: instanceSendingControls.pausedAt,
            probationStartedAt: instanceSendingControls.probationStartedAt,
            autoPauseCount: instanceSendingControls.autoPauseCount,
            updatedAt: instanceSendingControls.updatedAt,
          })
          .from(instanceSendingControls)
          .where(eq(instanceSendingControls.instanceId, validInstanceId))
          .for("update")
          .limit(1)
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(controlRowsSchema)));

        const currentControl = controlRow ?? defaultInstanceControlState();
        const plan = planSendingResume(currentControl);
        if (!plan.allowed) {
          return yield* new InstanceSendingNotPaused({
            instanceId: validInstanceId,
            sendingState: plan.currentState,
            message: `Instance ${validInstanceId} is currently ${plan.currentState} and does not need resuming`,
          });
        }

        yield* transaction
          .update(instanceSendingControls)
          .set({
            sendingState: plan.nextState,
            ipPool: plan.nextIpPool,
            demotedToProbation: plan.nextDemotedToProbation,
            ...(plan.nextIpPool !== currentControl.ipPool
              ? { probationStartedAt: sql`now()` }
              : {}),
            pausedAt: null,
            pauseTriggers: [],
            updatedAt: sql`now()`,
          })
          .where(eq(instanceSendingControls.instanceId, validInstanceId));

        const [insertedNotification] = yield* transaction
          .insert(reputationNotifications)
          .values({
            instanceId: validInstanceId,
            kind: "sending_resumed",
            triggers: [],
            guidance: plan.guidance,
          })
          .returning({ id: reputationNotifications.id })
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(instanceIdRowsSchema)));

        if (!insertedNotification) {
          return yield* new ReputationQueryFailed({
            message: "Could not record sending_resumed reputation notification",
            cause: "missing returning row",
          });
        }

        const result: ResumeInstanceSendingResult = {
          instanceId: validInstanceId,
          previousState: plan.previousState,
          sendingState: plan.nextState,
          ipPool: plan.nextIpPool,
          demotedToProbation: plan.nextDemotedToProbation,
          notificationId: insertedNotification.id,
          guidance: plan.guidance,
        };
        return result;
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof InstanceNotFound ||
        cause instanceof InstanceSendingNotPaused ||
        cause instanceof ReputationQueryFailed
          ? cause
          : new ReputationQueryFailed({
              message: "Could not resume Instance sending in the Platform Registry",
              cause,
            }),
      ),
    );
});
