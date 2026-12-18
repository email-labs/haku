/** Exercises the deployed management API through its SDK with a seeded Instance and Mail Account. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { InstanceId } from "@haku/id";
import { storageQuotaClient } from "@haku/sdk/storage-quotas";

const {
  HAKU_STORAGE_API_URL,
  HAKU_CONTROL_PLANE_SECRET,
  HAKU_SEED_INSTANCE_ID,
  HAKU_SEED_MAIL_ADDRESS,
  HAKU_TEST_STORAGE_USAGE = "0",
} = process.env;

await test(
  "storage limit updates and clears round-trip through the SDK with Compute usage",
  {
    skip:
      !HAKU_STORAGE_API_URL ||
      !HAKU_CONTROL_PLANE_SECRET ||
      !HAKU_SEED_INSTANCE_ID ||
      !HAKU_SEED_MAIL_ADDRESS,
  },
  async () => {
    assert.ok(
      HAKU_STORAGE_API_URL &&
        HAKU_CONTROL_PLANE_SECRET &&
        InstanceId.is(HAKU_SEED_INSTANCE_ID) &&
        HAKU_SEED_MAIL_ADDRESS,
    );
    const sdk = storageQuotaClient(
      new URL(HAKU_STORAGE_API_URL),
      HAKU_CONTROL_PLANE_SECRET,
    ).storageQuotas;
    const instance = HAKU_SEED_INSTANCE_ID;
    const address = HAKU_SEED_MAIL_ADDRESS;
    try {
      await sdk.updateInstance({
        params: { instanceId: instance },
        payload: {
          limitBytes: "9007199254740993",
          mailAccountDefaultBytes: "1000",
        },
      });
      assert.deepEqual(await sdk.readInstance({ params: { instanceId: instance } }), {
        limitBytes: "9007199254740993",
        mailAccountDefaultBytes: "1000",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
        billingManaged: false,
      });
      await sdk.updateMailAccount({
        params: { instanceId: instance, address },
        payload: { limitBytes: "0" },
      });
      assert.deepEqual(await sdk.readMailAccount({ params: { instanceId: instance, address } }), {
        limitBytes: "0",
        effectiveLimitBytes: "0",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
      });
      await sdk.updateMailAccount({
        params: { instanceId: instance, address },
        payload: { limitBytes: null },
      });
      assert.deepEqual(await sdk.readMailAccount({ params: { instanceId: instance, address } }), {
        limitBytes: null,
        effectiveLimitBytes: "1000",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
      });
    } finally {
      await sdk.updateMailAccount({
        params: { instanceId: instance, address },
        payload: { limitBytes: null },
      });
      await sdk.updateInstance({
        params: { instanceId: instance },
        payload: { limitBytes: null, mailAccountDefaultBytes: null },
      });
    }
    assert.equal((await sdk.readInstance({ params: { instanceId: instance } })).limitBytes, null);
    assert.equal(
      (await sdk.readMailAccount({ params: { instanceId: instance, address } }))
        .effectiveLimitBytes,
      null,
    );
  },
);
