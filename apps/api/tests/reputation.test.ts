import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Effect, Redacted, Schema } from "effect";

import { registryLayer } from "../src/database";
import {
  InstanceNotFound,
  InstanceSendingNotPaused,
  NotificationNotFound,
  ReputationTriggerSchema,
  SENDING_RESUMED_GUIDANCE,
  computeRateBps,
  computeWindowMetrics,
  defaultInstanceControlState,
  formatRateBps,
  getInstanceReputationStatus,
  listReputationNotifications,
  listSendingSuppressions,
  markReputationNotificationDelivered,
  normalizeRecipientAddress,
  planSendingResume,
  removeSendingSuppression,
  resumeInstanceSending,
} from "../src/reputation";

describe("reputation pure helpers", () => {
  test("computeRateBps computes integer basis points with floor truncation", () => {
    expect(computeRateBps(0, 0)).toBe(0);
    expect(computeRateBps(5, 0)).toBe(0);
    expect(computeRateBps(0, 100)).toBe(0);
    expect(computeRateBps(-1, 100)).toBe(0);
    expect(computeRateBps(2, 2_500)).toBe(8); // 0.08%
    expect(computeRateBps(3, 100)).toBe(300); // 3.00%
    expect(computeRateBps(1, 3)).toBe(3_333); // floor(33.3333%)
    expect(computeRateBps(100, 100)).toBe(10_000); // 100.00%
  });

  test("formatRateBps formats basis points as two-decimal percentages", () => {
    expect(formatRateBps(0)).toBe("0.00%");
    expect(formatRateBps(8)).toBe("0.08%");
    expect(formatRateBps(30)).toBe("0.30%");
    expect(formatRateBps(300)).toBe("3.00%");
    expect(formatRateBps(10_000)).toBe("100.00%");
    expect(formatRateBps(-15)).toBe("0.00%");
  });

  test("computeWindowMetrics uses terminal attempts for bounces and accepted for complaints", () => {
    const metrics = computeWindowMetrics({
      acceptedExternal: 950,
      hardBounces: 50,
      spamComplaints: 2,
    });
    expect(metrics).toEqual({
      acceptedExternal: 950,
      hardBounces: 50,
      spamComplaints: 2,
      terminalExternalAttempts: 1_000,
      hardBounceRateBps: 500, // 50 / 1000 = 5.00%
      complaintRateBps: 21, // floor(2 * 10000 / 950) = 21 bps (0.21%)
    });

    expect(
      computeWindowMetrics({
        acceptedExternal: 0,
        hardBounces: 0,
        spamComplaints: 0,
      }),
    ).toEqual({
      acceptedExternal: 0,
      hardBounces: 0,
      spamComplaints: 0,
      terminalExternalAttempts: 0,
      hardBounceRateBps: 0,
      complaintRateBps: 0,
    });
  });

  test("normalizeRecipientAddress trims and lowercases addresses", () => {
    expect(normalizeRecipientAddress("  Alice.Example@Domain.TEST  ")).toBe(
      "alice.example@domain.test",
    );
  });

  test("defaultInstanceControlState defaults to probation_stage_1 and healthy", () => {
    expect(defaultInstanceControlState()).toEqual({
      ipPool: "probation_stage_1",
      sendingState: "healthy",
      demotedToProbation: false,
      pauseTriggers: [],
      pausedAt: null,
      probationStartedAt: null,
      autoPauseCount: 0,
      updatedAt: null,
    });
  });

  test("planSendingResume requires a pause or throttle and returns paused standard sending to probation", () => {
    expect(
      planSendingResume({
        sendingState: "healthy",
        ipPool: "standard",
        demotedToProbation: false,
      }),
    ).toEqual({ allowed: false, currentState: "healthy" });

    expect(
      planSendingResume({
        sendingState: "warning",
        ipPool: "standard",
        demotedToProbation: false,
      }),
    ).toEqual({ allowed: false, currentState: "warning" });

    expect(
      planSendingResume({
        sendingState: "paused",
        ipPool: "standard",
        demotedToProbation: false,
      }),
    ).toEqual({
      allowed: true,
      previousState: "paused",
      nextState: "healthy",
      nextIpPool: "probation_stage_2",
      nextDemotedToProbation: true,
      guidance: SENDING_RESUMED_GUIDANCE,
    });

    expect(
      planSendingResume({
        sendingState: "throttled",
        ipPool: "standard",
        demotedToProbation: true,
      }),
    ).toEqual({
      allowed: true,
      previousState: "throttled",
      nextState: "healthy",
      nextIpPool: "probation_stage_2",
      nextDemotedToProbation: true,
      guidance: SENDING_RESUMED_GUIDANCE,
    });
  });

  test("ReputationTriggerSchema decodes all worker trigger variants", async () => {
    const triggers = [
      {
        kind: "complaint_rate",
        window: "rolling24_hours",
        rate: 30,
        complaints: 3,
        accepted: 1_000,
      },
      {
        kind: "hard_bounce_rate",
        window: "rolling7_days",
        rate: 500,
        hard_bounces: 50,
        attempts: 1_000,
      },
      {
        kind: "hourly_bounce_spike",
        hard_bounces: 25,
        attempts: 100,
      },
      {
        kind: "low_volume_complaint_burst",
        complaints: 3,
        accepted: 50,
      },
    ];
    const decoded = await Effect.runPromise(
      Schema.decodeUnknownEffect(Schema.Array(ReputationTriggerSchema))(triggers),
    );
    expect(decoded).toEqual(triggers);
  });
});

