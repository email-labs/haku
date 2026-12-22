/** The management API: one group per resource, from which the server, SDK and OpenAPI derive. */

import { HttpApi, HttpApiMiddleware } from "effect/http-api";

import { domainsGroup } from "./domains";
import { instancesGroup } from "./instances";
import { mailAccountsGroup } from "./mail-accounts";
import { organizationsGroup } from "./organizations";
import { setupGroup } from "./setup";
import { signInLinksGroup } from "./sign-in-links";
import { statusGroup } from "./status";
import { storageQuotasGroup } from "./storage-quotas";

/** Every management API operation. */
export const managementApi = HttpApi.make("hakuManagement")
  .add(
    statusGroup,
    setupGroup,
    signInLinksGroup,
    organizationsGroup,
    instancesGroup,
    domainsGroup,
    mailAccountsGroup,
    storageQuotasGroup,
  )
  .middleware(HttpApiMiddleware.ProblemDetails)
  .annotate(HttpApi.ParseOptions, { errors: "all" });
