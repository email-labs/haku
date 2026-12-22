/** The generic adapter turns Effect operations into Promise methods that reject only with SDK errors. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { NotFound, TooManyRequests } from "@haku/contract/problems";
import { Effect } from "effect";

import { NotFoundError, TooManyRequestsError, UnavailableError } from "../src/errors";
import { promiseClient } from "../src/promise-client";

const effects = {
  example: {
    echo: (value: string) => Effect.succeed({ value }),
    missing: () => Effect.fail(new NotFound()),
    limited: () => Effect.fail(new TooManyRequests()),
    timeout: () => Effect.never.pipe(Effect.timeout(0)),
  },
};

await test("a successful operation resolves with its result", async () => {
  assert.deepEqual(await promiseClient(effects).example.echo("hello"), { value: "hello" });
});

await test("a failed operation rejects with its mapped error class", async () => {
  await assert.rejects(promiseClient(effects).example.missing(), NotFoundError);
  await assert.rejects(promiseClient(effects).example.limited(), TooManyRequestsError);
});

await test("a timeout rejects with UnavailableError", async () => {
  await assert.rejects(promiseClient(effects).example.timeout(), UnavailableError);
});
