import { expect, type Locator, type Page } from "@playwright/test";

import {
  administrator,
  expectAccessible,
  expectNoSidewaysScroll,
  home,
  openPage,
  signInAs,
  test,
} from "./install";

const title = (page: Page, name: string) => page.getByRole("heading", { name, level: 1 });
const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const field = (page: Page) => palette(page).getByRole("combobox", { name: "Command palette" });
const option = (page: Page, name: string) => palette(page).getByRole("option", { name });
const searchButton = (page: Page) => page.getByRole("button", { name: "Search", exact: true });
const menuButton = (page: Page) => page.getByRole("button", { name: "Open menu" });
const selector = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Domain: ${name}` });
const checked = (page: Page) => expect(page.getByText("Checking the records")).toBeHidden();

/** Opens the palette with its shortcut and types in it. */
async function search(page: Page, text: string) {
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(text);
}

/** Opens the first match, once it is the one that a screen reader is told about. */
async function openFirst(page: Page, name: string) {
  await expect(option(page, name)).toHaveAttribute("aria-selected", "true");
  const id = await option(page, name).getAttribute("id");
  await expect(field(page)).toHaveAttribute("aria-activedescendant", id ?? "");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
}

/** Checks how an option is drawn: filled with a caret while selected, ticked when it is the open one. */
async function expectLook(
  shown: Locator,
  { selected, checked }: { readonly selected: boolean; readonly checked: boolean },
) {
  const transparent = "rgba(0, 0, 0, 0)";
  const fill = expect(shown);
  await (selected ? fill.not : fill).toHaveCSS("background-color", transparent);
  const [caret, tick] = [shown.locator("> :first-child"), shown.locator("> :last-child")];
  await expect(caret).toHaveCSS("visibility", selected ? "visible" : "hidden");
  await expect(tick).toHaveCSS("opacity", checked ? "1" : "0");
}

/** Adds a domain in the dialog that is open, which leads to its page. */
async function add(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name: "Add a domain" });
  await expect(dialog.getByRole("textbox", { name: "Domain" })).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(title(page, name)).toBeVisible();
  await expect(dialog).toBeHidden();
  await checked(page);
}

test("a User reaches pages, domains and actions from the keyboard", async ({ page }) => {
  await signInAs(page, administrator.email);
  await expect(home(page)).toBeVisible();

  await test.step("it opens from the search field and lists what there is", async () => {
    const links = await page.getByRole("navigation").getByRole("link").allInnerTexts();
    // Without the mark that each link draws before its name.
    const pages = links.map((text) => text.replace("›", "").trim());
    expect(pages).toContain("Mail accounts");
    await searchButton(page).click();
    await expect(field(page)).toBeFocused();
    for (const name of [...pages, "Create mail account", "Add a domain", "Link domain"]) {
      await expect(palette(page).getByRole("option", { name, exact: true })).toBeVisible();
    }
    await expect(option(page, "example.test").first()).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();
    await expect(searchButton(page)).toBeFocused();
  });

  await test.step("a search without a match says so", async () => {
    await search(page, "nothing like it");
    await expect(palette(page).getByRole("status")).toHaveText("Nothing matches.");
    await expect(palette(page).getByRole("option")).toHaveCount(0);
    await expectAccessible(page);
    await page.keyboard.press("Control+k");
    await expect(palette(page)).toBeHidden();
    await expect(searchButton(page)).toBeFocused();
  });

  await test.step("a page opens, and has the focus", async () => {
    await search(page, "domains");
    await openFirst(page, "Domains");
    await expect(title(page, "Domains")).toBeVisible();
    await expect(page.getByRole("main")).toBeFocused();
  });

  await test.step("a domain is added, and another one chosen", async () => {
    await search(page, "add");
    await openFirst(page, "Add a domain");
    await add(page, "palette.test");
    await openPage(page, "Settings");
    await search(page, "example.test");
    await openFirst(page, "example.test");
    await expect(selector(page, "example.test")).toBeVisible();
    await expect(title(page, "Settings")).toBeVisible();
    await search(page, ".test");
    await expectLook(option(page, "example.test"), { selected: true, checked: true });
    await expectLook(option(page, "palette.test"), { selected: false, checked: false });
    await page.keyboard.press("Control+a");
    await page.keyboard.type("palette.test");
    await expectLook(option(page, "palette.test"), { selected: true, checked: false });
    await expect(option(page, "palette.test")).toContainText("Not verified yet");
    await openFirst(page, "palette.test");
    await expect(selector(page, "palette.test, Not verified yet")).toBeVisible();
    await expect(title(page, "Settings")).toBeVisible();
  });

  await test.step("a Mail Account needs a verified Domain first", async () => {
    await search(page, "create mail");
    await openFirst(page, "Create mail account");
    await expect(page.getByText("Verify your domain first")).toBeVisible();
    await expect(page.getByRole("main")).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await test.step("an action opens its dialog, which the palette does not cover", async () => {
    await search(page, "example.test");
    await openFirst(page, "example.test");
    await expect(selector(page, "example.test")).toBeVisible();
    // From its own page and from another one.
    for (const from of ["Mail accounts", "Settings"]) {
      await openPage(page, from);
      await search(page, "create mail");
      await openFirst(page, "Create mail account");
      const form = page.getByRole("dialog", { name: "Create mail account" });
      const address = form.getByRole("textbox", { name: "Address" });
      await expect(address).toBeFocused();
      await page.keyboard.type("alex");
      await page.keyboard.press("Control+k");
      await expect(address).toBeFocused();
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await expect(address).toHaveValue("alex");
      await page.keyboard.press("Escape");
      await expect(form).toBeHidden();
      await expect(page.locator("main:focus, main :focus")).toHaveCount(1);
    }
    for (const from of ["Domains", "Settings"]) {
      await openPage(page, from);
      await search(page, "link");
      await openFirst(page, "Link domain");
      const form = page.getByRole("dialog", { name: "Link domain" });
      await expect(form.getByRole("textbox", { name: "Domain" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(form).toBeHidden();
      await expect(page.locator("main:focus, main :focus")).toHaveCount(1);
    }
  });

  await test.step("it does not cover a menu either", async () => {
    await selector(page, "example.test").click();
    await expect(page.getByRole("combobox", { name: "Find a domain" })).toBeFocused();
    await page.keyboard.press("Control+k");
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Find a domain" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Domains" })).toBeHidden();
    await expect(palette(page)).toBeHidden();
  });

  await test.step("a dismissed dialog returns the focus to where the palette opened", async () => {
    await searchButton(page).focus();
    await search(page, "add");
    await openFirst(page, "Add a domain");
    await expect(page.getByRole("dialog").getByRole("textbox", { name: "Domain" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(searchButton(page)).toBeFocused();
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("the search field in the menu opens the palette in its place", async ({ page }) => {
    await signInAs(page, administrator.email);
    await expect(home(page)).toBeVisible();
    const open = async () => {
      await menuButton(page).tap();
      await searchButton(page).tap();
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await expect(field(page)).toBeFocused();
    };

    await open();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await field(page).fill("nothing like it");
    await expect(palette(page).getByRole("status")).toHaveText("Nothing matches.");
    await palette(page).getByRole("button", { name: "Close" }).tap();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();

    await open();
    await option(page, "Add a domain").tap();
    // The longest label that DNS allows, which has nowhere to break.
    const longName = `${"q".repeat(63)}.test`;
    await add(page, longName);

    await open();
    await field(page).fill("qqq");
    const { overflow, left, right, bottom, width, height } = await option(page, longName).evaluate(
      (element) => ({
        overflow: element.scrollWidth - element.clientWidth,
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        bottom: element.getBoundingClientRect().bottom,
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      }),
    );
    expect(overflow).toBe(0);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
    expect(bottom).toBeLessThanOrEqual(height);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await option(page, longName).tap();
    await expect(palette(page)).toBeHidden();
    await expect(page.getByRole("main")).toBeFocused();
  });
});
