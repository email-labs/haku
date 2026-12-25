import { expect, type Page } from "@playwright/test";

import { addUser, createOrganization, openPage, publish, signInAs } from "./install";

export const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const confirmation = (page: Page) => page.getByRole("alertdialog");
export const inDialog = (page: Page, name: string) =>
  confirmation(page).getByRole("button", { name, exact: true });
export const selector = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Domain: ${name}` });
export const checked = (page: Page) => expect(page.getByText("Checking the records")).toBeHidden();

/** Adds or links a domain in the open dialog, which leads to its page. */
export async function add(page: Page, action: "Add a domain" | "Link domain", name: string) {
  await page.getByRole("button", { name: action }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Domain" }).fill(name);
  await page.keyboard.press("Enter");
  await expect(title(page, name)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await checked(page);
}

/** Opens a Domain's page and asks to delete it. */
export async function askToDelete(page: Page, name: string) {
  await openPage(page, "Domains");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(title(page, name)).toBeVisible();
  await checked(page);
  await button(page, "Delete domain").click();
}

/** Publishes what verifies the Domain whose page is open, beside `others`, and has it checked. */
export async function verify(page: Page, name: string, others: Parameters<typeof publish>[0] = {}) {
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
export async function createMailAccount(page: Page, address: string) {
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
export async function start(page: Page, user: string, organization: string, domain: string) {
  await signInAs(page, await addUser(user));
  await expect(title(page, "No organization")).toBeVisible();
  const organizationId = await createOrganization(page, organization);
  await page.goto(`/${organizationId}`);
  await expect(title(page, "Add your first domain")).toBeVisible();
  await add(page, "Add a domain", domain);
  return organizationId;
}
