/** The Organizations group of the management API. */

import { OrganizationId } from "@haku/id";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authorization } from "./authorization";
import { listOf, listQuery } from "./lists";
import { NotFound, ServerError } from "./problems";

/** The owner of Instances. */
export const organization = Schema.Struct({
  id: OrganizationId.schema,
  name: Schema.String,
});

/** Reads the Organizations the caller owns. */
export const organizationsGroup = HttpApiGroup.make("organizations")
  .add(
    HttpApiEndpoint.get("list", "/v1/organizations", {
      query: listQuery,
      success: listOf(organization),
      error: [HttpApiError.BadRequestProblem, ServerError],
    }).annotate(OpenApi.Description, "Lists the Organizations the caller owns, oldest first."),
    HttpApiEndpoint.get("read", "/v1/organizations/:organizationId", {
      params: { organizationId: OrganizationId.schema },
      success: organization,
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(OpenApi.Description, "Reads an Organization the caller owns."),
  )
  .middleware(Authorization);
