/** The billing API is documented apart from the management API's committed snapshot. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { OpenApi } from "effect/http-api";

import { billingStorageQuotaApi } from "../src/billing-storage-quotas-contract";

await test("billing has its own OpenAPI document, absent from the management snapshot", () => {
  const billing = OpenApi.fromApi(billingStorageQuotaApi);
  assert.deepEqual(Object.keys(billing.paths), ["/v1/billing/storage-quotas"]);

  const errors = billing.paths["/v1/billing/storage-quotas"]?.post?.responses;
  for (const status of [400, 401, 404, 500, 503]) {
    assert.deepEqual(Object.keys(errors?.[status]?.content ?? {}), ["application/problem+json"]);
  }

  const management = readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  );
  assert.ok(!management.includes("/v1/billing"));
  assert.ok(!management.includes("setPlanLimit"));
});
