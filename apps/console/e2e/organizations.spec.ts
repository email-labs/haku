import { expect, type Locator, type Page } from "@playwright/test";

import {
  addUser,
  administrator,
  createOrganization,
  expectAccessible,
  expectNoSidewaysScroll,
  home,
  signInAs,
  test,
  userMenu,
} from "./install";

const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const menuOf = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Organization: ${name}, ` });
const option = (page: Page, name: string) => page.getByRole("option", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Create organization" });
const field = (page: Page) => dialog(page).getByRole("textbox", { name: "Organization name" });
const mainDomain = (page: Page) => page.getByRole("combobox", { name: "Domain: example.test" });

/** Does something that opens another Organization, and waits until it is the active one. */
async function becomesActive(page: Page, act: () => Promise<unknown>) {
  const [response] = await Promise.all([page.waitForResponse("**/organization/set-active"), act()]);
  expect(response.status()).toBe(200);
}

test("a User creates an Organization and switches between those they own", async ({
  page,
  context,
}) => {
  const created = "Notes & Sketches";
  await becomesActive(page, () => signInAs(page, administrator.email));
  await expect(home(page)).toBeVisible();
  const first = page.url();

  await test.step("the menu offers it, from the keyboard too", async () => {
    await userMenu(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Find an organization" })).toBeFocused();
    await expect(option(page, administrator.organization)).toHaveAttribute("aria-selected", "true");
    await expectAccessible(page);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(userMenu(page)).toBeFocused();
  });

  await test.step("the new Organization asks for its first domain", async () => {
    await userMenu(page).click();
    await page.getByRole("button", { name: "Create organization" }).click();
    await page.keyboard.press("Enter");
    await expect(field(page)).toHaveAccessibleDescription(/Enter a name for the organization/);
    await expectAccessible(page);
    await field(page).fill(created);
    await becomesActive(page, () => page.keyboard.press("Enter"));
    await expect(title(page, "Add your first domain")).toBeVisible();
    await expect(dialog(page)).toBeHidden();
    await expect(menuOf(page, created)).toBeVisible();
  });
  const second = page.url();

  await test.step("the console's own address opens the one opened last", async () => {
    await page.goto("/");
    await expect(menuOf(page, created)).toBeVisible();
    await expect(page).toHaveURL(second);
  });

  await test.step("another tab shows another Organization, and each keeps its own", async () => {
    const other = await context.newPage();
    await becomesActive(other, () => other.goto(first));
    await expect(mainDomain(other)).toBeVisible();
    await page.reload();
    await expect(menuOf(page, created)).toBeVisible();
    await expect(page).toHaveURL(second);
    await other.reload();
    await expect(mainDomain(other)).toBeVisible();
    await expect(other).toHaveURL(first);
    await other.close();
  });

  await test.step("the next sign-in opens it too, also after signing out", async () => {
    await becomesActive(page, () => page.goto(second));
    await menuOf(page, created).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(title(page, "Sign in")).toBeVisible();
    await signInAs(page, administrator.email);
    await expect(menuOf(page, created)).toBeVisible();
    await expect(page).toHaveURL(second);
  });

  await test.step("the menu finds the first one and leads back to it", async () => {
    await menuOf(page, created).click();
    const search = page.getByRole("combobox", { name: "Find an organization" });
    await search.fill("nothing");
    await expect(page.getByText("No organization matches.")).toBeVisible();
    await search.fill("analytical");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await becomesActive(page, () => page.keyboard.press("Enter"));
    await expect(mainDomain(page)).toBeVisible();
    await expect(home(page)).toBeVisible();
    await page.goto("/");
    await expect(mainDomain(page)).toBeVisible();
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  /** Fails when an element, or anything in it, sticks out of the screen. */
  async function expectWithin(page: Page, element: Locator) {
    const { overflow, left, right, width } = await element.evaluate((shown) => ({
      overflow: shown.scrollWidth - shown.clientWidth,
      left: shown.getBoundingClientRect().left,
      right: shown.getBoundingClientRect().right,
      width: document.documentElement.clientWidth,
    }));
    expect(overflow).toBe(0);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
    await expectNoSidewaysScroll(page);
  }

  test("the longest name fits the menu and the dialog", async ({ page }) => {
    await signInAs(page, await addUser("Joan"));
    await expect(title(page, "No organization")).toBeVisible();
    await page.goto(`/${await createOrganization(page, "Code Breaking")}`);
    await expect(title(page, "Add your first domain")).toBeVisible();
    // The longest that the management API takes, with nowhere to break.
    const longName = "o".repeat(200);

    await page.getByRole("button", { name: "Open menu" }).click();
    await menuOf(page, "Code Breaking").click();
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(field(page)).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await field(page).fill(longName);

    const answer = Promise.withResolvers<void>();
    await page.route("**/v1/organizations", async (route) => {
      if (route.request().method() === "POST") {
        await answer.promise;
      }
      await route.continue();
    });
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByText(`Creating ${longName}`)).toBeVisible();
    await expectWithin(page, dialog(page));
    await expectAccessible(page);
    answer.resolve();
    await expect(dialog(page)).toBeHidden();
    await expect(title(page, "Add your first domain")).toBeVisible();
    await page.unroute("**/v1/organizations");

    await page.getByRole("button", { name: "Open menu" }).click();
    await menuOf(page, longName).click();
    await expect(option(page, longName)).toBeVisible();
    await expectWithin(page, page.getByRole("dialog", { name: "Organizations" }));
    await expectAccessible(page);
    await option(page, "Code Breaking").click();
    await expect(page.getByRole("dialog")).toBeHidden();

    await page.getByRole("button", { name: "Open menu" }).click();
    await menuOf(page, "Code Breaking").click();
    await page.getByRole("button", { name: "Create organization" }).click();
    await page.route("**/v1/organizations", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await field(page).fill("p".repeat(200));
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByText(/Haku did not confirm/)).toBeVisible();
    await expectWithin(page, dialog(page));
    await expectAccessible(page);
  });
});