const registryUrl = process.env.HAKU_REGISTRY_URL;

describe.skipIf(!registryUrl)("reputation registry operations", () => {
  const url = registryUrl ?? "";
  const freshInstance = crypto.randomUUID();
  const pausedInstance = crypto.randomUUID();
  const initialNotification = crypto.randomUUID();
  const layer = registryLayer(Redacted.make(url));

  const sql = (query: string) => {
    const result = Bun.spawnSync(["psql", url, "-v", "ON_ERROR_STOP=1", "-c", query]);
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.toString());
    }
  };

  beforeAll(() => {
    sql(`
      INSERT INTO instances (id) VALUES ('${freshInstance}'), ('${pausedInstance}');
      INSERT INTO instance_sending_controls (
        instance_id, ip_pool, sending_state, demoted_to_probation, pause_triggers, auto_pause_count, paused_at
      ) VALUES (
        '${pausedInstance}',
        'probation_stage_2',
        'paused',
        true,
        '[{"kind":"hard_bounce_rate","window":"rolling24_hours","rate":1000,"hard_bounces":10,"attempts":100}]'::jsonb,
        1,
        now() - interval '10 minutes'
      );
      INSERT INTO sending_reputation_events (instance_id, event_kind, occurred_at) VALUES
        ('${pausedInstance}', 'accepted_external', now() - interval '2 hours'),
        ('${pausedInstance}', 'accepted_external', now() - interval '2 hours'),
        ('${pausedInstance}', 'accepted_external', now() - interval '2 hours'),
        ('${pausedInstance}', 'hard_bounce', now() - interval '1 hour'),
        ('${pausedInstance}', 'spam_complaint', now() - interval '3 days'),
        ('${pausedInstance}', 'accepted_external', now() - interval '3 days');
      INSERT INTO sending_suppressions (instance_id, recipient_address, reason) VALUES
        ('${pausedInstance}', 'bounced@example.test', 'hard_bounce'),
        ('${pausedInstance}', 'complained@example.test', 'spam_complaint');
      INSERT INTO reputation_notifications (id, instance_id, kind, triggers, guidance) VALUES
        ('${initialNotification}', '${pausedInstance}', 'sending_paused', '[]'::jsonb, 'Paused due to bounces.');
    `);
  });

  afterAll(() => {
    sql(`
      DELETE FROM reputation_notifications WHERE instance_id IN ('${freshInstance}', '${pausedInstance}');
      DELETE FROM sending_suppressions WHERE instance_id IN ('${freshInstance}', '${pausedInstance}');
      DELETE FROM sending_reputation_events WHERE instance_id IN ('${freshInstance}', '${pausedInstance}');
      DELETE FROM instance_sending_controls WHERE instance_id IN ('${freshInstance}', '${pausedInstance}');
      DELETE FROM instances WHERE id IN ('${freshInstance}', '${pausedInstance}');
    `);
  });

  test("getInstanceReputationStatus defaults cleanly when no control row exists", async () => {
    const status = await Effect.runPromise(
      getInstanceReputationStatus(freshInstance).pipe(Effect.provide(layer)),
    );
    expect(status).toMatchObject({
      instanceId: freshInstance,
      ipPool: "probation_stage_1",
      sendingState: "healthy",
      demotedToProbation: false,
      pauseTriggers: [],
      pausedAt: null,
      probationStartedAt: null,
      autoPauseCount: 0,
      updatedAt: null,
      suppressionCount: 0,
      notifications: [],
    });
  });

  test("getInstanceReputationStatus aggregates rolling windows, suppressions and notifications", async () => {
    const status = await Effect.runPromise(
      getInstanceReputationStatus(pausedInstance).pipe(Effect.provide(layer)),
    );
    expect(status.ipPool).toBe("probation_stage_2");
    expect(status.sendingState).toBe("paused");
    expect(status.demotedToProbation).toBe(true);
    expect(status.autoPauseCount).toBe(1);
    expect(status.suppressionCount).toBe(2);
    expect(status.window24h).toEqual({
      acceptedExternal: 3,
      hardBounces: 1,
      spamComplaints: 0,
      terminalExternalAttempts: 4,
      hardBounceRateBps: 2_500,
      complaintRateBps: 0,
    });
    expect(status.window7d).toEqual({
      acceptedExternal: 4,
      hardBounces: 1,
      spamComplaints: 1,
      terminalExternalAttempts: 5,
      hardBounceRateBps: 2_000,
      complaintRateBps: 2_500,
    });
    expect(status.notifications[0]?.id).toBe(initialNotification);
  });

  test("reputation notifications list and idempotent delivery acknowledgement", async () => {
    const undeliveredBefore = await Effect.runPromise(
      listReputationNotifications(pausedInstance, { undeliveredOnly: true }).pipe(
        Effect.provide(layer),
      ),
    );
    expect(undeliveredBefore.some((item) => item.id === initialNotification)).toBe(true);

    const wrongInstance = await Effect.runPromise(
      Effect.result(
        markReputationNotificationDelivered(freshInstance, initialNotification).pipe(
          Effect.provide(layer),
        ),
      ),
    );
    expect(wrongInstance._tag).toBe("Failure");
    if (wrongInstance._tag === "Failure") {
      expect(wrongInstance.failure).toBeInstanceOf(NotificationNotFound);
    }
    const stillUndelivered = await Effect.runPromise(
      listReputationNotifications(pausedInstance, { undeliveredOnly: true }).pipe(
        Effect.provide(layer),
      ),
    );
    expect(stillUndelivered.some((item) => item.id === initialNotification)).toBe(true);

    const firstAck = await Effect.runPromise(
      markReputationNotificationDelivered(pausedInstance, initialNotification).pipe(
        Effect.provide(layer),
      ),
    );
    expect(firstAck.deliveredAt).toBeInstanceOf(Date);

    const secondAck = await Effect.runPromise(
      markReputationNotificationDelivered(pausedInstance, initialNotification).pipe(
        Effect.provide(layer),
      ),
    );
    expect(secondAck.deliveredAt?.getTime()).toBe(firstAck.deliveredAt?.getTime());

    const undeliveredAfter = await Effect.runPromise(
      listReputationNotifications(pausedInstance, { undeliveredOnly: true }).pipe(
        Effect.provide(layer),
      ),
    );
    expect(undeliveredAfter.some((item) => item.id === initialNotification)).toBe(false);

    const missingResult = await Effect.runPromise(
      Effect.result(
        markReputationNotificationDelivered(pausedInstance, crypto.randomUUID()).pipe(
          Effect.provide(layer),
        ),
      ),
    );
    expect(missingResult._tag).toBe("Failure");
    if (missingResult._tag === "Failure") {
      expect(missingResult.failure).toBeInstanceOf(NotificationNotFound);
    }
  });

  test("sending suppressions list and case-insensitive removal", async () => {
    const before = await Effect.runPromise(
      listSendingSuppressions(pausedInstance).pipe(Effect.provide(layer)),
    );
    expect(before.length).toBe(2);

    const removed = await Effect.runPromise(
      removeSendingSuppression(pausedInstance, "  BOUNCED@Example.TEST ").pipe(
        Effect.provide(layer),
      ),
    );
    expect(removed).toEqual({
      instanceId: pausedInstance,
      recipientAddress: "bounced@example.test",
      removed: true,
    });

    const repeatRemove = await Effect.runPromise(
      removeSendingSuppression(pausedInstance, "bounced@example.test").pipe(Effect.provide(layer)),
    );
    expect(repeatRemove.removed).toBe(false);
  });

  test("resumeInstanceSending transitions paused to healthy, emits notification, and rejects healthy/missing instances", async () => {
    const resumed = await Effect.runPromise(
      resumeInstanceSending(pausedInstance).pipe(Effect.provide(layer)),
    );
    expect(resumed).toMatchObject({
      instanceId: pausedInstance,
      previousState: "paused",
      sendingState: "healthy",
      ipPool: "probation_stage_2",
      demotedToProbation: true,
      guidance: SENDING_RESUMED_GUIDANCE,
    });

    const statusAfter = await Effect.runPromise(
      getInstanceReputationStatus(pausedInstance).pipe(Effect.provide(layer)),
    );
    expect(statusAfter.sendingState).toBe("healthy");
    expect(statusAfter.pausedAt).toBeNull();
    expect(statusAfter.pauseTriggers).toEqual([]);
    expect(statusAfter.ipPool).toBe("probation_stage_2");
    expect(statusAfter.notifications[0]?.kind).toBe("sending_resumed");

    const alreadyHealthy = await Effect.runPromise(
      Effect.result(resumeInstanceSending(pausedInstance).pipe(Effect.provide(layer))),
    );
    expect(alreadyHealthy._tag).toBe("Failure");
    if (alreadyHealthy._tag === "Failure") {
      expect(alreadyHealthy.failure).toBeInstanceOf(InstanceSendingNotPaused);
    }

    const missing = await Effect.runPromise(
      Effect.result(resumeInstanceSending(crypto.randomUUID()).pipe(Effect.provide(layer))),
    );
    expect(missing._tag).toBe("Failure");
    if (missing._tag === "Failure") {
      expect(missing.failure).toBeInstanceOf(InstanceNotFound);
    }
  });
});
