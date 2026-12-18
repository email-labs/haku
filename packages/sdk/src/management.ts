/** Promise client for the management API. Its errors are in `./errors`. */

import type { organization } from "@haku/contract/organizations";
import type {
  instanceStorageQuota,
  instanceStorageQuotaUpdate,
  mailAccountStorageQuota,
} from "@haku/contract/storage-quotas";
import { Effect, Redacted } from "effect";

import { managementEffects } from "./management-effect";
import { promiseClient } from "./promise-client";

/** An Organization the caller owns. */
export type Organization = typeof organization.Type;

/** Settings of an Instance, each a byte count as a decimal string, or null for unlimited. */
export type InstanceStorageQuotaSettings = typeof instanceStorageQuotaUpdate.Type;

/** An Instance's storage usage and limits. */
export type InstanceStorageQuota = typeof instanceStorageQuota.Type;

/** A Mail Account's storage usage, override and effective limit. */
export type MailAccountStorageQuota = typeof mailAccountStorageQuota.Type;

/**
 * Creates a client for every management API resource. The token is an API Key, except for Storage
 * Quotas, which still take the deployment secret.
 */
export function managementClient(origin: URL, token: string) {
  return promiseClient(Effect.runSync(managementEffects(origin, Redacted.make(token))));
}
