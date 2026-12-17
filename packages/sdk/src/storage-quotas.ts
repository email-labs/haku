/** Promise client for Storage Quota administration. Its errors are in `./errors`. */

import type {
  instanceStorageQuota,
  instanceStorageQuotaUpdate,
  mailAccountStorageQuota,
} from "@haku/contract/storage-quotas";
import { Effect, Redacted } from "effect";

import { promiseClient } from "./promise-client";
import { storageQuotaEffects } from "./storage-quotas-effect";

/** Settings of an Instance, each a byte count as a decimal string, or null for unlimited. */
export type InstanceStorageQuotaSettings = typeof instanceStorageQuotaUpdate.Type;

/** An Instance's storage usage and limits. */
export type InstanceStorageQuota = typeof instanceStorageQuota.Type;

/** A Mail Account's storage usage, override and effective limit. */
export type MailAccountStorageQuota = typeof mailAccountStorageQuota.Type;

/** Creates a client for an administrator's Storage Quota management endpoint. */
export function storageQuotaClient(origin: URL, token: string) {
  return promiseClient(Effect.runSync(storageQuotaEffects(origin, Redacted.make(token))));
}
