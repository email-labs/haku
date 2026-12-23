import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import { expect, type Page } from "@playwright/test";

import {
  addUser,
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
const selector = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Domain: ${name}` });
const checked = (page: Page) => expect(page.getByText("Checking the records")).toBeHidden();

/** Adds a domain with the management API: the console cannot yet. */
const add = (page: Page, path: string, body: Record<string, string>) =>
  page.evaluate(
    async ([to, json]) => {
      const { status } = await fetch(to, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: json,
      });
      return status;
    },
    [path, JSON.stringify(body)] as const,
  );

test("a User browses the Domains of each domain they choose", async ({ page, context }) => {
  await signInAs(page, administrator.email);
  await expect(home(page)).toBeVisible();
  const linkedName = "linked.example.test";
  const list = new URL(page.url()).pathname;
  const [, organizationId = "", instanceId = ""] = list.split("/");

  await test.step("linked Domains are beneath the Primary Domain", async () => {
    expect(await add(page, `/v1/instances/${instanceId}/domains`, { name: linkedName })).toBe(201);
    expect(
      await add(page, `/v1/organizations/${organizationId}/instances`, { domain: "second.test" }),
    ).toBe(201);
    await page.reload();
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
    await expect(home(page)).toBeVisible();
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

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("the sidebar opens from a menu button and no page scrolls sideways", async ({ page }) => {
    await signInAs(page, administrator.email);
    await expect(home(page)).toBeVisible();
    const longName = "a-rather-long-name-for-a-linked-domain.example.test";
    const [, , instanceId = ""] = new URL(page.url()).pathname.split("/");
    expect(await add(page, `/v1/instances/${instanceId}/domains`, { name: longName })).toBe(201);
    await page.reload();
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

    await page.getByRole("link", { name: longName }).click();
    await expect(title(page, longName)).toBeVisible();
    await checked(page);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
  });
});
