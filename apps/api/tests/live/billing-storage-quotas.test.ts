/** Exercises the billing write path through its client against the deployed management API. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { InstanceId, MailAccountId } from "@haku/id";
import { BillingManagedError } from "@haku/sdk/errors";
import { managementClient } from "@haku/sdk/management";

import { billingStorageQuotaClient } from "../../src/billing-storage-quotas-client";
import { skipWithoutLiveCompute } from "./settings";

const {
  CI,
  HAKU_STORAGE_API_URL,
  HAKU_MANAGEMENT_API_KEY,
  HAKU_CONTROL_PLANE_SECRET,
  HAKU_BILLING_SECRET,
  HAKU_SEED_INSTANCE_ID,
  HAKU_SEED_MAIL_ACCOUNT_ID,
  HAKU_TEST_STORAGE_USAGE = "0",
} = process.env;

const skip = skipWithoutLiveCompute(
  {
    HAKU_STORAGE_API_URL,
    HAKU_MANAGEMENT_API_KEY,
    HAKU_CONTROL_PLANE_SECRET,
    HAKU_BILLING_SECRET,
    HAKU_SEED_INSTANCE_ID,
    HAKU_SEED_MAIL_ACCOUNT_ID,
  },
  Boolean(CI),
);

const clients = () => {
  assert.ok(
    HAKU_STORAGE_API_URL &&
      HAKU_MANAGEMENT_API_KEY &&
      HAKU_CONTROL_PLANE_SECRET &&
      HAKU_BILLING_SECRET &&
      InstanceId.is(HAKU_SEED_INSTANCE_ID) &&
      MailAccountId.is(HAKU_SEED_MAIL_ACCOUNT_ID),
  );
  const origin = new URL(HAKU_STORAGE_API_URL);
  return {
    users: managementClient(origin, HAKU_MANAGEMENT_API_KEY).storageQuotas,
    billing: billingStorageQuotaClient(origin, HAKU_BILLING_SECRET),
    wrongBilling: billingStorageQuotaClient(origin, HAKU_CONTROL_PLANE_SECRET),
    wrongUsersBilling: managementClient(origin, HAKU_BILLING_SECRET).storageQuotas,
    wrongUsersControlPlane: managementClient(origin, HAKU_CONTROL_PLANE_SECRET).storageQuotas,
    instance: HAKU_SEED_INSTANCE_ID,
    mailAccountId: HAKU_SEED_MAIL_ACCOUNT_ID,
  };
};

await test(
  "the billing plan sets the Instance limit, which Users can no longer change",
  { skip },
  async () => {
    const { users, billing, instance, mailAccountId } = clients();
    try {
      await users.updateInstance({
        params: { instanceId: instance },
        payload: { mailAccountDefaultBytes: null },
      });
      await billing.setPlanLimit(instance, "5000");
      assert.deepEqual(await users.readInstance({ params: { instanceId: instance } }), {
        limitBytes: "5000",
        mailAccountDefaultBytes: null,
        usageBytes: HAKU_TEST_STORAGE_USAGE,
        billingManaged: true,
      });

      await assert.rejects(
        users.updateInstance({ params: { instanceId: instance }, payload: { limitBytes: "9000" } }),
        BillingManagedError,
      );
      await assert.rejects(
        users.updateInstance({
          params: { instanceId: instance },
          payload: { limitBytes: null, mailAccountDefaultBytes: "1000" },
        }),
        BillingManagedError,
      );
      assert.deepEqual(await users.readInstance({ params: { instanceId: instance } }), {
        limitBytes: "5000",
        mailAccountDefaultBytes: null,
        usageBytes: HAKU_TEST_STORAGE_USAGE,
        billingManaged: true,
      });

      await users.updateInstance({
        params: { instanceId: instance },
        payload: { mailAccountDefaultBytes: "1000" },
      });
      await users.updateMailAccount({
        params: { mailAccountId },
        payload: { limitBytes: "200" },
      });
      assert.equal(
        (await users.readInstance({ params: { instanceId: instance } })).mailAccountDefaultBytes,
        "1000",
      );
      assert.equal((await users.readMailAccount({ params: { mailAccountId } })).limitBytes, "200");

      await billing.setPlanLimit(instance, "8000");
      assert.equal(
        (await users.readInstance({ params: { instanceId: instance } })).limitBytes,
        "8000",
      );
    } finally {
      await billing.releasePlanLimit(instance);
      await users.updateMailAccount({
        params: { mailAccountId },
        payload: { limitBytes: null },
      });
      await users.updateInstance({
        params: { instanceId: instance },
        payload: { limitBytes: null, mailAccountDefaultBytes: null },
      });
    }
  },
);

await test(
  "a plan with unlimited storage still protects the Instance limit",
  { skip },
  async () => {
    const { users, billing, instance } = clients();
    try {
      await users.updateInstance({
        params: { instanceId: instance },
        payload: { limitBytes: "7000" },
      });
      await billing.setPlanLimit(instance, null);
      const settings = await users.readInstance({ params: { instanceId: instance } });
      assert.equal(settings.limitBytes, null);
      assert.equal(settings.billingManaged, true);
      await assert.rejects(
        users.updateInstance({ params: { instanceId: instance }, payload: { limitBytes: "1" } }),
        BillingManagedError,
      );
    } finally {
      await billing.releasePlanLimit(instance);
      await users.updateInstance({
        params: { instanceId: instance },
        payload: { limitBytes: null },
      });
    }
  },
);

await test("releasing the plan returns the Instance limit to Users", { skip }, async () => {
  const { users, billing, instance } = clients();
  try {
    await billing.setPlanLimit(instance, "5000");
    await billing.releasePlanLimit(instance);
    assert.deepEqual(await users.readInstance({ params: { instanceId: instance } }), {
      limitBytes: "5000",
      mailAccountDefaultBytes: null,
      usageBytes: HAKU_TEST_STORAGE_USAGE,
      billingManaged: false,
    });
    await users.updateInstance({
      params: { instanceId: instance },
      payload: { limitBytes: "6000" },
    });
    assert.equal(
      (await users.readInstance({ params: { instanceId: instance } })).limitBytes,
      "6000",
    );
  } finally {
    await billing.releasePlanLimit(instance);
    await users.updateInstance({ params: { instanceId: instance }, payload: { limitBytes: null } });
  }
});

await test("billing refuses unknown Instances and invalid limits", { skip }, async () => {
  const { billing } = clients();
  await assert.rejects(billing.setPlanLimit(InstanceId.make(), "5000"), /NotFound/);
  await assert.rejects(billing.releasePlanLimit(InstanceId.make()), /NotFound/);
  await assert.rejects(billing.setPlanLimit(clients().instance, "-1"));
});

await test("each interface accepts only its own credential", { skip }, async () => {
  const { users, billing, wrongBilling, wrongUsersBilling, wrongUsersControlPlane, instance } =
    clients();
  await assert.rejects(wrongBilling.setPlanLimit(instance, "1"), /Unauthorized/);
  await assert.rejects(
    wrongUsersBilling.updateInstance({
      params: { instanceId: instance },
      payload: { limitBytes: "1" },
    }),
    /Unauthorized/,
  );
  await assert.rejects(
    wrongUsersControlPlane.updateInstance({
      params: { instanceId: instance },
      payload: { limitBytes: "1" },
    }),
    /Unauthorized/,
  );
  const settings = await users.readInstance({ params: { instanceId: instance } });
  assert.equal(settings.billingManaged, false);
  assert.equal(settings.limitBytes, null);
  await billing.releasePlanLimit(instance);
});
