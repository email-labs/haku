import { expect, type Locator, type Page } from "@playwright/test";

import {
  administrator,
  apiLog,
  expectAccessible,
  haku,
  home,
  openPage,
  publish,
  test,
  userMenu,
} from "./install";

const step = (page: Page, title: string) => page.getByRole("heading", { name: title, level: 1 });
const field = (page: Page | Locator, name: string) => page.getByRole("textbox", { name });
const record = (page: Page, type: string) =>
  page.getByRole("listitem", { name: `${type} record`, exact: true });
const press = (page: Page, name: string) => page.getByRole("button", { name }).click();

test("a fresh install is set up through the link in the log", async ({ page, context }) => {
  // The whole of setup in one go takes over 20 seconds, too near the usual limit of 30.
  test.setTimeout(90_000);
  await test.step("without a link, setup says where to find one", async () => {
    await page.goto("/");
    await expect(step(page, "Open the setup link")).toBeVisible();
    await expect(field(page, "Find the link in the log")).toHaveValue("docker compose logs api");
    await expectAccessible(page);
    await page.goto("/setup#token=unknown");
    await expect(page.getByText("This setup link does not work")).toBeVisible();
    await expectAccessible(page);
  });

  const link = /^http:\S+\/setup#token=\S+$/m.exec(await apiLog())?.[0] ?? "";
  const rival = await context.newPage();

  await test.step("the intro is still when reduced motion is preferred", async () => {
    await page.goto(link);
    await expect(step(page, "Welcome to Haku.")).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await expectAccessible(page);
  });

  await test.step("the Administrator step marks its mistakes", async () => {
    await expect(step(page, "Create the administrator")).toBeVisible();
    await expect(field(page, "Name")).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.type(administrator.name);
    await field(page, "Email").fill("ada");
    await page.keyboard.press("Enter");
    await expect(field(page, "Email")).toBeFocused();
    await expect(field(page, "Email")).toHaveAttribute("aria-invalid", "true");
    await expect(field(page, "Email")).toHaveAccessibleDescription(/full email address/);
    await expectAccessible(page);
    await page.keyboard.type("+haku@example.test");
    await page.keyboard.press("Enter");
  });

  await test.step("the Organization is named after the Administrator", async () => {
    await expect(step(page, "Name the organization")).toBeVisible();
    await expect(field(page, "Organization name")).toBeFocused();
    await expect(field(page, "Organization name")).toHaveValue("Ada Lovelace's organization");
    await expectAccessible(page);
    await field(page, "Organization name").fill(administrator.organization);
    await page.keyboard.press("Enter");
  });

  const total = page.getByRole("switch", { name: "Unlimited All mail together" });
  const each = page.getByRole("switch", { name: "Unlimited Each mail account" });
  await test.step("Storage suggests limits, each with an Unlimited switch", async () => {
    await expect(step(page, "Set storage limits")).toBeFocused();
    await expect(total).toBeChecked();
    await expect(field(page, "All mail together")).toBeDisabled();
    await expect(each).not.toBeChecked();
    await expect(field(page, "Each mail account")).toHaveValue("10");
    await expectAccessible(page);
    await total.click();
    await field(page, "All mail together").fill("lots");
    await press(page, "Continue");
    await expect(field(page, "All mail together")).toHaveAttribute("aria-invalid", "true");
    await expectAccessible(page);
    await total.click();
    await press(page, "Continue");
  });

  await test.step("Back keeps the answers, and Enter accepts them", async () => {
    await expect(field(page, "Domain")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(step(page, "Set storage limits")).toBeFocused();
    await press(page, "Back");
    await expect(field(page, "Organization name")).toHaveValue(administrator.organization);
    await page.keyboard.press("Enter");
    await expect(step(page, "Set storage limits")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(field(page, "Domain")).toBeFocused();
    await expectAccessible(page);
  });

  await test.step("a domain that Haku refuses is marked beside its field", async () => {
    await field(page, "Domain").fill("exa_mple.test");
    await press(page, "Set up Haku");
    await expect(field(page, "Domain")).toHaveAttribute("aria-invalid", "true");
    await expect(field(page, "Domain")).toHaveAccessibleDescription(/domain name/);
    await expect(field(page, "Domain")).toBeFocused();
    await field(page, "Domain").fill("example.test");
  });

  await test.step("a replaced link says so, and a new one keeps the answers", async () => {
    const newer = (await haku("setup-link")).trim();
    await press(page, "Set up Haku");
    await expect(page.getByText("A newer setup link has replaced this one")).toBeVisible();
    await expectAccessible(page);
    await page.goto(newer);
    await expect(page.getByText("A newer setup link has replaced this one")).toBeHidden();
    await expect(field(page, "Domain")).toHaveValue("example.test");

    await rival.goto(newer);
    await field(rival, "Name").fill("Eve");
    await field(rival, "Email").fill("eve@example.test");
    for (const next of ["Name the organization", "Set storage limits", "Add your domain"]) {
      await press(rival, "Continue");
      await expect(step(rival, next)).toBeVisible();
    }
    await field(rival, "Domain").fill("late.example.test");
  });

  const outcome = page.getByRole("status").filter({ hasText: "example.test is" });
  await test.step("submitting the Domain shows the records to publish", async () => {
    await press(page, "Set up Haku");
    await expect(step(page, "Connect example.test")).toBeFocused();
    await expect(field(record(page, "TXT"), "Name")).toHaveValue("_haku.example.test");
    await expect(field(record(page, "TXT"), "Value")).toHaveValue(/^haku-verification=\S+$/);
    await expect(field(record(page, "MX"), "Name")).toHaveValue("example.test");
    await expect(field(record(page, "MX"), "Value")).toHaveValue("mx.example.test");
    await expect(page.getByText("mx.example.test must point to this server")).toBeVisible();
    await expect(page.getByRole("listitem", { name: /record$/ })).toHaveCount(2);
    await expectAccessible(page);
  });

  const ownership = await field(record(page, "TXT"), "Value").inputValue();
  await test.step("each name and value can be copied", async () => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await record(page, "TXT").getByRole("button", { name: "Copy value" }).click();
    await expect(record(page, "TXT").getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ownership);
  });

  await test.step("a record that does not match shows what was found", async () => {
    await publish({ "_haku.example.test.": [["haku-verification=mistyped"]] });
    await press(page, "Check records");
    await expect(record(page, "TXT")).toContainText("Does not match");
    await expect(record(page, "TXT")).toContainText("Found instead: haku-verification=mistyped");
    await expect(record(page, "MX")).toContainText("Missing");
    await expect(outcome).toContainText("example.test is not verified yet");
    await expect(outcome).toContainText("TXT record _haku.example.test: Does not match.");
    await expectAccessible(page);
  });

  await test.step("skipping DNS ends setup and says what was created", async () => {
    await press(page, "Skip for now");
    await expect(step(page, "Haku is ready")).toBeFocused();
    const created = page.getByRole("definition");
    await expect(created.filter({ hasText: administrator.email })).toBeVisible();
    await expect(created.filter({ hasText: administrator.organization })).toBeVisible();
    await expect(created.getByText("example.test", { exact: true })).toBeVisible();
    await expect(page.getByText("example.test is not verified yet")).toBeVisible();
    await expectAccessible(page);
  });

  await test.step("the console opens on the Domain's page, which checks its records", async () => {
    await publish({ "_haku.example.test.": [["haku-verification=mistyped again"]] });
    await press(page, "Open the console");
    await expect(step(page, "example.test")).toBeVisible();
    await expect(page).toHaveURL(/\/org_\w+\/inst_\w+\/domains\/dom_\w+$/);
    await expect(field(record(page, "TXT"), "Value")).toHaveValue(ownership);
    await expect(record(page, "TXT")).toContainText(
      "Found instead: haku-verification=mistyped again",
    );
    await expect(userMenu(page)).toContainText(administrator.email);
    await expectAccessible(page);
  });

  const selector = page.getByRole("combobox", { name: /^Domain: example\.test/ });
  await test.step("the setup link leads the Administrator to the console too", async () => {
    const reopened = await context.newPage();
    await reopened.goto(link);
    await expect(home(reopened)).toBeVisible();
    // Without a verified Domain, the page leads to the records that verify it.
    await expect(reopened.getByRole("button", { name: "Create mail account" })).toBeHidden();
    await expectAccessible(reopened);
    await reopened.getByRole("link", { name: "Show the records" }).click();
    await expect(step(reopened, "example.test")).toBeVisible();
    await expect(record(reopened, "TXT")).toBeVisible();
    await expect(reopened.getByText("Checking the records")).toBeHidden();
    await reopened.close();
  });

  await test.step("a Domain that is not verified is marked in the selector and the list", async () => {
    await expect(selector).toHaveAccessibleName("Domain: example.test, Not verified yet");
    await openPage(page, "Domains");
    const row = page.getByRole("row", { name: /example\.test/ });
    await expect(row).toContainText("Primary");
    await expect(row).toContainText("Not verified yet");
    await expect(row).toContainText("0 of 2 pass");
    await expectAccessible(page);
    await row.getByRole("link", { name: "example.test" }).click();
    await expect(step(page, "example.test")).toBeVisible();
    await expect(page.getByText("Checking the records")).toBeHidden();
  });

  await test.step("the check that finds the ownership record admits the Domain", async () => {
    const records = { "_haku.example.test.": [[ownership]] };
    await publish({ ...records, "example.test.": ["old.example.test."] });
    await press(page, "Check now");
    await expect(record(page, "TXT")).toContainText("Passes");
    await expect(record(page, "MX")).toContainText("Found instead: old.example.test.");
    await expect(outcome).toContainText("example.test is verified. Its mail reaches this server");
    await expect(selector).toHaveAccessibleName("Domain: example.test");
    await expectAccessible(page);
    await publish({ ...records, "example.test.": ["mx.example.test."] });
    // Opening the page checks the records again, without being asked.
    await page.reload();
    await expect(outcome).toContainText("example.test is verified, and all its records pass");
    await expect(record(page, "MX")).toContainText("Passes");
    await expect(record(page, "MX").getByRole("time")).toBeVisible();
  });

  await test.step("whoever comes too late is told and led to sign-in", async () => {
    await press(rival, "Set up Haku");
    await expect(step(rival, "Haku is already set up")).toBeVisible();
    await expectAccessible(rival);
    await context.clearCookies();
    await rival.getByRole("link", { name: "Go to sign-in" }).click();
    await expect(step(rival, "Sign in")).toBeVisible();
    await expect(haku("setup-link")).rejects.toThrow("Haku is already set up");
  });
});
