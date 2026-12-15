/** Shared bearer-secret comparison for the management API listeners. */

import { timingSafeEqual } from "node:crypto";

/** Compares two secrets without leaking where they differ. */
export const constantTimeEqual = (supplied: string, expected: string) => {
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return (
    suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes)
  );
};
