import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import { expect, type Page } from "@playwright/test";

import {
  addUser,
  administrator,
  expectAccessible,
  expectNoSidewaysScroll,
  home,
  openPage,
  signInAs,
  test,
  userMenu,
} from "./install";

const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const row = (page: Page, name: string) => page.getByRole("row", { name });
const selector = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Domain: ${name}` });
const checked = (page: Page) => expect(page.getByText("Checking the records")).toBeHidden();

const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const field = (page: Page) => page.getByRole("dialog").getByRole("textbox", { name: "Domain" });

/** Types a name in the open dialog and submits it. */
async function submit(page: Page, name: string) {
  await field(page).fill(name);
  await page.keyboard.press("Enter");
}

/** Adds or links a domain from the Domains page, which leads to the new Domain's page. */
async function addWith(page: Page, action: "Add a domain" | "Link domain", name: string) {
  await page.getByRole("button", { name: action }).click();
  await submit(page, name);
  await expect(title(page, name)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await checked(page);
}

/** Adds or links a domain like `addWith`, and fails when its dialog overflows before or meanwhile. */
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

/** Creates an Organization with the management API, because the console cannot yet. */
const createOrganization = (page: Page, name: string) =>
  page.evaluate(async (body) => {
    const response = await fetch("/v1/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    return response.text();
  }, JSON.stringify({ name }));

test("a User browses the Domains of each domain they choose", async ({ page, context }) => {
  await signInAs(page, administrator.email);
  await expect(home(page)).toBeVisible();
  await openPage(page, "Domains");
  const linkedName = "linked.example.test";
  const list = new URL(page.url()).pathname;
  const [, organizationId = ""] = list.split("/");

  await test.step("linked Domains are beneath the Primary Domain", async () => {
    await addWith(page, "Link domain", linkedName);
    await page.goto(list);
    await addWith(page, "Add a domain", "second.test");
    await page.goto(list);
    const primary = row(page, "example.test Primary");
    const linked = row(page, linkedName);
    await expect(primary).toContainText("Verified");
    await expect(linked).toContainText("Linked");
    await expect(linked).toContainText("Not verified yet");
    // Other tests may have added Domains of their own.
    const rows = await page.getByRole("row").allInnerTexts();
    const position = (text: string) => rows.findIndex((shown) => shown.includes(text));
    expect(position("Primary")).toBeGreaterThan(-1);
    expect(position("Primary")).toBeLessThan(position(linkedName));
    await expect(page.getByText("second.test")).toBeHidden();
    await expectAccessible(page);
  });

  await test.step("the domain selector is searched and changed from the keyboard", async () => {
    await selector(page, "example.test").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("option")).toHaveCount(2);
    await expect(page.getByRole("option", { name: "second.test" })).toContainText(
      "Not verified yet",
    );
    await expectAccessible(page);
    await page.keyboard.type("nothing");
    await expect(page.getByText("No domain matches.")).toBeVisible();
    await page.getByRole("combobox", { name: "Find a domain" }).fill("second");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(selector(page, "second.test, Not verified yet")).toBeVisible();
    await expect(title(page, "Domains")).toBeVisible();
    await expect(row(page, "second.test")).toBeVisible();
    await expect(row(page, "example.test")).toBeHidden();
  });

  await test.step("Back returns to the earlier domain, and another tab keeps its own", async () => {
    const other = await context.newPage();
    await other.goto(page.url());
    await expect(row(other, "second.test")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(list);
    await expect(row(page, linkedName)).toBeVisible();
    await other.reload();
    await expect(row(other, "second.test")).toBeVisible();
    await other.close();
  });

  await page.getByRole("link", { name: "example.test", exact: true }).click();
  await expect(title(page, "example.test")).toBeVisible();
  await checked(page);
  const domain = new URL(page.url()).pathname;

  await test.step("from one Domain, another domain opens on its Domains", async () => {
    await selector(page, "example.test").click();
    await page.getByRole("option", { name: "second.test" }).click();
    await expect(row(page, "second.test")).toBeVisible();
    await page.goBack();
    await expect(title(page, "example.test")).toBeVisible();
    await checked(page);
  });

  await test.step("a session that ends leads to sign-in and back to the same page", async () => {
    await context.clearCookies();
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(title(page, "Sign in")).toBeVisible();
    const elsewhere = await context.newPage();
    await signInAs(elsewhere, administrator.email);
    await expect(home(elsewhere)).toBeVisible();
    await elsewhere.close();
    await page.reload();
    await expect(title(page, "example.test")).toBeVisible();
    await expect(page).toHaveURL(domain);
    await checked(page);
  });

  const notFound = async (visitor: Page, address: string) => {
    await visitor.goto(address);
    await expect(title(visitor, "Page not found")).toBeVisible();
    return visitor.locator("body").innerText();
  };
  const shown = new Set<string>();
  await test.step("what does not exist is not found", async () => {
    for (const address of [
      `/${OrganizationId.make()}`,
      `/${organizationId}/${InstanceId.make()}/domains`,
      `${list}/${DomainId.make()}`,
      `/${organizationId}/nowhere`,
      `${list}/nowhere`,
    ]) {
      shown.add(await notFound(page, address));
    }
    await expectAccessible(page);
  });

  await test.step("nor is a Domain at another domain's address", async () => {
    await page.goto(list);
    await selector(page, "example.test").click();
    await page.getByRole("option", { name: "second.test" }).click();
    await expect(row(page, "second.test")).toBeVisible();
    const second = new URL(page.url()).pathname;
    shown.add(await notFound(page, domain.replace(list, second)));
  });

  await test.step("what another User owns looks the same", async () => {
    const grace = await addUser("Grace");
    await context.clearCookies();
    await signInAs(page, grace);
    await expect(title(page, "No organization")).toBeVisible();
    await expectAccessible(page);
    for (const address of [`/${organizationId}`, list, domain]) {
      shown.add(await notFound(page, address));
    }
    expect(shown.size).toBe(1);
  });
});

test("a User adds a domain, links another to it and makes that one primary", async ({ page }) => {
  await signInAs(page, administrator.email);
  await expect(home(page)).toBeVisible();
  const mistake = page.getByRole("dialog").getByRole("alert");

  await test.step("the domain selector offers adding one, from the keyboard too", async () => {
    await selector(page, "example.test").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Find a domain" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(dialog(page, "Add a domain")).toContainText("separate environment");
    await expect(field(page)).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(selector(page, "example.test")).toBeFocused();
  });

  await test.step("a name that Haku refuses is marked beside its field", async () => {
    await openPage(page, "Domains");
    await page.getByRole("button", { name: "Add a domain" }).click();
    for (const name of ["", "not a domain"]) {
      await submit(page, name);
      await expect(mistake).toHaveText("Enter a domain name, such as example.com.");
      await expect(field(page)).toHaveAccessibleDescription(/Enter a domain name/);
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveValue(name);
    }
    await expectAccessible(page);
    await field(page).fill("example.test");
    await expect(mistake).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(mistake).toContainText("already in use");
  });

  await test.step("the new domain opens on its Required Records", async () => {
    await submit(page, "third.test");
    await expect(title(page, "third.test")).toBeVisible();
    await expect(page.getByRole("listitem", { name: "TXT record" })).toBeVisible();
    await expect(selector(page, "third.test, Not verified yet")).toBeVisible();
    await checked(page);
  });

  await test.step("a linked Domain shares what the chosen one has", async () => {
    await page.getByRole("link", { name: "Domains" }).first().click();
    await page.getByRole("button", { name: "Link domain" }).click();
    await expect(dialog(page, "Link domain")).toContainText("share storage with third.test");
    await expect(dialog(page, "Link domain")).toContainText("separate environment");
    await expectAccessible(page);
    await submit(page, "third.test");
    await expect(mistake).toContainText("already on the Domains page");
    await submit(page, "linked.third.test");
    await expect(title(page, "linked.third.test")).toBeVisible();
    await expect(page.getByRole("listitem", { name: "TXT record" })).toBeVisible();
    await expect(selector(page, "third.test")).toBeVisible();
    await checked(page);
  });

  await test.step("the linked Domain is made primary, and names them both", async () => {
    await page.getByRole("link", { name: "Domains" }).first().click();
    const linked = row(page, "linked.third.test");
    await expect(linked).toContainText("Linked");
    await linked.getByRole("button", { name: "Make primary" }).click();
    await expect(selector(page, "linked.third.test")).toBeVisible();
    await expect(page.getByRole("row", { name: /linked\.third\.test Primary/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "linked.third.test" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Make primary" })).toHaveAccessibleName(
      "Make primary: third.test",
    );
    await expect(page.getByRole("row").nth(1)).toContainText("linked.third.test");
    await expectAccessible(page);
    await page.getByRole("link", { name: "third.test", exact: true }).click();
    await expect(title(page, "third.test")).toBeVisible();
    await expect(page.getByText("Primary", { exact: true })).toBeHidden();
    await checked(page);
  });
});

test("an Organization without a domain asks for its first", async ({ page }) => {
  await signInAs(page, await addUser("Hedy"));
  await expect(title(page, "No organization")).toBeVisible();
  const created = await createOrganization(page, "Frequency Hopping");
  const [organizationId] = /org_\w+/.exec(created) ?? [];
  await page.goto(`/${organizationId}`);
  await expect(title(page, "Add your first domain")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add a domain" }).click();
  await expectAccessible(page);

  await submit(page, "example.test");
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
    "This domain is already in use on this server. Enter another one.",
  );
  await submit(page, "hopping.test");
  await expect(title(page, "hopping.test")).toBeVisible();
  await expect(selector(page, "hopping.test")).toBeVisible();
  await checked(page);
});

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
