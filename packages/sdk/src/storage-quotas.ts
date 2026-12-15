/** Promise client for Storage Quota administration. Its errors are in `./errors`. */

import { Redacted } from "effect";

import { runAsPromise } from "./errors";
import { storageQuotaEffects } from "./storage-quotas-effect";

/** Settings of an Instance, each a byte count as a decimal string, or null for unlimited. */
export interface InstanceStorageQuotaSettings {
  limitBytes?: string | null;
  mailAccountDefaultBytes?: string | null;
}

/** An Instance's storage usage and limits. */
export interface InstanceStorageQuota {
  limitBytes: string | null;
  mailAccountDefaultBytes: string | null;
  usageBytes: string;
  billingManaged: boolean;
}

/** A Mail Account's storage usage, override and effective limit. */
export interface MailAccountStorageQuota {
  limitBytes: string | null;
  effectiveLimitBytes: string | null;
  usageBytes: string;
}

/** Confirmation that a settings update was committed. */
export interface StorageQuotaUpdated {
  updated: true;
}

/** Creates a client for an administrator's Storage Quota management endpoint. */
export function storageQuotaClient(origin: URL, token: string) {
  const client = storageQuotaEffects(origin, Redacted.make(token));

  return {
    /** Reports Instance usage, the Instance limit and the Mail Account default. */
    readInstance: (instanceId: string): Promise<InstanceStorageQuota> =>
      runAsPromise(client.readInstance(instanceId)),
    /** Updates the supplied Instance settings. Null clears a limit. */
    updateInstance: (
      instanceId: string,
      settings: InstanceStorageQuotaSettings,
    ): Promise<StorageQuotaUpdated> => runAsPromise(client.updateInstance(instanceId, settings)),
    /** Reports Mail Account usage, its override and its effective limit. */
    readMailAccount: (instanceId: string, address: string): Promise<MailAccountStorageQuota> =>
      runAsPromise(client.readMailAccount(instanceId, address)),
    /** Sets a Mail Account override. Null restores the Instance default. */
    updateMailAccount: (
      instanceId: string,
      address: string,
      limitBytes: string | null,
    ): Promise<StorageQuotaUpdated> =>
      runAsPromise(client.updateMailAccount(instanceId, address, limitBytes)),
  };
}
