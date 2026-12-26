/** RFC 9457 problems shared by every management API resource. */

import { Schema } from "effect";
import { HttpApiError } from "effect/http-api";

/**
 * Base address of every Haku problem `type`. The `.example` host is a placeholder: the final
 * domain is chosen before the SDK is published (https://github.com/email-labs/haku/issues/279).
 */
const problemTypeBase = "https://haku.example/problems/";

/** The permanent `type` of the problem with this name, by which callers tell problems apart. */
export const problemType = <const Name extends string>(name: Name) =>
  `${problemTypeBase}${name}` as const;

/** The request carried no credentials, or ones the API does not accept. */
export class Unauthorized extends HttpApiError.Problem<Unauthorized>()("Unauthorized", {
  type: problemType("unauthorized"),
  status: 401,
  title: "The credentials are missing or were not accepted",
}) {}

/** The caller is known, but may not do this with the credentials it sent. */
export class Forbidden extends HttpApiError.Problem<Forbidden>()("Forbidden", {
  type: problemType("forbidden"),
  status: 403,
  title: "The credentials do not allow this request",
}) {}

/** The resource does not exist, or the caller may not know that it does. */
export class NotFound extends HttpApiError.Problem<NotFound>()("NotFound", {
  type: problemType("not-found"),
  status: 404,
  title: "The resource was not found",
}) {}

/**
 * The request conflicts with an existing resource or the current state. Carries `existingId` only
 * when the caller owns the conflicting resource.
 */
export class Conflict extends HttpApiError.Problem<Conflict>()(
  "Conflict",
  {
    type: problemType("conflict"),
    status: 409,
    title: "The request conflicts with the current state",
  },
  {
    existingId: Schema.optionalKey(Schema.String),
  },
) {}

/** The Instance's deletion has started, so its resources cannot be added or changed. Repeat the deletion to finish it. */
export class InstanceIsDeleting extends HttpApiError.Problem<InstanceIsDeleting>()(
  "InstanceIsDeleting",
  {
    type: problemType("instance-is-deleting"),
    status: 409,
    title: "The Instance is being deleted",
  },
) {}

/** The caller, or what it asked about, reached a limit on how often it may ask. */
export class TooManyRequests extends HttpApiError.Problem<TooManyRequests>()("TooManyRequests", {
  type: problemType("too-many-requests"),
  status: 429,
  title: "There were too many requests. Try again later",
}) {}

/** An unexpected management API failure. */
export class ServerError extends HttpApiError.Problem<ServerError>()("ServerError", {
  type: problemType("server-error"),
  status: 500,
  title: "The management API failed unexpectedly",
}) {}

/** The management API could not reach something it depends on, such as Compute. */
export class Unavailable extends HttpApiError.Problem<Unavailable>()("Unavailable", {
  type: problemType("unavailable"),
  status: 503,
  title: "The management API is temporarily unavailable",
}) {}
