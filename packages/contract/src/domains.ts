/** The Domains group of the management API. */

import { DomainId, InstanceId } from "@haku/id";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authorization } from "./authorization";
import { NotFound, ServerError } from "./problems";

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

/** Reads Domains in Organizations the caller owns. */
export const domainsGroup = HttpApiGroup.make("domains")
  .add(
    HttpApiEndpoint.get("read", "/v1/domains/:domainId", {
      params: { domainId: DomainId.schema },
      success: domain,
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(
      OpenApi.Description,
      "Reads a Domain, its status, whether it is primary, and its Required Records with their latest Record Checks.",
    ),
  )
  .middleware(Authorization);
