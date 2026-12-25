import { expect, type Page } from "@playwright/test";

import {
  administrator,
  expectAccessible,
  expectNoSidewaysScroll,
  home,
  signInAs,
  test,
  userMenu,
} from "./install";

const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const row = (page: Page, name: string) => page.getByRole("row", { name });
const checked = (page: Page) => expect(page.getByText("Checking the records")).toBeHidden();
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const field = (page: Page) => page.getByRole("dialog").getByRole("textbox", { name: "Domain" });

/** Types a name in the open dialog and submits it. */
async function submit(page: Page, name: string) {
  await field(page).fill(name);
  await page.keyboard.press("Enter");
}

/** Adds or links a domain, and fails when its dialog overflows before or meanwhile. */
async function addSlowly(page: Page, action: "Add a domain" | "Link domain", name: string) {
  const answer = Promise.withResolvers<void>();
  await page.route(/\/v1\/\w+\/\w+\/(instances|domains)$/, async (route) => {
    if (route.request().method() === "POST") {
      await answer.promise;
    }
    await route.continue();
  });
  const expectWithin = async () => {
    const { overflow, left, right, width } = await dialog(page, action).evaluate((element) => ({
      overflow: element.scrollWidth - element.clientWidth,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      width: document.documentElement.clientWidth,
    }));
    expect(overflow).toBe(0);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
  };
  await page.getByRole("button", { name: action }).click();
  await expect(field(page)).toBeFocused();
  await expectWithin();
  await submit(page, name);
  await expect(page.getByRole("dialog").getByText(`Looking up ${name}`)).toBeVisible();
  await expectWithin();
  await expectAccessible(page);
  answer.resolve();
  await expect(title(page, name)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await checked(page);
  await page.unroute(/\/v1\/\w+\/\w+\/(instances|domains)$/);
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("the sidebar opens from a menu button and no page scrolls sideways", async ({ page }) => {
    await signInAs(page, administrator.email);
    await expect(home(page)).toBeVisible();
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Domains" }).click();
    await expect(title(page, "Domains")).toBeVisible();
    const longName = "a-rather-long-name-for-a-linked-domain.example.test";
    const list = page.url();
    await page.getByRole("button", { name: "Link domain" }).click();
    await expect(dialog(page, "Link domain")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await submit(page, longName);
    await expect(title(page, longName)).toBeVisible();
    await checked(page);
    await page.goto(list);
    await expect(row(page, longName)).toContainText("Not verified yet");
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);

    await expect(userMenu(page)).toBeHidden();
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(userMenu(page)).toContainText(administrator.email);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.getByRole("dialog").getByRole("link", { name: "Domains" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    await page.getByRole("button", { name: "Open menu" }).click();
    await page
      .getByRole("dialog")
      .getByRole("combobox", { name: /^Domain:/ })
      .click();
    await page.getByRole("button", { name: "Add a domain" }).last().click();
    await expect(field(page)).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    await page.getByRole("link", { name: longName }).click();
    await expect(title(page, longName)).toBeVisible();
    await checked(page);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);

    // The longest label that DNS allows, which has nowhere to break.
    const primaryName = `${"p".repeat(63)}.test`;
    await page.goto(list);
    await addSlowly(page, "Add a domain", primaryName);
    await page.goto(new URL("./", page.url()).pathname.replace(/\/$/, ""));
    await expect(row(page, primaryName)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await addSlowly(page, "Link domain", `${"l".repeat(63)}.test`);
  });
});
