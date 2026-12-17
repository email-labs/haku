/** Exercises the billing write path through its client against the deployed management API. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { billingStorageQuotaClient } from "../src/billing-storage-quotas-client";
import { BillingManagedError } from "@haku/sdk/errors";
import { storageQuotaClient } from "@haku/sdk/storage-quotas";

const {
  HAKU_STORAGE_API_URL,
  HAKU_CONTROL_PLANE_SECRET,
  HAKU_BILLING_SECRET,
  HAKU_SEED_INSTANCE_ID,
  HAKU_SEED_MAIL_ADDRESS,
  HAKU_TEST_STORAGE_USAGE = "0",
} = process.env;

const skip =
  !HAKU_STORAGE_API_URL ||
  !HAKU_CONTROL_PLANE_SECRET ||
  !HAKU_BILLING_SECRET ||
  !HAKU_SEED_INSTANCE_ID ||
  !HAKU_SEED_MAIL_ADDRESS;

const clients = () => {
  assert.ok(
    HAKU_STORAGE_API_URL &&
      HAKU_CONTROL_PLANE_SECRET &&
      HAKU_BILLING_SECRET &&
      HAKU_SEED_INSTANCE_ID &&
      HAKU_SEED_MAIL_ADDRESS,
  );
  const origin = new URL(HAKU_STORAGE_API_URL);
  return {
    users: storageQuotaClient(origin, HAKU_CONTROL_PLANE_SECRET),
    billing: billingStorageQuotaClient(origin, HAKU_BILLING_SECRET),
    wrongBilling: billingStorageQuotaClient(origin, HAKU_CONTROL_PLANE_SECRET),
    wrongUsers: storageQuotaClient(origin, HAKU_BILLING_SECRET),
    instance: HAKU_SEED_INSTANCE_ID,
    address: HAKU_SEED_MAIL_ADDRESS,
  };
};

test(
  "the billing plan sets the Instance limit, which Users can no longer change",
  { skip },
  async () => {
    const { users, billing, instance, address } = clients();
    try {
      await billing.setPlanLimit(instance, "5000");
      assert.deepEqual(await users.readInstance(instance), {
        limitBytes: "5000",
        mailAccountDefaultBytes: null,
        usageBytes: HAKU_TEST_STORAGE_USAGE,
        billingManaged: true,
      });

      await assert.rejects(
        users.updateInstance(instance, { limitBytes: "9000" }),
        BillingManagedError,
      );
      await assert.rejects(
        users.updateInstance(instance, { limitBytes: null, mailAccountDefaultBytes: "1000" }),
        BillingManagedError,
      );
      assert.deepEqual(await users.readInstance(instance), {
        limitBytes: "5000",
        mailAccountDefaultBytes: null,
        usageBytes: HAKU_TEST_STORAGE_USAGE,
        billingManaged: true,
      });

      await users.updateInstance(instance, { mailAccountDefaultBytes: "1000" });
      await users.updateMailAccount(instance, address, "200");
      assert.equal((await users.readInstance(instance)).mailAccountDefaultBytes, "1000");
      assert.equal((await users.readMailAccount(instance, address)).limitBytes, "200");

      await billing.setPlanLimit(instance, "8000");
      assert.equal((await users.readInstance(instance)).limitBytes, "8000");
    } finally {
      await billing.releasePlanLimit(instance);
      await users.updateMailAccount(instance, address, null);
      await users.updateInstance(instance, { limitBytes: null, mailAccountDefaultBytes: null });
    }
  },
);

test("a plan with unlimited storage still protects the Instance limit", { skip }, async () => {
  const { users, billing, instance } = clients();
  try {
    await users.updateInstance(instance, { limitBytes: "7000" });
    await billing.setPlanLimit(instance, null);
    const settings = await users.readInstance(instance);
    assert.equal(settings.limitBytes, null);
    assert.equal(settings.billingManaged, true);
    await assert.rejects(users.updateInstance(instance, { limitBytes: "1" }), BillingManagedError);
  } finally {
    await billing.releasePlanLimit(instance);
    await users.updateInstance(instance, { limitBytes: null });
  }
});

test("releasing the plan returns the Instance limit to Users", { skip }, async () => {
  const { users, billing, instance } = clients();
  try {
    await billing.setPlanLimit(instance, "5000");
    await billing.releasePlanLimit(instance);
    assert.deepEqual(await users.readInstance(instance), {
      limitBytes: "5000",
      mailAccountDefaultBytes: null,
      usageBytes: HAKU_TEST_STORAGE_USAGE,
      billingManaged: false,
    });
    await users.updateInstance(instance, { limitBytes: "6000" });
    assert.equal((await users.readInstance(instance)).limitBytes, "6000");
  } finally {
    await billing.releasePlanLimit(instance);
    await users.updateInstance(instance, { limitBytes: null });
  }
});

test("billing refuses unknown Instances and invalid limits", { skip }, async () => {
  const { billing } = clients();
  await assert.rejects(
    billing.setPlanLimit("00000000-0000-4000-8000-000000000000", "5000"),
    /NotFound/,
  );
  await assert.rejects(
    billing.releasePlanLimit("00000000-0000-4000-8000-000000000000"),
    /NotFound/,
  );
  await assert.rejects(billing.setPlanLimit(clients().instance, "-1"));
});

test("each interface accepts only its own secret", { skip }, async () => {
  const { users, billing, wrongBilling, wrongUsers, instance } = clients();
  await assert.rejects(wrongBilling.setPlanLimit(instance, "1"), /Unauthorized/);
  await assert.rejects(wrongUsers.updateInstance(instance, { limitBytes: "1" }), /Unauthorized/);
  const settings = await users.readInstance(instance);
  assert.equal(settings.billingManaged, false);
  assert.equal(settings.limitBytes, null);
  await billing.releasePlanLimit(instance);
});
