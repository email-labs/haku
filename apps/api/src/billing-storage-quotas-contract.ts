/** Haku Cloud billing API: its own HttpApi, secret and OpenAPI document, outside `hakuManagement`. */

import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
} from "effect/http-api";

import { NotFound, ServerError, Unauthorized, Unavailable } from "@haku/contract/problems";
import { limitBytes } from "@haku/contract/storage-quotas";
import { InstanceId } from "@haku/id";

/** Billing endpoint shared by the client and server. */
export const billingStorageQuotasPath = "/v1/billing/storage-quotas";

const storageQuotaUpdated = Schema.Struct({ updated: Schema.Literal(true) });

/** Operations the billing integration can perform on an Instance. */
export const billingStorageQuotaRequest = Schema.Union([
  /** Sets the plan's Instance limit, where null is unlimited, and marks it billing-managed. */
  Schema.Struct({
    action: Schema.Literal("setPlanLimit"),
    instanceId: InstanceId.schema,
    limitBytes,
  }),
  /** Marks the Instance limit as no longer billing-managed and keeps its value. */
  Schema.Struct({ action: Schema.Literal("releasePlanLimit"), instanceId: InstanceId.schema }),
]);

/** Bearer authorization for the billing integration, separate from deployment administrators. */
export class BillingAuthorization extends HttpApiMiddleware.Service<BillingAuthorization>()(
  "haku/BillingAuthorization",
  {
    error: Unauthorized,
    security: { bearer: HttpApiSecurity.bearer },
    requiredForClient: true,
  },
) {}

/** Billing API served by apps/api and called by the billing integration. */
export const billingStorageQuotaApi = HttpApi.make("hakuBilling")
  .add(
    HttpApiGroup.make("billingStorageQuotas").add(
      HttpApiEndpoint.post("manage", billingStorageQuotasPath, {
        payload: billingStorageQuotaRequest,
        success: storageQuotaUpdated,
        error: [HttpApiError.BadRequestProblem, NotFound, ServerError, Unavailable],
      }).middleware(BillingAuthorization),
    ),
  )
  .middleware(HttpApiMiddleware.ProblemDetails)
  .annotate(HttpApi.ParseOptions, { errors: "all" });
