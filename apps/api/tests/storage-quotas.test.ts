/** Exercises the deployed management API through its SDK with a seeded Instance and Mail Account. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { BillingManaged, storageQuotaClient } from "@haku/sdk/storage-quotas";

const {
  HAKU_STORAGE_API_URL,
  HAKU_CONTROL_PLANE_SECRET,
  HAKU_SEED_INSTANCE_ID,
  HAKU_SEED_MAIL_ADDRESS,
  HAKU_TEST_STORAGE_USAGE = "0",
  HAKU_TEST_BILLING_MANAGED,
} = process.env;

test(
  "storage limit updates and clears round-trip through the SDK with Compute usage",
  {
    skip:
      HAKU_TEST_BILLING_MANAGED === "1" ||
      !HAKU_STORAGE_API_URL ||
      !HAKU_CONTROL_PLANE_SECRET ||
      !HAKU_SEED_INSTANCE_ID ||
      !HAKU_SEED_MAIL_ADDRESS,
  },
  async () => {
    assert.ok(
      HAKU_STORAGE_API_URL &&
        HAKU_CONTROL_PLANE_SECRET &&
        HAKU_SEED_INSTANCE_ID &&
        HAKU_SEED_MAIL_ADDRESS,
    );
    const sdk = storageQuotaClient(new URL(HAKU_STORAGE_API_URL), HAKU_CONTROL_PLANE_SECRET);
    const instance = HAKU_SEED_INSTANCE_ID;
    const address = HAKU_SEED_MAIL_ADDRESS;
    try {
      await sdk.updateInstance(instance, {
        limitBytes: "9007199254740993",
        mailAccountDefaultBytes: "1000",
      });
      assert.deepEqual(await sdk.readInstance(instance), {
        limitBytes: "9007199254740993",
        mailAccountDefaultBytes: "1000",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
        billingManaged: false,
      });
      await sdk.updateMailAccount(instance, address, "0");
      assert.deepEqual(await sdk.readMailAccount(instance, address), {
        limitBytes: "0",
        effectiveLimitBytes: "0",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
      });
      await sdk.updateMailAccount(instance, address, null);
      assert.deepEqual(await sdk.readMailAccount(instance, address), {
        limitBytes: null,
        effectiveLimitBytes: "1000",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
      });
    } finally {
      await sdk.updateMailAccount(instance, address, null);
      await sdk.updateInstance(instance, { limitBytes: null, mailAccountDefaultBytes: null });
    }
    assert.equal((await sdk.readInstance(instance)).limitBytes, null);
    assert.equal((await sdk.readMailAccount(instance, address)).effectiveLimitBytes, null);
  },
);

test(
  "billing protects the Instance limit while allowing Mail Account defaults",
  {
    skip:
      HAKU_TEST_BILLING_MANAGED !== "1" ||
      !HAKU_STORAGE_API_URL ||
      !HAKU_CONTROL_PLANE_SECRET ||
      !HAKU_SEED_INSTANCE_ID,
  },
  async () => {
    assert.ok(HAKU_STORAGE_API_URL && HAKU_CONTROL_PLANE_SECRET && HAKU_SEED_INSTANCE_ID);
    const sdk = storageQuotaClient(new URL(HAKU_STORAGE_API_URL), HAKU_CONTROL_PLANE_SECRET);
    const instance = HAKU_SEED_INSTANCE_ID;
    await assert.rejects(
      sdk.updateInstance(instance, { limitBytes: null, mailAccountDefaultBytes: "1000" }),
      BillingManaged,
    );
    assert.deepEqual(await sdk.readInstance(instance), {
      limitBytes: "5000",
      mailAccountDefaultBytes: null,
      usageBytes: HAKU_TEST_STORAGE_USAGE,
      billingManaged: true,
    });
    await sdk.updateInstance(instance, { mailAccountDefaultBytes: "1000" });
    assert.equal((await sdk.readInstance(instance)).mailAccountDefaultBytes, "1000");
  },
);
