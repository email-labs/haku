/** Exercises the deployed management API through its SDK with a seeded Instance and Mail Account. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { InstanceId, MailAccountId } from "@haku/id";
import { managementClient } from "@haku/sdk/management";

import { skipWithoutLiveCompute } from "./settings";

const {
  CI,
  HAKU_STORAGE_API_URL,
  HAKU_MANAGEMENT_API_KEY,
  HAKU_SEED_INSTANCE_ID,
  HAKU_SEED_MAIL_ACCOUNT_ID,
  HAKU_TEST_STORAGE_USAGE = "0",
} = process.env;

await test(
  "storage limit updates and clears round-trip through the SDK with Compute usage",
  {
    skip: skipWithoutLiveCompute(
      {
        HAKU_STORAGE_API_URL,
        HAKU_MANAGEMENT_API_KEY,
        HAKU_SEED_INSTANCE_ID,
        HAKU_SEED_MAIL_ACCOUNT_ID,
      },
      Boolean(CI),
    ),
  },
  async () => {
    assert.ok(
      HAKU_STORAGE_API_URL &&
        HAKU_MANAGEMENT_API_KEY &&
        InstanceId.is(HAKU_SEED_INSTANCE_ID) &&
        MailAccountId.is(HAKU_SEED_MAIL_ACCOUNT_ID),
    );
    const sdk = managementClient(
      new URL(HAKU_STORAGE_API_URL),
      HAKU_MANAGEMENT_API_KEY,
    ).storageQuotas;
    const instance = HAKU_SEED_INSTANCE_ID;
    const mailAccountId = HAKU_SEED_MAIL_ACCOUNT_ID;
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
        params: { mailAccountId },
        payload: { limitBytes: "0" },
      });
      assert.deepEqual(await sdk.readMailAccount({ params: { mailAccountId } }), {
        limitBytes: "0",
        effectiveLimitBytes: "0",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
      });
      await sdk.updateMailAccount({
        params: { mailAccountId },
        payload: { limitBytes: null },
      });
      assert.deepEqual(await sdk.readMailAccount({ params: { mailAccountId } }), {
        limitBytes: null,
        effectiveLimitBytes: "1000",
        usageBytes: HAKU_TEST_STORAGE_USAGE,
      });
    } finally {
      await sdk.updateMailAccount({
        params: { mailAccountId },
        payload: { limitBytes: null },
      });
      await sdk.updateInstance({
        params: { instanceId: instance },
        payload: { limitBytes: null, mailAccountDefaultBytes: null },
      });
    }
    assert.equal((await sdk.readInstance({ params: { instanceId: instance } })).limitBytes, null);
    assert.equal(
      (await sdk.readMailAccount({ params: { mailAccountId } })).effectiveLimitBytes,
      null,
    );
  },
);
