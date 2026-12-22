import { expect, type Page } from "@playwright/test";

import { administrator, apiLog, expectAccessible, haku, test } from "./install";

const step = (page: Page, title: string) => page.getByRole("heading", { name: title, level: 1 });
const field = (page: Page, name: string) => page.getByRole("textbox", { name });
const press = (page: Page, name: string) => page.getByRole("button", { name }).click();

test("a fresh install is set up through the link in the log", async ({ page, context }) => {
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
  await page.goto(link);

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

  await test.step("submitting the Domain signs the Administrator in", async () => {
    await press(page, "Set up Haku");
    await expect(step(page, administrator.organization)).toBeVisible();
    await expect(page.getByText(administrator.email)).toBeVisible();
    await expectAccessible(page);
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
