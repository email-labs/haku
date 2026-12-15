/** Promise client for Storage Quota administration. */

import { Effect, Redacted } from "effect";

import { storageQuotaEffects } from "./storage-quotas-effect";

export { BillingManaged } from "./storage-quotas-contract";

/** Creates a client for an administrator's Storage Quota management endpoint. */
export function storageQuotaClient(origin: URL, token: string) {
  const client = storageQuotaEffects(origin, Redacted.make(token));

  return {
    /** Reports Instance usage, the Instance limit and the Mail Account default. */
    readInstance: (instanceId: string) => Effect.runPromise(client.readInstance(instanceId)),
    /** Updates the supplied Instance settings. Null clears a limit. */
    updateInstance: (instanceId: string, settings: Parameters<typeof client.updateInstance>[1]) =>
      Effect.runPromise(client.updateInstance(instanceId, settings)),
    /** Reports Mail Account usage, its override and its effective limit. */
    readMailAccount: (instanceId: string, address: string) =>
      Effect.runPromise(client.readMailAccount(instanceId, address)),
    /** Sets a Mail Account override. Null restores the Instance default. */
    updateMailAccount: (instanceId: string, address: string, limitBytes: string | null) =>
      Effect.runPromise(client.updateMailAccount(instanceId, address, limitBytes)),
  };
}
