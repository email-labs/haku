/** Promise client for the management API. Its errors are in `./errors`. */

import type { domain, primaryDomain, requiredRecord } from "@haku/contract/domains";
import type { instance, instanceDetails } from "@haku/contract/instances";
import type {
  mailAccount,
  mailAccountCreated,
  mailAccountPasswordReset,
} from "@haku/contract/mail-accounts";
import type { organization } from "@haku/contract/organizations";
import type { setupAnswers } from "@haku/contract/setup";
import type { signInLinkUser } from "@haku/contract/sign-in-links";
import type { signInMethod, status } from "@haku/contract/status";
import type {
  instanceStorageQuota,
  instanceStorageQuotaUpdate,
  mailAccountStorageQuota,
} from "@haku/contract/storage-quotas";
import { Effect, Redacted } from "effect";

import { managementEffects, managementSessionEffects } from "./management-effect";
import { promiseClient } from "./promise-client";

/** An Organization the caller owns. */
export type Organization = typeof organization.Type;

/** Summary of an Instance's Primary Domain. */
export type PrimaryDomain = typeof primaryDomain.Type;

/** An Instance listed under its Organization, named by its Primary Domain. */
export type Instance = typeof instance.Type;

/** An Instance with its Primary Domain and current Storage Quota usage and limits. */
export type InstanceDetails = typeof instanceDetails.Type;

/** A Required Record of a Domain and its latest Record Check. */
export type RequiredRecord = typeof requiredRecord.Type;

/** A Domain connected to an Instance, with its Required Records. */
export type Domain = typeof domain.Type;

/** A Mail Account in an Instance, with its status and Storage Quota usage and limits. */
export type MailAccount = typeof mailAccount.Type;

/** A newly created Mail Account with its generated initial password, returned once. */
export type MailAccountCreated = typeof mailAccountCreated.Type;

/** A newly generated Mail Account password, returned once after a reset. */
export type MailAccountPasswordReset = typeof mailAccountPasswordReset.Type;

/** Settings of an Instance, each a byte count as a decimal string, or null for unlimited. */
export type InstanceStorageQuotaSettings = typeof instanceStorageQuotaUpdate.Type;

/** An Instance's storage usage and limits. */
export type InstanceStorageQuota = typeof instanceStorageQuota.Type;

/** A Mail Account's storage usage, override and effective limit. */
export type MailAccountStorageQuota = typeof mailAccountStorageQuota.Type;

/** Whether setup is complete and which sign-in methods are on. */
export type DeploymentStatus = typeof status.Type;

/** A way to sign in that a deployment can turn on. */
export type SignInMethod = typeof signInMethod.Type;

/** What first-run setup asks for. */
export type SetupAnswers = typeof setupAnswers.Type;

/** The User a Sign-in Link signs in. */
export type SignInLinkUser = typeof signInLinkUser.Type;

/** Creates a client for every management API resource, authenticated with an API Key. */
export function managementClient(origin: URL, token: string) {
  return promiseClient(Effect.runSync(managementEffects(origin, Redacted.make(token))));
}

/**
 * Creates the same client in session mode, for a page the API itself serves: the browser sends its
 * session cookie, and no key is needed. Without a session, only `status`, `setup` and
 * `signInLinks` answer.
 */
export function managementSessionClient(origin: URL) {
  return promiseClient(Effect.runSync(managementSessionEffects(origin)));
}
