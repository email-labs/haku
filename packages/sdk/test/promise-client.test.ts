/** The generic adapter turns Effect operations into Promise methods that reject only with SDK errors. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";

import { NotFoundError } from "../src/errors";
import { promiseClient } from "../src/promise-client";

const effects = {
  echo: (value: string) => Effect.succeed({ value }),
  missing: (_id: string) => Effect.fail({ _tag: "NotFound" as const }),
};

test("a successful operation resolves with its result", async () => {
  assert.deepEqual(await promiseClient(effects).echo("hello"), { value: "hello" });
});

test("a failed operation rejects with its mapped error class", async () => {
  await assert.rejects(promiseClient(effects).missing("x"), NotFoundError);
});
