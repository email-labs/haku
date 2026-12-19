/** The management API: one group per resource, from which the server, SDK and OpenAPI derive. */

import { HttpApi, HttpApiMiddleware } from "effect/http-api";

import { domainsGroup } from "./domains";
import { instancesGroup } from "./instances";
import { organizationsGroup } from "./organizations";
import { storageQuotasGroup } from "./storage-quotas";

/** Every management API operation. */
export const managementApi = HttpApi.make("hakuManagement")
  .add(organizationsGroup, instancesGroup, domainsGroup, storageQuotasGroup)
  .middleware(HttpApiMiddleware.ProblemDetails)
  .annotate(HttpApi.ParseOptions, { errors: "all" });
