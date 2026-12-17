/** Shared wire schemas for the privileged billing write path of Storage Quotas. */

import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
} from "effect/http-api";

import { instanceId, limitBytes, storageQuotaUpdated } from "@haku/contract/storage-quotas";

/** Billing endpoint shared by the client and server. */
export const billingStorageQuotasPath = "/v1/billing/storage-quotas";

/** Operations the billing integration can perform on an Instance. */
export const billingStorageQuotaRequest = Schema.Union([
  /** Sets the plan's Instance limit, where null is unlimited, and marks it billing-managed. */
  Schema.Struct({ action: Schema.Literal("setPlanLimit"), instanceId, limitBytes }),
  /** Marks the Instance limit as no longer billing-managed and keeps its value. */
  Schema.Struct({ action: Schema.Literal("releasePlanLimit"), instanceId }),
]);

/** Bearer authorization for the billing integration, separate from deployment administrators. */
export class BillingAuthorization extends HttpApiMiddleware.Service<BillingAuthorization>()(
  "haku/BillingAuthorization",
  {
    error: HttpApiError.Unauthorized,
    security: { bearer: HttpApiSecurity.bearer },
    requiredForClient: true,
  },
) {}

/** Schema-driven billing API used by the billing integration and the SDK. */
export const billingStorageQuotaApi = HttpApi.make("hakuBilling").add(
  HttpApiGroup.make("billingStorageQuotas").add(
    HttpApiEndpoint.post("manage", billingStorageQuotasPath, {
      payload: billingStorageQuotaRequest,
      success: storageQuotaUpdated,
      error: [HttpApiError.BadRequest, HttpApiError.NotFound, HttpApiError.InternalServerError],
    }).middleware(BillingAuthorization),
  ),
);
