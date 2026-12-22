/** The Sign-in Links group of the management API, authorized by the link's own token. */

import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Forbidden, NotFound, ServerError } from "./problems";

/** The token of a Sign-in Link, sent in a body so that no log of request paths holds it. */
export const signInLinkToken = Schema.Struct({
  token: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});

/** The User a Sign-in Link signs in. */
export const signInLinkUser = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
});

/** Reads and redeems Sign-in Links. A used, expired or unknown one is `NotFound`. */
export const signInLinksGroup = HttpApiGroup.make("signInLinks").add(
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
