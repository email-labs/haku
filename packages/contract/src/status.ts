/** The status group of the management API: what a signed-out visitor may know of the deployment. */

import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { ServerError } from "./problems";

/** A way for Users to sign in without a Sign-in Link issued on the server. */
export const signInMethod = Schema.Literals(["email", "github"]);

/** What the console needs before anyone has signed in. */
export const status = Schema.Struct({
  setupComplete: Schema.Boolean,
  signInMethods: Schema.Array(signInMethod),
});

/** Tells a visitor without credentials where to go: to setup, or to a way to sign in. */
export const statusGroup = HttpApiGroup.make("status").add(
  HttpApiEndpoint.get("read", "/v1/status", {
    success: status,
    error: [ServerError],
  }).annotate(
    OpenApi.Description,
    "Says whether first-run setup is complete and which sign-in methods are on. Needs no credentials.",
  ),
);
