/** Shared wire schemas for the Storage Quota management API. */

import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
  OpenApi,
} from "effect/http-api";

/** Nonnegative signed 64-bit byte count encoded as a decimal string. */
export const storageBytes = Schema.String.check(
  Schema.isPattern(/^(0|[1-9][0-9]{0,18})(?![\s\S])/),
  Schema.makeFilter((value) => value.length < 19 || value <= "9223372036854775807"),
);

/** A Storage Quota limit in bytes, where null means unlimited. */
export const limitBytes = Schema.NullOr(storageBytes);
/** The identifier of an Instance in the Platform Registry. */
export const instanceId = Schema.String.check(Schema.isUUID());

/** Instance settings an administrator can update independently. */
export const instanceStorageQuotaUpdate = Schema.Struct({
  limitBytes: Schema.optionalKey(limitBytes),
  mailAccountDefaultBytes: Schema.optionalKey(limitBytes),
});

/** Instance storage usage and configured limits. */
export const instanceStorageQuota = Schema.Struct({
  limitBytes,
  mailAccountDefaultBytes: limitBytes,
  usageBytes: storageBytes,
  billingManaged: Schema.Boolean,
});

/** Mail Account usage, explicit override and resolved limit. */
export const mailAccountStorageQuota = Schema.Struct({
  limitBytes,
  effectiveLimitBytes: limitBytes,
  usageBytes: storageBytes,
});

/** Refusal when an administrator attempts to replace a billing-managed limit. */
export class BillingManaged extends Schema.Error<BillingManaged>("BillingManaged")(
  { _tag: Schema.tag("BillingManaged"), message: Schema.String },
  { httpApiStatus: 403 },
) {}

/** Bearer authorization for deployment administrators. */
export class StorageQuotaAuthorization extends HttpApiMiddleware.Service<StorageQuotaAuthorization>()(
  "haku/StorageQuotaAuthorization",
  {
    error: HttpApiError.Unauthorized,
    security: { bearer: HttpApiSecurity.bearer },
    requiredForClient: true,
  },
) {}

/** The management API could not report storage usage from Compute. */
export class Unavailable extends Schema.Error<Unavailable>("Unavailable")(
  { _tag: Schema.tag("Unavailable") },
  { httpApiStatus: 503 },
) {}

/** An unexpected management API failure. */
export class ServerError extends Schema.Error<ServerError>("ServerError")(
  { _tag: Schema.tag("ServerError") },
  { httpApiStatus: 500 },
) {}

const instancePath = "/v1/instances/:instanceId/storage-quota";
const mailAccountPath = "/v1/instances/:instanceId/mail-accounts/:address/storage-quota";
const instanceParams = { instanceId };
const mailAccountParams = { instanceId, address: Schema.String };
const errors = [
  HttpApiError.BadRequest,
  HttpApiError.BadRequestNoContent,
  HttpApiError.NotFound,
  Unavailable,
  ServerError,
];

/** Schema-driven management API used by deployment administrators and the SDK. */
export const storageQuotaApi = HttpApi.make("hakuManagement").add(
  HttpApiGroup.make("storageQuotas")
    .add(
      HttpApiEndpoint.get("readInstance", instancePath, {
        params: instanceParams,
        success: instanceStorageQuota,
        error: errors,
      }).annotate(
        OpenApi.Description,
        "Reports Instance usage, its limit and the Mail Account default.",
      ),
      HttpApiEndpoint.patch("updateInstance", instancePath, {
        params: instanceParams,
        payload: instanceStorageQuotaUpdate,
        success: instanceStorageQuota,
        error: [...errors, BillingManaged],
      }).annotate(
        OpenApi.Description,
        "Updates the supplied Instance settings. Null clears a limit.",
      ),
      HttpApiEndpoint.get("readMailAccount", mailAccountPath, {
        params: mailAccountParams,
        success: mailAccountStorageQuota,
        error: errors,
      }).annotate(
        OpenApi.Description,
        "Reports Mail Account usage, its override and its effective limit.",
      ),
      HttpApiEndpoint.patch("updateMailAccount", mailAccountPath, {
        params: mailAccountParams,
        payload: Schema.Struct({ limitBytes }),
        success: mailAccountStorageQuota,
        error: errors,
      }).annotate(
        OpenApi.Description,
        "Sets a Mail Account override. Null restores the Instance default.",
      ),
    )
    .middleware(StorageQuotaAuthorization),
);
