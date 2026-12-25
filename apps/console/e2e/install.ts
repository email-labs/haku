/** What a browser test needs from the install it runs against. */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";

import { OrganizationId, UserId } from "@haku/id";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { Schema } from "effect";

const decodePassword = Schema.decodeUnknownSync(Schema.Struct({ password: Schema.String }));

/**
 * Playwright's `test`, which also fails when any page throws or logs an error. `test-console.sh`
 * takes the generated passwords out of what it prints, so they are written down for it, each
 * before the page has it.
 */
export const test = base.extend<{ pageErrors: string[]; seenPasswords: undefined }>({
  seenPasswords: [
    async ({ context }, use) => {
      await context.route(/\/v1\/.*mail-accounts/, async (route) => {
        if (route.request().method() !== "POST") {
          await route.fallback();
          return;
        }
        const response = await route.fetch();
        if (response.ok()) {
          const { password } = decodePassword(await response.json());
          await appendFile(process.env["HAKU_SEEN_PASSWORDS"] ?? "", `${password}\n`);
        }
        await route.fulfill({ response });
      });
      await use(undefined);
    },
    { auto: true },
  ],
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
const repository = `${import.meta.dirname}/../../..`;

/** The Administrator that `setup.spec.ts` creates, and their Organization. */
export const administrator = {
  name: "Ada Lovelace",
  email: "ada+haku@example.test",
  organization: "Analytical Engines",
};

async function composeWith(settings: Record<string, string>, ...args: string[]) {
  const { stdout } = await run("docker", ["compose", ...args], {
    cwd: repository,
    env: { ...process.env, ...settings },
  });
  return stdout;
}

const compose = (...args: string[]) => composeWith({}, ...args);

const containerIds = new Map<string, Promise<string>>();
function containerId(service: string) {
  let cached = containerIds.get(service);
  if (cached === undefined) {
    cached = compose("ps", "--quiet", service).then((output) => output.trim());
    containerIds.set(service, cached);
  }
  return cached;
}

async function execIn(service: string, ...args: string[]) {
  const id = await containerId(service);
  if (id === "") {
    return compose("exec", "--no-TTY", service, ...args);
  }
  const { stdout } = await run("docker", ["exec", id, ...args], {
    cwd: repository,
    env: process.env,
  });
  return stdout;
}

/** Starts `api` again with these settings on top of the install's own, and waits until it serves. */
export async function restartApi(settings: Record<string, string>) {
  containerIds.delete("api");
  const out = await composeWith(settings, "up", "--no-deps", "--wait", "api");
  containerIds.delete("api");
  return out;
}

/** Runs a Server Command in the `api` container and returns what it prints to stdout. */
export const haku = (...args: string[]) => execIn("api", "haku", ...args);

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
  await execIn(
    "postgres",
    "psql",
    "--username=haku",
    "--dbname=haku",
    "--set=ON_ERROR_STOP=1",
    "--command",
    insert,
  );
  return email;
}

/** Signs a User in with a link from the server. */
export async function signInAs(page: Page, email: string) {
  await page.goto((await haku("sign-in-link", email)).trim());
  await page.getByRole("button", { name: "Sign in" }).click();
}

const decodeCreated = Schema.decodeUnknownSync(Schema.Struct({ id: OrganizationId.schema }));

/**
 * Creates the first Organization of the signed-in User and returns its ID. This asks the
 * management API, because the console's menu is only there once they own one.
 */
export async function createOrganization(page: Page, name: string) {
  const answer: unknown = await page.evaluate(async (body) => {
    const response = await fetch("/v1/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    if (!response.ok) {
      throw new Error(`Creating an Organization was answered with ${response.status}`);
    }
    return response.json();
  }, JSON.stringify({ name }));
  return decodeCreated(answer).id;
}

/** Stops Compute while `work` runs, so that nothing kept in an Instance can be reached. */
export async function withoutCompute(work: () => Promise<void>) {
  await compose("stop", "--timeout", "2", "compute");
  try {
    await work();
  } finally {
    await compose("up", "--no-deps", "--wait", "compute");
  }
}

/** Reads the log of the `api` service. */
export const apiLog = () => compose("logs", "--no-color", "--no-log-prefix", "api");

/** Reads the logs of every service. */
export const allLogs = () => compose("logs", "--no-color");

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

/**
 * Runs the mail client in the Compose network and returns what it prints. What it is asked goes over
 * standard input: a failure prints the command, and there is a password in it.
 */
async function askMailClient(asked: Record<string, string>) {
  const client = spawn(
    "docker",
    ["compose", "exec", "--no-TTY", "smtp-receiver", "python", "/test-console-mail.py"],
    { cwd: repository, stdio: ["pipe", "pipe", "inherit"] },
  );
  client.stdin.end(JSON.stringify(asked));
  const [output, [status]] = await Promise.all([text(client.stdout), once(client, "close")]);
  expect(status, "exit status of the mail client").toBe(0);
  return output;
}

/**
 * Delivers a message to a Mail Account over SMTP and returns it as IMAP gives it back, with the
 * connection settings that the console shows.
 */
export const receiveMail = (mail: {
  readonly address: string;
  readonly password: string;
  readonly subject: string;
}) => askMailClient(mail);

/** Whether IMAP accepts a password for an address. */
export const signsInToMail = async (login: {
  readonly address: string;
  readonly password: string;
}) => (await askMailClient(login)).trim() === "accepted";

/** The heading of the page the console opens on, beside the sidebar. */
export const home = (page: Page) => page.getByRole("heading", { name: "Mail accounts", level: 1 });

/** Opens a page of the sidebar. */
export async function openPage(page: Page, name: string) {
  await page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

/** The menu at the foot of the sidebar, named after the Organization and the User. */
export const userMenu = (page: Page, organization = administrator.organization) =>
  page.getByRole("combobox", { name: `Organization: ${organization}, ` });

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
