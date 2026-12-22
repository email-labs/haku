import { expect } from "@playwright/test";

import { expectAccessible, restartApi, test } from "./install";

// `api` reaches GitHub at fixed addresses, so signing in itself is tested against a stand-in in
// apps/api/tests/github-sign-in.test.ts. This covers leaving for GitHub and coming back refused.
test.beforeAll(async () => {
  // Compose replaces the container and waits for its health check.
  test.setTimeout(90_000);
  await restartApi({ HAKU_GITHUB_CLIENT_ID: "Iv1.test", HAKU_GITHUB_CLIENT_SECRET: "unused" });
});
test.afterAll(async () => {
  test.setTimeout(90_000);
  await restartApi({});
});

test("a visitor leaves for GitHub and is told when it did not sign them in", async ({
  page,
  baseURL,
}) => {
  await page.route("https://github.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>GitHub</title>" }),
  );

  await page.goto("/?from=bookmark");
  const gitHub = page.getByRole("button", { name: "Continue with GitHub" });
  await expect(gitHub).toBeVisible();
  // The install's own settings outlive the restart.
  await expect(page.getByRole("button", { name: "Email me a link" })).toBeVisible();
  await expect(page.getByText("No sign-in method is configured")).toBeHidden();
  await expectAccessible(page);

  await gitHub.click();
  await expect(page).toHaveURL(/^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  const { searchParams } = new URL(page.url());
  const callback = `${baseURL}/api/auth/callback/github`;
  expect(searchParams.get("client_id")).toBe("Iv1.test");
  expect(searchParams.get("redirect_uri")).toBe(callback);

  const answer = new URLSearchParams({
    error: "access_denied",
    state: searchParams.get("state") ?? "",
  });
  await page.goto(`${callback}?${answer.toString()}`);
  await expect(page.getByRole("alert")).toContainText("GitHub sign-in was cancelled");
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe("/?from=bookmark");
  await expect(gitHub).toBeEnabled();
  await expectAccessible(page);

  await page.goto("/sign-in?error=email_not_found");
  await expect(page.getByRole("alert")).toContainText("This GitHub account cannot sign in");
  await expectAccessible(page);
});
