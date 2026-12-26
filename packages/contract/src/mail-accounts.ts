/** The Mail Accounts group of the management API. */

import { InstanceId, MailAccountId } from "@haku/id";
import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authorization } from "./authorization";
import { listOf, listQuery } from "./lists";
import { Conflict, InstanceIsDeleting, NotFound, ServerError, Unavailable } from "./problems";
import { limitBytes, mailAccountStorageQuota } from "./storage-quotas";

const label = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";

/** Regular expression source for a Domain name in its ASCII form, to embed in larger patterns. */
export const domainNamePattern = `${label}(?:\\.${label})*`;

const atom = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";

/** Supported ASCII Mail Account address syntax. */
export const mailAccountAddress = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(
    new RegExp(`^(?=.{1,64}@)${atom}(?:\\.${atom})*@${domainNamePattern}(?![\\s\\S])`),
  ),
);

/** A trimmed, non-empty address prefix for filtering Mail Accounts. */
export const mailAccountAddressPrefix = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(254),
);

/** Whether a Mail Account is active or suspended. Always `active` until suspension ships. */
export const mailAccountStatus = Schema.Literals(["active", "suspended"]);

/** A Mail Account in an Instance, with its status and Storage Quota usage and limits. */
export const mailAccount = Schema.Struct({
  id: MailAccountId.schema,
  instanceId: InstanceId.schema,
  address: Schema.String,
  status: mailAccountStatus,
  storageQuota: mailAccountStorageQuota,
});

/** A newly created Mail Account with its generated initial password, returned once. */
export const mailAccountCreated = Schema.Struct({
  ...mailAccount.fields,
  password: Schema.String,
});

/** A newly generated Mail Account password, returned once after a reset. */
export const mailAccountPasswordReset = Schema.Struct({
  password: Schema.String,
});

/** Input to create a Mail Account on an admitted Domain of the Instance. */
export const mailAccountCreate = Schema.Struct({
  address: mailAccountAddress,
  storageLimitBytes: Schema.optionalKey(limitBytes),
});

/** Manages Mail Accounts and resets their passwords in Organizations the caller owns. */
export const mailAccountsGroup = HttpApiGroup.make("mailAccounts")
  .add(
    HttpApiEndpoint.get("list", "/v1/instances/:instanceId/mail-accounts", {
      params: { instanceId: InstanceId.schema },
      query: {
        ...listQuery,
        prefix: Schema.optionalKey(mailAccountAddressPrefix),
      },
      success: listOf(mailAccount),
      error: [HttpApiError.BadRequestProblem, NotFound, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Lists an Instance's Mail Accounts, ordered by address. Filter by address prefix with `prefix`.",
    ),
    HttpApiEndpoint.post("create", "/v1/instances/:instanceId/mail-accounts", {
      params: { instanceId: InstanceId.schema },
      payload: mailAccountCreate,
      success: mailAccountCreated.pipe(HttpApiSchema.status(201)),
      error: [
        HttpApiError.BadRequestProblem,
        NotFound,
        Conflict,
        InstanceIsDeleting,
        Unavailable,
        ServerError,
      ],
    }).annotate(
      OpenApi.Description,
      "Creates a Mail Account on an admitted Domain of the Instance and returns its generated password once. Refused once the Instance's deletion has started.",
    ),
    HttpApiEndpoint.get("read", "/v1/mail-accounts/:mailAccountId", {
      params: { mailAccountId: MailAccountId.schema },
      success: mailAccount,
      error: [HttpApiError.BadRequestProblem, NotFound, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Reads a Mail Account, its status and its Storage Quota usage and limits.",
    ),
    HttpApiEndpoint.post("resetPassword", "/v1/mail-accounts/:mailAccountId/password-reset", {
      params: { mailAccountId: MailAccountId.schema },
      success: mailAccountPasswordReset,
      error: [HttpApiError.BadRequestProblem, NotFound, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Generates a new password for a Mail Account and returns it once.",
    ),
    HttpApiEndpoint.delete("delete", "/v1/mail-accounts/:mailAccountId", {
      params: { mailAccountId: MailAccountId.schema },
      success: HttpApiSchema.NoContent,
      error: [HttpApiError.BadRequestProblem, NotFound, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Deletes a Mail Account with its mail and its storage limit, so its address stops receiving. No Mail Account can read the mail any more, but stored message files that no other Mail Account uses stay on disk until the Instance is deleted (https://github.com/email-labs/haku/issues/118). Repeat a request that failed to finish the deletion.",
    ),
  )
  .middleware(Authorization);
