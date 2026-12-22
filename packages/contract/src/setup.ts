/** The setup group of the management API, authorized by the setup link's own token. */

import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { domainName } from "./domains";
import { instance } from "./instances";
import { mailAccountAddress } from "./mail-accounts";
import { organizationName } from "./organizations";
import { Conflict, Forbidden, NotFound, ServerError, Unavailable } from "./problems";
import { limitBytes } from "./storage-quotas";

/** What setup asks for. The limits become the deployment's default Storage Quotas. */
export const setupAnswers = Schema.Struct({
  administrator: Schema.Struct({
    name: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(200)),
    email: mailAccountAddress,
  }),
  organizationName,
  instanceLimitBytes: limitBytes,
  mailAccountDefaultBytes: limitBytes,
  domain: domainName,
});

/** The token of a setup link, sent in a body so that no log of request paths holds it. */
export const setupToken = Schema.Struct({
  token: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});

/**
 * Checks a setup link and sets a fresh install up with it. A wrong or replaced link is `NotFound`,
 * and once setup is complete every link is a `Conflict`.
 */
export const setupGroup = HttpApiGroup.make("setup").add(
  HttpApiEndpoint.post("lookUp", "/v1/setup/lookups", {
    payload: setupToken,
    success: HttpApiSchema.NoContent,
    error: [HttpApiError.BadRequestProblem, NotFound, Conflict, ServerError],
  }).annotate(
    OpenApi.Description,
    "Says whether a setup link still works, without using it up. Needs no other credentials.",
  ),
  HttpApiEndpoint.post("complete", "/v1/setup", {
    payload: Schema.Struct({ ...setupToken.fields, ...setupAnswers.fields }),
    success: instance.pipe(HttpApiSchema.status(201)),
    error: [
      HttpApiError.BadRequestProblem,
      Forbidden,
      NotFound,
      Conflict,
      Unavailable,
      ServerError,
    ],
  }).annotate(
    OpenApi.Description,
    "Creates the Administrator, their Organization, the default Storage Quotas and the first Instance with its Pending Domain, all or nothing, then sets the Administrator's session cookie. Returns the Instance. Only the console's own origin may call it.",
  ),
);
