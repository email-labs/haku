/** The Domains group of the management API. */

import { DomainId, InstanceId } from "@haku/id";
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
import {
  Conflict,
  InstanceIsDeleting,
  NotFound,
  problemType,
  ServerError,
  Unavailable,
} from "./problems";

/** Whether a Domain is still pending ownership verification or admitted to mail routing. */
export const domainStatus = Schema.Literals(["pending", "admitted"]);

/** What a Required Record is for. */
export const requiredRecordPurpose = Schema.Literals(["ownership", "mx", "dkim"]);

/** The DNS record type of a Required Record. */
export const requiredRecordType = Schema.Literals(["TXT", "MX"]);

/** What Compute determined about a Required Record. */
export const recordCheckResult = Schema.Literals(["passes", "missing", "mismatched", "unknown"]);

/** The latest DNS lookup of a Required Record. */
export const recordCheck = Schema.Struct({
  foundValue: Schema.NullOr(Schema.String),
  result: recordCheckResult,
  checkedAt: Schema.String,
});

/** A DNS record a Domain must publish, with its latest Record Check when one has run. */
export const requiredRecord = Schema.Struct({
  purpose: requiredRecordPurpose,
  type: requiredRecordType,
  name: Schema.String,
  expectedValue: Schema.String,
  check: Schema.NullOr(recordCheck),
});

/** Summary of an Instance's Primary Domain. */
export const primaryDomain = Schema.Struct({
  id: DomainId.schema,
  name: Schema.String,
  status: domainStatus,
});

/** A Domain connected to an Instance, with its Required Records and their latest Record Checks. */
export const domain = Schema.Struct({
  id: DomainId.schema,
  instanceId: InstanceId.schema,
  name: Schema.String,
  status: domainStatus,
  isPrimary: Schema.Boolean,
  requiredRecords: Schema.Array(requiredRecord),
});

/** A trimmed, non-empty Domain name. Compute performs full DNS label validation. */
export const domainName = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(253),
);

/** Input to add a pending Domain to an Instance. */
export const domainCreate = Schema.Struct({
  name: domainName,
});

/** Refusal to delete a Domain while Mail Accounts have addresses on it. */
export class DomainHasMailAccounts extends HttpApiError.Problem<DomainHasMailAccounts>()(
  "DomainHasMailAccounts",
  {
    type: problemType("domain-has-mail-accounts"),
    status: 409,
    title: "The Domain has Mail Accounts. Delete them first",
  },
) {}

/** Refusal to delete the Primary Domain while its Instance has other Domains. */
export class DomainIsPrimary extends HttpApiError.Problem<DomainIsPrimary>()("DomainIsPrimary", {
  type: problemType("domain-is-primary"),
  status: 409,
  title: "The Domain is its Instance's Primary Domain. Make another Domain primary first",
}) {}

/** Refusal to delete the only Domain of an Instance. */
export class DomainIsLast extends HttpApiError.Problem<DomainIsLast>()("DomainIsLast", {
  type: problemType("domain-is-last"),
  status: 409,
  title: "The Domain is its Instance's last. Delete the Instance instead",
}) {}

/** Lists, adds, reads, checks and deletes Domains in Organizations the caller owns. */
export const domainsGroup = HttpApiGroup.make("domains")
  .add(
    HttpApiEndpoint.get("list", "/v1/instances/:instanceId/domains", {
      params: { instanceId: InstanceId.schema },
      query: {
        ...listQuery,
        name: Schema.optionalKey(domainName),
      },
      success: listOf(domain),
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(
      OpenApi.Description,
      "Lists an Instance's Domains, oldest first. Filter by exact Domain name with `name`.",
    ),
    HttpApiEndpoint.post("create", "/v1/instances/:instanceId/domains", {
      params: { instanceId: InstanceId.schema },
      payload: domainCreate,
      success: domain.pipe(HttpApiSchema.status(201)),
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
      "Adds a pending Domain to an Instance and runs its initial Required Record checks. Refused once the Instance's deletion has started.",
    ),
    HttpApiEndpoint.get("read", "/v1/domains/:domainId", {
      params: { domainId: DomainId.schema },
      success: domain,
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(
      OpenApi.Description,
      "Reads a Domain, its status, whether it is primary, and its Required Records with their latest Record Checks.",
    ),
    HttpApiEndpoint.post("checkRecords", "/v1/domains/:domainId/record-checks", {
      params: { domainId: DomainId.schema },
      success: domain,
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
      "Runs Required Record checks for a Domain, saves the results, admits the Domain if its ownership TXT passes, and returns the updated Domain. Refused once the deletion of its Instance has started.",
    ),
    HttpApiEndpoint.delete("delete", "/v1/domains/:domainId", {
      params: { domainId: DomainId.schema },
      success: HttpApiSchema.NoContent,
      error: [
        HttpApiError.BadRequestProblem,
        NotFound,
        DomainHasMailAccounts,
        DomainIsPrimary,
        DomainIsLast,
        ServerError,
      ],
    }).annotate(
      OpenApi.Description,
      "Deletes a pending or admitted Domain, which stops routing. Refused while it has Mail Accounts, while it is primary beside other Domains, and when it is its Instance's last.",
    ),
  )
  .middleware(Authorization);
