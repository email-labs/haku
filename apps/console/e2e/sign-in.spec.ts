import { expect, type Page } from "@playwright/test";

import { expectAccessible, haku, test } from "./install";

const email = "ada+haku@example.test";

const signIn = (page: Page) => page.getByRole("button", { name: "Sign in" }).click();
const home = (page: Page) => page.getByRole("heading", { name: "Analytical Engines", level: 1 });
const signInPage = (page: Page) => page.getByRole("heading", { name: "Sign in", level: 1 });
const command = (page: Page) => page.getByRole("textbox", { name: "Docker Compose command" });

test("a fresh install is set up, signed in to with a link and signed out of", async ({
  page,
  context,
}) => {
  const answers = {
    name: "Ada Lovelace",
    email,
    organization: "Analytical Engines",
    limit: "unlimited",
    "mail-account-default": "10GB",
    domain: "example.test",
  };
  const options = Object.entries(answers).flatMap(([option, value]) => [`--${option}`, value]);
  const setup = await haku("setup", ...options);
  const link = setup.trim();

  await test.step("a signed-out visitor goes to sign-in", async () => {
    await page.goto("/?from=bookmark");
    await expect(signInPage(page)).toBeVisible();
    await expect(page.getByText("No sign-in method is configured")).toBeVisible();
    await expect(command(page)).toHaveValue(/ haku sign-in-link <email>$/);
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
    await expectAccessible(linked);
  });

  await test.step("the first tab returns to the page it asked for", async () => {
    await page.reload();
    await expect(home(page)).toBeVisible();
    expect(new URL(page.url()).search).toBe("?from=bookmark");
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
      await expect(page).toHaveURL("/");
    }
  });

  await test.step("a used link leads to sign-in with its address filled in", async () => {
    await linked.goto(link);
    await expect(signInPage(linked)).toBeVisible();
    await expect(linked.getByText("This sign-in link no longer works")).toBeVisible();
    await expect(command(linked)).toHaveValue(new RegExp(` ${email.replace("+", "\\+")}$`));
    await expectAccessible(linked);
  });

  await test.step("signing out ends the session", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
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

test("an address in a link that a shell could run is not put in a command", async ({ page }) => {
  await page.goto(`/sign-in/link#token=used&email=${encodeURIComponent("$(id)@example.test")}`);
  await expect(command(page)).toHaveValue(/ haku sign-in-link <email>$/);
});

test("an address without a page says so", async ({ page }) => {
  await page.goto("/nowhere");
  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
  await expectAccessible(page);
});
