/** Shared wire schemas for the Storage Quota management API. */

import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
} from "effect/http-api";

/** Management endpoint shared by the client and server. */
export const storageQuotasPath = "/v1/storage-quotas";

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

/** Operations accepted by the management endpoint. */
export const storageQuotaRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literal("readInstance"), instanceId }),
  Schema.Struct({
    action: Schema.Literal("updateInstance"),
    instanceId,
    settings: instanceStorageQuotaUpdate,
  }),
  Schema.Struct({
    action: Schema.Literal("readMailAccount"),
    instanceId,
    address: Schema.String,
  }),
  Schema.Struct({
    action: Schema.Literal("updateMailAccount"),
    instanceId,
    address: Schema.String,
    limitBytes,
  }),
]);

/** Confirmation of a committed settings update. */
export const storageQuotaUpdated = Schema.Struct({ updated: Schema.Literal(true) });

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

/** Schema-driven management API used by Compute operators and the SDK. */
export const storageQuotaApi = HttpApi.make("hakuManagement").add(
  HttpApiGroup.make("storageQuotas").add(
    HttpApiEndpoint.post("manage", storageQuotasPath, {
      payload: storageQuotaRequest,
      success: Schema.Union([instanceStorageQuota, mailAccountStorageQuota, storageQuotaUpdated]),
      error: [
        HttpApiError.BadRequest,
        BillingManaged,
        HttpApiError.NotFound,
        HttpApiError.InternalServerError,
        HttpApiError.ServiceUnavailable,
      ],
    }).middleware(StorageQuotaAuthorization),
  ),
);
