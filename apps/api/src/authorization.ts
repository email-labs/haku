/** Shared bearer-secret check for the management API listeners. */

import { timingSafeEqual } from "node:crypto";

import { Unauthorized } from "@haku/contract/problems";
import { Effect, Option, Redacted } from "effect";

/** Compares two secrets without leaking where they differ. */
export const constantTimeEqual = (supplied: string, expected: string) => {
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return (
    suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes)
  );
};

/**
 * Builds the check a bearer middleware runs: the request proceeds only with the expected secret.
 * Without a configured secret, every request is refused.
 */
export const bearerCheck =
  (expected: Option.Option<Redacted.Redacted<string>>) =>
  <A, E, R>(
    response: Effect.Effect<A, E, R>,
    { credential }: { readonly credential: Redacted.Redacted<string> },
  ) =>
    Option.isSome(expected) &&
    constantTimeEqual(Redacted.value(credential), Redacted.value(expected.value))
      ? response
      : Effect.fail(new Unauthorized());
