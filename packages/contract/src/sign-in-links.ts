/** The Sign-in Links group of the management API, authorized by the link's own token. */

import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Forbidden, NotFound, ServerError, TooManyRequests } from "./problems";
import { returnPath } from "./return-path";
import { userEmail } from "./users";

/** The token of a Sign-in Link, sent in a body so that no log of request paths holds it. */
export const signInLinkToken = Schema.Struct({
  token: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});

/**
 * What an emailed Sign-in Link is asked for with. `returnTo` is where the console goes after
 * signing in. Anything but a path of its own, as `returnPath` writes it, is a `BadRequest`.
 */
export const signInLinkRequest = Schema.Struct({
  email: userEmail,
  returnTo: Schema.optionalKey(
    Schema.String.check(
      Schema.isMaxLength(2000),
      Schema.makeFilter((path) => returnPath(path) === path, {
        expected: "a path on the console's own origin",
      }),
    ),
  ),
});

/** The User a Sign-in Link signs in. */
export const signInLinkUser = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
});

/** Emails, reads and redeems Sign-in Links. A used, expired or unknown one is `NotFound`. */
export const signInLinksGroup = HttpApiGroup.make("signInLinks").add(
  HttpApiEndpoint.post("request", "/v1/sign-in-links/requests", {
    payload: signInLinkRequest,
    success: HttpApiSchema.Accepted,
    error: [HttpApiError.BadRequestProblem, Forbidden, NotFound, TooManyRequests, ServerError],
  }).annotate(
    OpenApi.Description,
    "Emails a Sign-in Link to a User. The answer is the same for every address and comes before anyone is looked up, so it never says who has an account. A `returnTo` that is not a path on the console's own origin is a `BadRequest`. `NotFound` when the deployment sends no email. Only the console's own origin may call it.",
  ),
  HttpApiEndpoint.post("lookUp", "/v1/sign-in-links/lookups", {
    payload: signInLinkToken,
    success: signInLinkUser,
    error: [HttpApiError.BadRequestProblem, NotFound, ServerError],
  }).annotate(
    OpenApi.Description,
    "Reads whose Sign-in Link a token belongs to, without spending it. Needs no other credentials.",
  ),
  HttpApiEndpoint.post("redeem", "/v1/sign-in-links/redemptions", {
    payload: signInLinkToken,
    success: HttpApiSchema.NoContent,
    error: [HttpApiError.BadRequestProblem, Forbidden, NotFound, ServerError],
  }).annotate(
    OpenApi.Description,
    "Spends a Sign-in Link and sets its User's session cookie, replacing the browser's current session. Only the console's own origin may call it.",
  ),
);
