/** What a browser test needs from the install it runs against. */
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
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

async function composeWith(settings: Record<string, string>, ...args: string[]) {
  const { stdout } = await run("docker", ["compose", ...args], {
    cwd: `${import.meta.dirname}/../../..`,
    env: { ...process.env, ...settings },
  });
  return stdout;
}

const compose = (...args: string[]) => composeWith({}, ...args);

/** Starts `api` again with these settings on top of the install's own, and waits until it serves. */
export const restartApi = (settings: Record<string, string>) =>
  composeWith(settings, "up", "--no-deps", "--wait", "api");

/** Runs a Server Command in the `api` container and returns what it prints to stdout. */
export const haku = (...args: string[]) => compose("exec", "--no-TTY", "api", "haku", ...args);

/**
 * Replaces every record that Compute's name server has, by name with a final dot. A TXT record is
 * a list of strings and an MX record the name of its host, as `dns-fixture.py` reads them.
 */
export const publish = (records: Record<string, (string[] | string)[]>) =>
  writeFile(`${process.env["HAKU_DNS_FIXTURE_DIRECTORY"]}/records.json`, JSON.stringify(records));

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
