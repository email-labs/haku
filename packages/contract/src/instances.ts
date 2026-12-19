/** The Instances group of the management API. */

import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authorization } from "./authorization";
import { domainName, primaryDomain } from "./domains";
import { listOf, listQuery } from "./lists";
import { Conflict, NotFound, ServerError, Unavailable } from "./problems";
import { instanceStorageQuota } from "./storage-quotas";

/** An Instance listed under its Organization, named by its Primary Domain. */
export const instance = Schema.Struct({
  id: InstanceId.schema,
  organizationId: OrganizationId.schema,
  primaryDomain,
});

/** An Instance with its Primary Domain and current Storage Quota usage and limits. */
export const instanceDetails = Schema.Struct({
  id: InstanceId.schema,
  organizationId: OrganizationId.schema,
  primaryDomain,
  storageQuota: instanceStorageQuota,
});

/** Input to create an Instance with its first Domain (pending and primary). */
export const instanceCreate = Schema.Struct({
  domain: domainName,
});

/** Input to update an Instance's Primary Domain. */
export const instanceUpdate = Schema.Struct({
  primaryDomainId: DomainId.schema,
});

/** Lists, creates, reads, updates and deletes Instances in Organizations the caller owns. */
export const instancesGroup = HttpApiGroup.make("instances")
  .add(
    HttpApiEndpoint.get("list", "/v1/organizations/:organizationId/instances", {
      params: { organizationId: OrganizationId.schema },
      query: listQuery,
      success: listOf(instance),
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(OpenApi.Description, "Lists an Organization's Instances, oldest first."),
    HttpApiEndpoint.post("create", "/v1/organizations/:organizationId/instances", {
      params: { organizationId: OrganizationId.schema },
      payload: instanceCreate,
      success: instance.pipe(HttpApiSchema.status(201)),
      error: [HttpApiError.BadRequestProblem, NotFound, Conflict, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Creates an Instance with its first Domain (pending and primary), using the deployment's default Storage Quotas.",
    ),
    HttpApiEndpoint.get("read", "/v1/instances/:instanceId", {
      params: { instanceId: InstanceId.schema },
      success: instanceDetails,
      error: [HttpApiError.BadRequestProblem, NotFound, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Reads an Instance, its Primary Domain and its Storage Quota usage and limits.",
    ),
    HttpApiEndpoint.patch("update", "/v1/instances/:instanceId", {
      params: { instanceId: InstanceId.schema },
      payload: instanceUpdate,
      success: instance,
      error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
    }).annotate(OpenApi.Description, "Makes another of the Instance's Domains its Primary Domain."),
    HttpApiEndpoint.delete("delete", "/v1/instances/:instanceId", {
      params: { instanceId: InstanceId.schema },
      query: { confirm: domainName },
      success: HttpApiSchema.NoContent,
      error: [HttpApiError.BadRequestProblem, NotFound, Conflict, Unavailable, ServerError],
    }).annotate(
      OpenApi.Description,
      "Deletes an Instance with its Domains, Mail Accounts and mail, and drops its queued outgoing mail. `confirm` must be the name of its Primary Domain. If it fails, repeat it to finish the deletion.",
    ),
  )
  .middleware(Authorization);
