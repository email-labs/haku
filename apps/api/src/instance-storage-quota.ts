/**
 * Changes an Instance's Storage Quota settings for Users and Haku Cloud billing.
 *
 * Both write to the Platform Registry only through here. While billing manages the Instance limit,
 * Users can change only the Mail Account default.
 */

import { NotFound } from "@haku/contract/problems";
import { BillingManaged, type instanceStorageQuotaUpdate } from "@haku/contract/storage-quotas";
import type { InstanceId } from "@haku/id";
import { and, eq, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import { readInstanceWhere } from "./caller";
import { Registry } from "./database";
import { instances } from "./schema";

type UserChange = typeof instanceStorageQuotaUpdate.Type;

const toBytes = (limitBytes: string | null) => (limitBytes === null ? null : BigInt(limitBytes));

/**
 * Refuses a User's change early, before the work that precedes writing it.
 *
 * Fails with `NotFound` unless `ownership` holds for the Instance, or with `BillingManaged` when
 * the change sets a limit that billing manages. Billing can still take over afterwards, so
 * `applyUserStorageQuotaChange` decides.
 */
export const checkUserStorageQuotaChange = Effect.fn("checkUserStorageQuotaChange")(function* (
  instanceId: InstanceId,
  { limitBytes }: UserChange,
  ownership: SQL,
) {
  const current = yield* readInstanceWhere(instanceId, ownership);
  if (limitBytes !== undefined && current.storageLimitBillingManaged) {
    return yield* new BillingManaged();
  }
});

/**
 * Writes a User's change, leaving omitted settings alone, and returns the Instance.
 *
 * The write itself checks who manages the limit, so the change applies whole or fails as
 * `checkUserStorageQuotaChange` does. It must name at least one setting.
 */
export const applyUserStorageQuotaChange = Effect.fn("applyUserStorageQuotaChange")(function* (
  instanceId: InstanceId,
  change: UserChange,
  ownership: SQL,
) {
  const registry = yield* Registry;
  const { limitBytes, mailAccountDefaultBytes } = change;
  const [updated] = yield* registry
    .update(instances)
    .set({
      ...(limitBytes === undefined ? {} : { storageLimitBytes: toBytes(limitBytes) }),
      ...(mailAccountDefaultBytes === undefined
        ? {}
        : { mailAccountStorageDefaultBytes: toBytes(mailAccountDefaultBytes) }),
    })
    .where(
      and(
        eq(instances.id, instanceId),
        ownership,
        limitBytes === undefined ? undefined : eq(instances.storageLimitBillingManaged, false),
      ),
    )
    .returning();
  if (updated === undefined) {
    yield* checkUserStorageQuotaChange(instanceId, change, ownership);
    // Billing managed the limit when the write ran and has released it since.
    return yield* new BillingManaged();
  }
  return updated;
});

const applyBillingChange = Effect.fn("applyBillingStorageQuotaChange")(function* (
  instanceId: InstanceId,
  settings: Partial<
    Pick<typeof instances.$inferInsert, "storageLimitBytes" | "storageLimitBillingManaged">
  >,
) {
  const registry = yield* Registry;
  const [updated] = yield* registry
    .update(instances)
    .set(settings)
    .where(eq(instances.id, instanceId))
    .returning({ id: instances.id });
  if (updated === undefined) {
    return yield* new NotFound();
  }
});

/**
 * Sets the plan's Instance limit, where null is unlimited, and makes it billing-managed.
 *
 * Fails with `NotFound` for an unknown Instance.
 */
export const setPlanLimit = (instanceId: InstanceId, limitBytes: string | null) =>
  applyBillingChange(instanceId, {
    storageLimitBytes: toBytes(limitBytes),
    storageLimitBillingManaged: true,
  });

/**
 * Lets Users change the Instance limit again, and keeps its value.
 *
 * Fails with `NotFound` for an unknown Instance.
 */
export const releasePlanLimit = (instanceId: InstanceId) =>
  applyBillingChange(instanceId, { storageLimitBillingManaged: false });
