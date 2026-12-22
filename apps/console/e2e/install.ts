/** What a browser test needs from the install it runs against. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

/** Playwright's `test`, which also fails when any page throws or logs an error. */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("weberror", (error) => errors.push(error.error().message));
      context.on("console", (message) => {
        // The browser logs every refused request too, and a refusal can be what a test expects.
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
          errors.push(message.text());
        }
      });
      await use(errors);
      expect(errors, "errors in the browser").toEqual([]);
    },
    { auto: true },
  ],
});

const run = promisify(execFile);

/** The Administrator that `setup.spec.ts` creates, and their Organization. */
export const administrator = {
  name: "Ada Lovelace",
  email: "ada+haku@example.test",
  organization: "Analytical Engines",
};

async function compose(...args: string[]) {
  const { stdout } = await run("docker", ["compose", ...args], {
    cwd: `${import.meta.dirname}/../../..`,
  });
  return stdout;
}

/** Runs a Server Command in the `api` container and returns what it prints to stdout. */
export const haku = (...args: string[]) => compose("exec", "--no-TTY", "api", "haku", ...args);

/** Reads the log of the `api` service. */
export const apiLog = () => compose("logs", "--no-color", "--no-log-prefix", "api");

/** Runs the accessibility check on the page as it is now. */
export async function expectAccessible(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html }) => html) }))).toEqual(
    [],
  );
}
