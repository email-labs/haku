/** Who calls the management API, and the middleware that identifies them. */

import type { UserId } from "@haku/id";
import { Context } from "effect";
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";

import { Forbidden, ServerError, Unauthorized } from "./problems";

/**
 * The caller of a management API request. Match on `kind`: an Organization's own API Key will add
 * an `organization` member (https://github.com/email-labs/haku/issues/329).
 */
export type Caller = {
  readonly kind: "user";
  readonly userId: UserId;
  /** Whether the User may take install-wide actions. It never replaces the ownership check. */
  readonly isAdministrator: boolean;
};

/** The caller of the current request. */
export class CurrentCaller extends Context.Service<CurrentCaller, Caller>()("haku/CurrentCaller") {}

/**
 * Identifies the caller from an API Key sent as a bearer token or, in the console, from the
 * same-origin session cookie. It refuses a request that changes something with a `read` key, or
 * with a session from another origin, so endpoints do not check either.
 */
export class Authorization extends HttpApiMiddleware.Service<
  Authorization,
  { provides: CurrentCaller }
>()("haku/Authorization", {
  error: [Unauthorized, Forbidden, ServerError],
  security: { bearer: HttpApiSecurity.bearer },
  requiredForClient: true,
}) {}
