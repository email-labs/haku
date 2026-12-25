import { expect } from "@playwright/test";

import { expectAccessible, home, openPage, test, withoutCompute } from "./install";
import {
  add,
  askToDelete,
  button,
  confirmation,
  createMailAccount,
  inDialog,
  selector,
  start,
  title,
  verify,
} from "./settings-helpers";

// A trace records the answer that has a Mail Account's password.
test.use({ trace: "off" });

test("a User deletes a domain with everything in it", async ({ page }) => {
  await start(page, "Dorothy", "Vitamins", "insulin.test");
  const insulin = page.url();
  const addresses = [insulin, insulin.replace(/domains\/.*/, "mail-accounts")];
  await test.step("it has another Domain and a Mail Account", async () => {
    const records = await verify(page, "insulin.test");
    await createMailAccount(page, "crowfoot@insulin.test");
    await openPage(page, "Domains");
    await add(page, "Link domain", "cobalamin.test");
    addresses.push(page.url());
    await openPage(page, "Domains");
    await add(page, "Add a domain", "ribosome.test");
    await verify(page, "ribosome.test", records);
    await createMailAccount(page, "yonath@ribosome.test");
  });
  await selector(page, "ribosome.test").click();
  await page.getByRole("option", { name: "insulin.test" }).click();
  await expect(page.getByRole("row", { name: "crowfoot@insulin.test" })).toBeVisible();
  await openPage(page, "Settings");

  await test.step("a deletion that fails halfway can be repeated", async () => {
    await button(page, "Delete everything").click();
    await confirmation(page).getByRole("textbox").fill("insulin.test");
    await withoutCompute(async () => {
      await page.keyboard.press("Enter");
      await expect(confirmation(page)).toContainText(
        "Haku did not confirm that insulin.test is deleted",
        { timeout: 40_000 },
      );
      await expectAccessible(page);
      await inDialog(page, "Cancel").click();
      await expect(selector(page, "insulin.test, Not verified yet")).toBeVisible();
      await page.reload();
      await expect(selector(page, "insulin.test, Not verified yet")).toBeVisible();
    });
  });

  await test.step("deleting it leads to the domain that is left", async () => {
    await button(page, "Delete everything").click();
    await confirmation(page).getByRole("textbox").fill("insulin.test");
    await inDialog(page, "Delete everything").click();
    await expect(home(page)).toBeVisible();
    await expect(confirmation(page)).toBeHidden();
    await expect(page.getByRole("row", { name: "yonath@ribosome.test" })).toBeVisible();
    await selector(page, "ribosome.test").click();
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Escape");
  });

  await test.step("its Domains and Mail Accounts are gone, and nothing else", async () => {
    const ribosome = page.url();
    for (const address of addresses) {
      await page.goto(address);
      await expect(title(page, "Page not found")).toBeVisible();
    }
    await page.goto(ribosome);
    await expect(page.getByRole("row", { name: "yonath@ribosome.test" })).toBeVisible();
    await openPage(page, "Domains");
    await page.getByRole("link", { name: "ribosome.test", exact: true }).click();
    await expect(page.getByText("ribosome.test is verified")).toBeVisible();
  });

  await test.step("deleting the only one asks for a domain", async () => {
    await askToDelete(page, "ribosome.test");
    await confirmation(page).getByRole("textbox").fill("ribosome.test");
    await page.keyboard.press("Enter");
    await expect(title(page, "Add your first domain")).toBeVisible();
    await expect(confirmation(page)).toBeHidden();
    await expectAccessible(page);
    // Both names are free again.
    await add(page, "Add a domain", "insulin.test");
    await openPage(page, "Domains");
    await add(page, "Link domain", "cobalamin.test");
  });
});
