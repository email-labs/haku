/** What the management API accepts for Users. */

import { Schema } from "effect";

import { mailAccountAddress } from "./mail-accounts";

/**
 * A User's email address. It is stricter than a Mail Account's address because Better Auth, which
 * signs Users in, refuses local parts with symbols such as `&` and `/`, and domains without a
 * top-level domain of two or more letters.
 */
export const userEmail = mailAccountAddress.check(
  Schema.isPattern(/^[A-Za-z0-9_'+.-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/),
);
