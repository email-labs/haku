import { expect, type Page } from "@playwright/test";

import { administrator, emailsTo, expectAccessible, openPage, signInAs, test } from "./install";

const { email } = administrator;

const field = (page: Page) => page.getByRole("textbox", { name: "Email" });
const domainPage = (page: Page) => page.getByRole("heading", { name: "example.test", level: 1 });
const ask = (page: Page) => page.getByRole("button", { name: "Email me a link" }).click();

test("a User signs in with an emailed link and returns to the page they asked for", async ({
  page,
  context,
}) => {
  const earlier = (await emailsTo(email)).length;
  await signInAs(page, email);
  await openPage(page, "Domains");
  await page.getByRole("link", { name: "example.test", exact: true }).click();
  await expect(domainPage(page)).toBeVisible();
  const asked = new URL(page.url()).pathname;
  await context.clearCookies();

  await test.step("every address gets the same answer", async () => {
    await page.goto(asked);
    await expect(field(page)).toBeVisible();
    await expectAccessible(page);
    await field(page).fill("nobody@example.test");
    await ask(page);
    await expect(page.getByText("If nobody@example.test can sign in here")).toBeVisible();
    await field(page).fill(email);
    await ask(page);
    await expect(page.getByText(`If ${email} can sign in here`)).toBeVisible();
    await expectAccessible(page);
  });

  let link = "";
  await test.step("only the User gets an email", async () => {
    await expect.poll(async () => (await emailsTo(email)).length).toBe(earlier + 1);
    expect(await emailsTo("nobody@example.test")).toEqual([]);
    const [message = ""] = (await emailsTo(email)).slice(earlier);
    expect(message).toContain("From: Haku <haku@example.test>");
    link = /^http:\S+\/sign-in\/link#\S+$/m.exec(message)?.[0] ?? "";
  });

  const linked = await context.newPage();
  await test.step("the link signs them in and leads back", async () => {
    await linked.goto(link);
    await expect(linked.getByText(administrator.name)).toBeVisible();
    await linked.getByRole("button", { name: "Sign in" }).click();
    await expect(domainPage(linked)).toBeVisible();
    await expect(linked).toHaveURL(asked);
  });

  await test.step("once used, it leads to the form with the address filled in", async () => {
    await linked.goto(link);
    await expect(linked.getByText("This sign-in link no longer works")).toBeVisible();
    await expect(field(linked)).toHaveValue(email);
    expect(new URL(linked.url()).searchParams.get("returnTo")).toBe(asked);
    await expectAccessible(linked);
  });
});
