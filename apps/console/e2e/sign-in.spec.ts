import { expect, type Page } from "@playwright/test";

import { administrator, expectAccessible, haku, home, test, userMenu } from "./install";

const { email } = administrator;

const signIn = (page: Page) => page.getByRole("button", { name: "Sign in" }).click();
const signInPage = (page: Page) => page.getByRole("heading", { name: "Sign in", level: 1 });

test("a User signs in with a link and signs out", async ({ page, context }) => {
  const link = (await haku("sign-in-link", email)).trim();

  await test.step("a signed-out visitor goes to sign-in", async () => {
    await page.goto("/?from=bookmark");
    await expect(signInPage(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Email me a link" })).toBeVisible();
    // Only a server without a sign-in method needs it.
    await expect(page.getByText("haku sign-in-link")).toBeHidden();
    await expectAccessible(page);
  });

  const linked = await context.newPage();
  await test.step("the link names its User, and opening it does not spend it", async () => {
    await linked.goto(link);
    await expect(linked.getByText("Ada Lovelace")).toBeVisible();
    await linked.reload();
    await expect(linked.getByText(email)).toBeVisible();
    await expectAccessible(linked);
  });

  await test.step("confirming signs in and shows the Organization", async () => {
    await signIn(linked);
    await expect(home(linked)).toBeVisible();
    await expect(userMenu(linked)).toContainText(email);
    await expectAccessible(linked);
  });

  await test.step("the first tab goes on to the console", async () => {
    await page.reload();
    await expect(home(page)).toBeVisible();
  });

  await test.step("sign-in never returns to another origin", async () => {
    for (const unsafe of [
      "https://evil.test/",
      "//evil.test/",
      "/\\evil.test/",
      "/\t/evil.test/",
      "/.//evil.test/",
      "javascript:alert(1)",
    ]) {
      await page.goto(`/sign-in?returnTo=${encodeURIComponent(unsafe)}`);
      await expect(home(page)).toBeVisible();
      await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/org_\w+\/inst_\w+\/mail-accounts$/);
    }
  });

  await test.step("a used link leads to sign-in with its address filled in", async () => {
    await linked.goto(link);
    await expect(signInPage(linked)).toBeVisible();
    await expect(linked.getByText("This sign-in link no longer works")).toBeVisible();
    await expect(linked.getByRole("textbox", { name: "Email" })).toHaveValue(email);
    await expectAccessible(linked);
  });

  await test.step("signing out ends the session", async () => {
    await userMenu(page).click();
    await expectAccessible(page);
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(signInPage(page)).toBeVisible();
    await page.goto("/");
    await expect(signInPage(page)).toBeVisible();
  });

  await test.step("haku sign-in-link lets the User back in", async () => {
    await page.goto((await haku("sign-in-link", email)).trim());
    await signIn(page);
    await expect(home(page)).toBeVisible();
  });
});

test("an address without a page says so", async ({ page }) => {
  await page.goto("/nowhere");
  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
  await expectAccessible(page);
});
