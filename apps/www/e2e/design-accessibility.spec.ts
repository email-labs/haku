import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { designNav } from "../src/design/nav";

for (const { title, to } of designNav.flatMap((group) => group.items)) {
  for (const theme of ["dark", "light"] as const) {
    test(`${to} in ${theme} has no axe violations`, async ({ page }) => {
      const response = await page.goto(to);
      expect(response?.ok()).toBe(true);
      await expect(page.getByRole("heading", { name: title, level: 1, exact: true })).toBeVisible();

      const darkRoot = page.locator("html.dark");
      if (theme === "light") {
        const toggle = page.getByRole("button", { name: "Switch to light theme" });
        // The prerendered button can receive a click before React attaches its handler.
        await expect(async () => {
          if (await toggle.isVisible()) await toggle.click();
          await expect(darkRoot).toHaveCount(0, { timeout: 1_000 });
        }).toPass({ timeout: 10_000 });
      }
      await expect(darkRoot).toHaveCount(theme === "dark" ? 1 : 0);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map(({ id, nodes }) => ({
          id,
          nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
        })),
      ).toEqual([]);
    });
  }
}
