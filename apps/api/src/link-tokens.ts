/** The tokens in links that authorize whoever opens them. Only a token's hash is ever stored. */

import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

const tokenBytes = 32;

/** Makes an unguessable token that a URL can carry as it is. */
export const makeLinkToken = Effect.fn("makeLinkToken")(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return Base64Url.encode(yield* random.randomBytes(tokenBytes));
});

/** Hashes a token, to store it or to find it again. */
export const hashLinkToken = (token: string) =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))),
    (hash) => Base64Url.encode(new Uint8Array(hash)),
  );
