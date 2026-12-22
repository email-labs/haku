/** The rule for a User's email address, for every form that asks for one. */
import { signInLinkRequest } from "@haku/contract/sign-in-links";
import { Schema } from "effect";

/** Whether the management API takes this as a User's address. */
export const isUserEmail = Schema.is(signInLinkRequest.fields.email);

/** What to do about an address it refuses, which can be complete and still not allowed. */
export const userEmailMistake =
  "Enter a full email address, such as ada@example.com, with only unaccented letters, digits and . _ ' + - before the @.";
