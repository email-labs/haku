import { expect, type Page } from "@playwright/test";

import {
  addUser,
  createOrganization,
  expectAccessible,
  expectNoSidewaysScroll,
  home,
  openPage,
  publish,
  signInAs,
  test,
  userMenu,
  withoutCompute,
} from "./install";

// A trace records the answer that has a Mail Account's password.
test.use({ trace: "off" });

const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const confirmation = (page: Page) => page.getByRole("alertdialog");
const inDialog = (page: Page, name: string) =>
  confirmation(page).getByRole("button", { name, exact: true });
const selector = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Domain: ${name}` });
const checked = (page: Page) => expect(page.getByText("Checking the records")).toBeHidden();

/** Adds or links a domain in the open dialog, which leads to its page. */
async function add(page: Page, action: "Add a domain" | "Link domain", name: string) {
  await page.getByRole("button", { name: action }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Domain" }).fill(name);
  await page.keyboard.press("Enter");
  await expect(title(page, name)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await checked(page);
}

/** Opens a Domain's page and asks to delete it. */
async function askToDelete(page: Page, name: string) {
  await openPage(page, "Domains");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(title(page, name)).toBeVisible();
  await checked(page);
  await button(page, "Delete domain").click();
}

/** Publishes what verifies the Domain whose page is open, beside `others`, and has it checked. */
async function verify(page: Page, name: string, others: Parameters<typeof publish>[0] = {}) {
  const ownership = await page
    .getByRole("listitem", { name: "TXT record" })
    .getByRole("textbox", { name: "Value" })
    .inputValue();
  const records = { ...others, [`_haku.${name}.`]: [[ownership]] };
  await publish(records);
  await button(page, "Check now").click();
  await expect(page.getByText(`${name} is verified`)).toBeVisible();
  return records;
}

/** Creates a Mail Account on the open Instance's first verified Domain. */
async function createMailAccount(page: Page, address: string) {
  await openPage(page, "Mail accounts");
  await button(page, "Create mail account").first().click();
  const form = page.getByRole("dialog", { name: "Create mail account" });
  await form.getByRole("textbox", { name: "Address" }).fill(address.replace(/@.*/, ""));
  await page.keyboard.press("Enter");
  const created = page.getByRole("dialog", { name: "Mail account created" });
  await expect(created.getByRole("textbox", { name: "Address" })).toHaveValue(address);
  await created.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("row", { name: address })).toBeVisible();
}

/** Signs in a new User whose Organization has one domain, and opens that domain's page. */
async function start(page: Page, user: string, organization: string, domain: string) {
  await signInAs(page, await addUser(user));
  await expect(title(page, "No organization")).toBeVisible();
  const organizationId = await createOrganization(page, organization);
  await page.goto(`/${organizationId}`);
  await expect(title(page, "Add your first domain")).toBeVisible();
  await add(page, "Add a domain", domain);
  return organizationId;
}

test("a User renames the Organization and copies the IDs", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const organizationId = await start(page, "Mary", "Fossils", "fossils.test");
  await openPage(page, "Settings");
  await expectAccessible(page);
  const [, , instanceId = ""] = new URL(page.url()).pathname.split("/");

  await test.step("both IDs can be copied", async () => {
    for (const [label, id] of [
      ["Organization ID", organizationId],
      ["API ID", instanceId],
    ] as const) {
      await expect(page.getByRole("textbox", { name: label })).toHaveValue(id);
      await button(page, `Copy ${label.toLowerCase()}`).click();
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()), { message: label })
        .toBe(id);
    }
  });

  const name = page.getByRole("textbox", { name: "Name" });
  await test.step("a name that is refused is marked beside its field", async () => {
    await name.fill(" ");
    await name.press("Enter");
    await expect(name).toHaveAccessibleDescription(/Enter a name for the organization/);
    await expect(name).toBeFocused();
    await expectAccessible(page);
  });

  await test.step("the new name shows everywhere", async () => {
    await name.fill("Ichthyosaurs");
    await button(page, "Save name").click();
    await expect(userMenu(page, "Ichthyosaurs")).toBeVisible();
    await expect(button(page, "Save name")).toBeDisabled();
    await expect(name).toHaveValue("Ichthyosaurs");
    await page.reload();
    await expect(name).toHaveValue("Ichthyosaurs");
    await expect(userMenu(page, "Ichthyosaurs")).toBeVisible();
  });
});

/** Sets the open domain's limit to bytes that the console, which takes whole gigabytes, cannot. */
async function setLimit(page: Page, limitBytes: string) {
  const [, , instanceId] = new URL(page.url()).pathname.split("/");
  const status = await page.evaluate(
    async ([path, body]) =>
      (
        await fetch(path, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body,
        })
      ).status,
    [`/v1/instances/${instanceId}/storage-quota`, JSON.stringify({ limitBytes })] as const,
  );
  expect(status).toBe(200);
  await page.reload();
}

test("a User changes the storage limits of a domain", async ({ page }) => {
  await start(page, "Betty", "Compilers", "cobol.test");
  await verify(page, "cobol.test");
  await openPage(page, "Settings");
  const all = page.getByRole("textbox", { name: "All mail together" });
  const each = page.getByRole("textbox", { name: "Each mail account" });
  const unlimited = page.getByRole("switch", { name: "Unlimited All mail together" });
  const saved = () => expect(button(page, "Save limits")).toBeDisabled();

  await test.step("a limit that is refused is marked beside its field", async () => {
    await expect(page.getByText("0 GB, no limit")).toBeVisible();
    await expect(unlimited).toBeChecked();
    await expect(each).toHaveValue("10");
    await each.fill("2.5");
    await each.press("Enter");
    await expect(each).toHaveAccessibleDescription(/Enter a whole number of gigabytes/);
    await expect(each).toBeFocused();
    await expectAccessible(page);
  });

  await test.step("the domain's limit and the default are changed", async () => {
    await each.fill("3");
    await unlimited.click();
    await all.fill("20");
    await button(page, "Save limits").click();
    await expect(page.getByText("0 GB of 20 GB")).toBeVisible();
    await saved();
    await page.reload();
    await expect(all).toHaveValue("20");
    await expect(each).toHaveValue("3");
    await expectAccessible(page);
  });

  await test.step("a Mail Account has the default, or a limit of its own", async () => {
    await createMailAccount(page, "hopper@cobol.test");
    await expect(page.getByRole("row", { name: "hopper@cobol.test" })).toContainText(
      "0 GB of 3 GB",
    );
    await button(page, "Create mail account").first().click();
    const form = page.getByRole("dialog", { name: "Create mail account" });
    await expect(form.getByText(/The default is 3 GB\. .*cannot be unlimited/)).toBeVisible();
    await form.getByRole("textbox", { name: "Address" }).fill("sammet");
    await form.getByRole("switch", { name: "Default Storage limit" }).click();
    await form.getByRole("textbox", { name: "Storage limit" }).fill("7");
    await expectAccessible(page);
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("row", { name: "sammet@cobol.test" })).toContainText(
      "0 GB of 7 GB",
    );
  });

  await test.step("a Mail Account gets another limit, and returns to the default", async () => {
    const row = page.getByRole("row", { name: "hopper@cobol.test" });
    const menu = page.getByRole("button", { name: "Actions: hopper@cobol.test" });
    const dialog = page.getByRole("dialog", { name: "Change storage limit" });
    const own = dialog.getByRole("textbox", { name: "Storage limit" });
    const theDefault = dialog.getByRole("switch", { name: "Default Storage limit" });
    const open = async () => {
      await menu.click();
      await page.getByRole("menuitem", { name: "Change storage limit" }).click();
    };
    await open();
    await expect(dialog).toContainText("hopper@cobol.test");
    await expect(dialog.getByText(/The default is 3 GB\. .*cannot be unlimited/)).toBeVisible();
    await expect(theDefault).toBeChecked();
    await expect(button(page, "Save limit")).toBeDisabled();
    await expectAccessible(page);
    await theDefault.click();
    await own.fill("2.5");
    await own.press("Enter");
    await expect(own).toHaveAccessibleDescription(/Enter a whole number of gigabytes/);
    await expect(own).toBeFocused();
    await expectAccessible(page);
    await own.fill("2");
    await button(page, "Save limit").click();
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
    await expect(row).toContainText("0 GB of 2 GB");
    await page.reload();
    await expect(row).toContainText("0 GB of 2 GB");

    await open();
    await expect(own).toHaveValue("2");
    await theDefault.click();
    await button(page, "Save limit").click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("0 GB of 3 GB");
    await page.reload();
    await expect(row).toContainText("0 GB of 3 GB");
  });

  await test.step("every page says that the storage is full, until the limit is raised", async () => {
    await setLimit(page, "0");
    const alert = page.getByText("cobol.test has no storage left");
    await expect(alert).toBeVisible();
    await expectAccessible(page);
    await openPage(page, "Domains");
    await expect(alert).toBeVisible();
    await page.getByRole("link", { name: "Open Settings" }).click();
    await expect(title(page, "Settings")).toBeVisible();
    await expect(alert).toBeVisible();
    await expect(all).toHaveValue("0");
    await saved();
    await all.fill("5");
    await all.press("Enter");
    await expect(page.getByText("0 GB of 5 GB")).toBeVisible();
    await expect(alert).toBeHidden();
  });
});

test("a User deletes a Domain, once nothing stands in the way", async ({ page }) => {
  await start(page, "Rosalind", "Crystals", "crystal.test");
  await openPage(page, "Domains");
  await add(page, "Link domain", "helix.test");

  await test.step("a Domain with Mail Accounts says to delete them first", async () => {
    await verify(page, "helix.test");
    await createMailAccount(page, "photo51@helix.test");
    await askToDelete(page, "helix.test");
    await expect(confirmation(page)).toContainText("Delete helix.test?");
    await expect(inDialog(page, "Cancel")).toBeFocused();
    await expectAccessible(page);
    await inDialog(page, "Delete domain").click();
    await expect(confirmation(page)).toContainText("helix.test has mail accounts");
    await expect(inDialog(page, "Close")).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press("Enter");
    await expect(confirmation(page)).toBeHidden();
    await expect(button(page, "Delete domain")).toBeFocused();
    await button(page, "Delete domain").click();
    await inDialog(page, "Delete domain").click();
    await confirmation(page).getByRole("link", { name: "Open mail accounts" }).click();
    await expect(page.getByRole("row", { name: "photo51@helix.test" })).toBeVisible();
    await expect(confirmation(page)).toBeHidden();
  });

  await test.step("a Primary Domain offers making another one primary", async () => {
    await askToDelete(page, "crystal.test");
    await expect(confirmation(page)).toContainText("crystal.test is the primary domain");
    await expectAccessible(page);
    await inDialog(page, "Make primary: helix.test").click();
    await expect(confirmation(page)).toContainText("Delete crystal.test?");
    await expect(inDialog(page, "Cancel")).toBeFocused();
    await expect(page.getByRole("combobox", { includeHidden: true }).first()).toContainText(
      "helix.test",
    );
  });

  await test.step("a Domain without Mail Accounts is deleted after a confirmation", async () => {
    await inDialog(page, "Delete domain").click();
    await expect(title(page, "Domains")).toBeVisible();
    await expect(page.getByRole("link", { name: "helix.test", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "crystal.test", exact: true })).toBeHidden();
    await expect(confirmation(page)).toBeHidden();
    await expectAccessible(page);
  });

  await test.step("the last Domain asks to delete everything", async () => {
    await askToDelete(page, "helix.test");
    await expect(confirmation(page)).toContainText("its domains, its mail accounts and all of");
    await expect(confirmation(page).getByRole("textbox")).toBeFocused();
    await expect(inDialog(page, "Delete everything")).toBeDisabled();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(confirmation(page)).toBeHidden();
  });
});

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

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("Settings and the confirmations fit long names", async ({ page }) => {
    // The longest label that DNS allows, which has nowhere to break.
    const primary = `${"s".repeat(63)}.test`;
    const linked = `${"t".repeat(63)}.test`;
    await start(page, "Emmy", "Rings", primary);
    await verify(page, primary);
    const domain = page.url();
    const expectFits = async () => {
      await expectNoSidewaysScroll(page);
      expect(
        await confirmation(page).evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBe(0);
      await expectAccessible(page);
    };
    await button(page, "Delete domain").click();
    await expect(confirmation(page).getByRole("textbox")).toBeFocused();
    await expectFits();
    await inDialog(page, "Cancel").click();
    await page.getByRole("link", { name: "Domains" }).first().click();
    await add(page, "Link domain", linked);
    await expectNoSidewaysScroll(page);
    await button(page, "Delete domain").click();
    await expect(confirmation(page)).toContainText(`Delete ${linked}?`);
    await expectFits();
    await inDialog(page, "Cancel").click();
    await page.goto(domain);
    await checked(page);
    await button(page, "Delete domain").click();
    await expect(confirmation(page)).toContainText("is the primary domain");
    await expectFits();
    await inDialog(page, "Cancel").click();

    await button(page, "Open menu").click();
    await page.getByRole("dialog").getByRole("link", { name: "Settings" }).click();
    await expect(title(page, "Settings")).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Each mail account" })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    // The most that the API takes, and nothing at all, which makes the domain full.
    await setLimit(page, "9223372036854775807");
    await expect(page.getByText("0 GB of 9,223,372,036.85 GB")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await setLimit(page, "0");
    await expect(page.getByText(`${primary} has no storage left`)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    const settings = page.url();
    await page.goto(settings.replace("settings", "mail-accounts"));
    await button(page, "Create mail account").click();
    const form = page.getByRole("dialog", { name: "Create mail account" });
    await expect(form.getByText(/The default is 10 GB/)).toBeVisible();
    expect(await form.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await page.goto(settings);
    await button(page, "Delete everything").click();
    await expect(confirmation(page).getByRole("textbox")).toBeFocused();
    await expectFits();
  });
});
