import { expect, type Page } from "@playwright/test";

import {
  administrator,
  allLogs,
  expectAccessible,
  expectNoSidewaysScroll,
  home,
  openPage,
  publish,
  receiveMail,
  signInAs,
  test,
} from "./install";

// A trace records the answer that has the password.
test.use({ trace: "off" });

const row = (page: Page, address: string) => page.getByRole("row", { name: address });
const opener = (page: Page) => page.getByRole("button", { name: "Create mail account" });
const form = (page: Page) => page.getByRole("dialog", { name: "Create mail account" });
const field = (page: Page) => form(page).getByRole("textbox", { name: "Address" });
const created = (page: Page) => page.getByRole("dialog", { name: "Mail account created" });
const submit = (page: Page) =>
  form(page).getByRole("button", { name: "Create mail account" }).click();

test("a Mail Account is created and receives mail", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // What the browser sends and logs, where the password must never be.
  const seen: string[] = [];
  page.on("request", (request) => seen.push(request.url(), request.postData() ?? ""));
  page.on("console", (message) => seen.push(message.text()));
  await signInAs(page, administrator.email);
  await expect(home(page)).toBeVisible();

  let ownership = "";
  await test.step("the Domain's mail still goes to an older server", async () => {
    await openPage(page, "Domains");
    await page.getByRole("link", { name: "example.test", exact: true }).click();
    const txt = page.getByRole("listitem", { name: "TXT record", exact: true });
    ownership = await txt.getByRole("textbox", { name: "Value" }).inputValue();
    await expect(page.getByText("Checking the records")).toBeHidden();
    await publish({
      "_haku.example.test.": [[ownership]],
      "example.test.": ["old.example.test."],
    });
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByText("Found instead: old.example.test.")).toBeVisible();
    await openPage(page, "Mail accounts");
  });

  await test.step("without a Mail Account, the page offers to create one", async () => {
    await expect(page.getByText("No mail accounts yet")).toBeVisible();
    await expectAccessible(page);
    await opener(page).click();
    await expect(field(page)).toBeFocused();
    await expectAccessible(page);
  });

  await test.step("only verified Domains are offered", async () => {
    await form(page).getByRole("combobox", { name: "Domain" }).click();
    await expect(page.getByRole("option")).toHaveText(["example.test"]);
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toBeHidden();
    await expect(form(page)).toBeVisible();
  });

  await test.step("an address that cannot exist is marked and kept", async () => {
    await field(page).fill("alex smith");
    await field(page).press("Enter");
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
    await expect(field(page)).toHaveAccessibleDescription(/without spaces/);
    await expect(field(page)).toHaveValue("alex smith");
    await expect(field(page)).toBeFocused();
    await expectAccessible(page);
  });

  const password = await test.step("the password is shown until Done", async () => {
    await field(page).fill("alex");
    await field(page).press("Enter");
    const dialog = created(page);
    const value = (name: string) => dialog.getByRole("textbox", { name });
    await expect(value("Address")).toHaveValue("alex@example.test");
    await expect(value("Server")).toHaveValue("mx.example.test");
    await expect(dialog.getByRole("listitem")).toHaveText([
      "IMAP993TLS",
      "SMTP465TLS",
      "SMTP587STARTTLS",
    ]);
    await expectAccessible(page);

    await page.keyboard.press("Escape");
    await page.mouse.click(2, 2);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          window.addEventListener("popstate", () => setTimeout(resolve), { once: true });
          window.history.back();
        }),
    );
    await expect(page).toHaveURL(/\/mail-accounts$/);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Copy password" }).click();
    await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // Compared outside of `expect`, which prints what it was given.
    expect(copied.length >= 32, "a password was copied").toBe(true);
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    return copied;
  });

  await test.step("the new Mail Account is in the table", async () => {
    await expect(row(page, "alex@example.test")).toContainText("0 GB of 10 GB");
    await expect(opener(page)).toBeFocused();
    await expectAccessible(page);
  });

  await test.step("an address that is taken is marked and kept", async () => {
    await opener(page).click();
    await field(page).fill("alex");
    await submit(page);
    await expect(field(page)).toHaveAccessibleDescription(/alex@example\.test already exists/);
    await expect(field(page)).toHaveValue("alex");
    await expectAccessible(page);
    await field(page).fill("ada");
    await submit(page);
    await created(page).getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("row", { name: "@example.test" })).toHaveText([/^ada@/, /^alex@/]);
  });

  await test.step("a message delivered over SMTP is read over IMAP", async () => {
    const subject = "The first message";
    const message = await receiveMail({ address: "alex@example.test", password, subject });
    expect(message).toContain(`Subject: ${subject}`);
    await page.reload();
    await expect(row(page, "alex@example.test")).toContainText("Under 0.01 GB of 10 GB");
    await expect(row(page, "ada@example.test")).toContainText("0 GB of 10 GB");
  });

  await test.step("the password is nowhere else", async () => {
    const stored = await page.evaluate(async () =>
      JSON.stringify([
        Object.entries(localStorage),
        Object.entries(sessionStorage),
        window.history.state,
        window.name,
        document.documentElement.outerHTML,
      ]),
    );
    // Neither is used at all, so nothing in them has to be read.
    const databases = await page.evaluate(async () => ({
      indexedDb: (await indexedDB.databases()).length,
      caches: (await caches.keys()).length,
    }));
    expect(databases).toEqual({ indexedDb: 0, caches: 0 });
    const cookies = JSON.stringify(await context.cookies());
    const everywhere = [...seen, stored, cookies, await allLogs()];
    // Without the text, which an assertion would print.
    expect(everywhere.filter((text) => text.includes(password)).length).toBe(0);
    expect(seen.some((text) => text.includes("alex@example.test"))).toBe(true);
  });

  await publish({ "_haku.example.test.": [[ownership]], "example.test.": ["mx.example.test."] });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("the page and its dialogs never scroll sideways", async ({ page }) => {
    const address = "a-rather-long-name-for-a-mail-account@example.test";
    await signInAs(page, administrator.email);
    await expect(home(page)).toBeVisible();
    await opener(page).click();
    await expect(field(page)).toBeFocused();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await field(page).fill(address.replace("@example.test", ""));
    await submit(page);
    await expect(created(page)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await created(page).getByRole("button", { name: "Done" }).click();
    await expect(row(page, address)).toContainText("0 GB of 10 GB");
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
  });
});
