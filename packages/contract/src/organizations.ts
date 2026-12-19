/** The Organizations group of the management API. */

import { OrganizationId, UserId } from "@haku/id";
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
import { NotFound, ServerError } from "./problems";

/** A trimmed, non-empty Organization name. */
export const organizationName = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(200),
);

/** The owner of Instances. */
export const organization = Schema.Struct({
  id: OrganizationId.schema,
  name: Schema.String,
});

/** Input to create an Organization. Only the Administrator may supply `userId`. */
export const organizationCreate = Schema.Struct({
  name: organizationName,
  userId: Schema.optionalKey(UserId.schema),
});

/** Input to rename an Organization. */
export const organizationUpdate = Schema.Struct({
  name: organizationName,
});

/** Lists, reads, creates and renames the Organizations the caller owns. */
export const organizationsGroup = HttpApiGroup.make("organizations")
  .add(
    HttpApiEndpoint.get("list", "/v1/organizations", {
      query: listQuery,
      success: listOf(organization),
      error: [HttpApiError.BadRequestProblem, ServerError],
    }).annotate(OpenApi.Description, "Lists the Organizations the caller owns, oldest first."),
    HttpApiEndpoint.post("create", "/v1/organizations", {
      payload: organizationCreate,
      success: organization.pipe(HttpApiSchema.status(201)),
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(
      OpenApi.Description,
      "Creates an Organization owned by the caller, or by `userId` when called by the Administrator.",
    ),
    HttpApiEndpoint.get("read", "/v1/organizations/:organizationId", {
      params: { organizationId: OrganizationId.schema },
      success: organization,
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(OpenApi.Description, "Reads an Organization the caller owns."),
    HttpApiEndpoint.patch("update", "/v1/organizations/:organizationId", {
      params: { organizationId: OrganizationId.schema },
      payload: organizationUpdate,
      success: organization,
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(OpenApi.Description, "Renames an Organization the caller owns."),
  )
  .middleware(Authorization);
