/** What a browser test needs from the install it runs against. */
import { execFile } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

import { UserId } from "@haku/id";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { Schema } from "effect";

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

/**
 * Adds a User who owns nothing, and returns their address. No API creates a User yet, so this
 * writes to the Platform Registry itself.
 */
export async function addUser(name: string) {
  const email = `${name.toLowerCase()}@example.test`;
  const insert = `INSERT INTO users (id, name, email, email_verified) VALUES ('${UserId.make()}', '${name}', '${email}', true)`;
  await compose(
    ...["exec", "--no-TTY", "postgres", "psql", "--username=haku", "--dbname=haku"],
    ...["--set=ON_ERROR_STOP=1", "--command", insert],
  );
  return email;
}

/** Signs a User in with a link from the server. */
export async function signInAs(page: Page, email: string) {
  await page.goto((await haku("sign-in-link", email)).trim());
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Reads the log of the `api` service. */
export const apiLog = () => compose("logs", "--no-color", "--no-log-prefix", "api");

/** Undoes quoted-printable, which breaks a link over several lines. */
const decodeQuotedPrintable = (text: string) =>
  text
    .replaceAll(/=\r?\n/g, "")
    .replaceAll(/=([0-9A-F]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

/** What `smtp-receiver.py` writes for each email, with the message in base64. */
const decodeDelivery = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ recipients: Schema.Array(Schema.String), message: Schema.String }),
  ),
);

/** Reads the emails the test SMTP receiver accepted for an address, oldest first. */
export async function emailsTo(address: string) {
  const directory = process.env["HAKU_SMTP_FIXTURES"] ?? "";
  const names = (await readdir(directory)).filter((name) => /^delivery-.*\.json$/.test(name));
  const deliveries = await Promise.all(
    names.map(async (name) => {
      const path = `${directory}/${name}`;
      return { ...decodeDelivery(await readFile(path, "utf8")), at: (await stat(path)).mtimeMs };
    }),
  );
  return deliveries
    .filter(({ recipients }) => recipients.includes(address))
    .sort((a, b) => a.at - b.at)
    .map(({ message }) =>
      decodeQuotedPrintable(Buffer.from(message, "base64").toString()).replaceAll("\r\n", "\n"),
    );
}

/** The heading of the page the console opens on, beside the sidebar. */
export const home = (page: Page) => page.getByRole("heading", { name: "Domains", level: 1 });

/** The menu at the foot of the sidebar, named after the Organization and the User. */
export const userMenu = (page: Page) =>
  page.getByRole("button", { name: `Organization: ${administrator.organization}` });

/** Runs the accessibility check on the page as it is now. */
export async function expectAccessible(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html }) => html) }))).toEqual(
    [],
  );
}

/** Fails when the page, or anything in it, can be scrolled sideways. */
export async function expectNoSidewaysScroll(page: Page) {
  const scrolling = await page.evaluate(() =>
    Array.from(document.querySelectorAll("*"))
      .filter(
        (element) =>
          element.scrollWidth > element.clientWidth &&
          (element === document.documentElement ||
            ["auto", "scroll"].includes(getComputedStyle(element).overflowX)),
      )
      .map((element) => element.outerHTML.slice(0, 200)),
  );
  expect(scrolling).toEqual([]);
}
