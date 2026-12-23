import { DomainId, MailAccountId } from "@haku/id";
import type { Domain, MailAccount } from "@haku/sdk/management";
import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { type Answer, first, instance, open, organizationId, problem, serve } from "./signed-in";

const listInstances = `GET /v1/organizations/${organizationId}/instances`;
const listDomains = `GET /v1/instances/${first.id}/domains`;
const listMailAccounts = `GET /v1/instances/${first.id}/mail-accounts`;
const createMailAccount = `POST /v1/instances/${first.id}/mail-accounts`;
const pathOf = (page: string) => `/${organizationId}/${first.id}/${page}`;

const domain: Domain = {
  ...first.primaryDomain,
  status: "admitted",
  instanceId: first.id,
  isPrimary: true,
  requiredRecords: [],
};
const pending: Domain = { ...domain, status: "pending" };

const list = (...data: readonly unknown[]) => Response.json({ data, nextCursor: null });
const serveWith = (more: Record<string, Answer> = {}) =>
  serve({ [listDomains]: () => list(domain), [listMailAccounts]: () => list(), ...more });

// jsdom does not lay anything out.
Element.prototype.scrollIntoView = () => {};

const title = (name: string) => screen.findByRole("heading", { name, level: 1 });
const palette = () => screen.queryByRole("dialog", { name: "Command palette" });
const dialogNames = () =>
  screen.queryAllByRole("dialog").map((dialog) => within(dialog).getByRole("heading").textContent);

/** Presses the shortcut where the focus is. Whether the browser may still use it is returned. */
const pressShortcut = (more: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "k",
    ctrlKey: true,
    ...more,
  });

async function search(text: string) {
  const field = await screen.findByRole("combobox", { name: "Command palette" });
  fireEvent.change(field, { target: { value: text } });
  return field;
}

async function pick(name: string) {
  const field = await search(name);
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
  fireEvent.keyDown(field, { key: "Enter" });
}

test("the shortcut opens the palette from a field, and closing it returns there", async () => {
  serveWith();
  open(pathOf("settings"));
  const field = await screen.findByRole<HTMLInputElement>("textbox", { name: /name/i });
  field.focus();
  fireEvent.change(field, { target: { value: "Half typed" } });

  expect(pressShortcut()).toBe(false);
  const input = await screen.findByRole("combobox", { name: "Command palette" });
  await waitFor(() => expect(document.activeElement).toBe(input));
  // Held down, the key repeats.
  pressShortcut({ repeat: true });
  expect(palette()).not.toBeNull();
  pressShortcut();
  await waitFor(() => expect(palette()).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(field.value).toBe("Half typed");
});

test("the shortcut leaves a password that is shown once alone", async () => {
  serveWith({
    [createMailAccount]: () =>
      Response.json(
        {
          id: MailAccountId.make(),
          instanceId: first.id,
          address: "alex@example.test",
          status: "active",
          storageQuota: { limitBytes: null, effectiveLimitBytes: null, usageBytes: "0" },
          password: "shown-once",
        },
        { status: 201 },
      ),
  });
  open(pathOf("domains"));
  await title("Domains");
  pressShortcut();
  await pick("create mail");
  const form = within(await screen.findByRole("dialog", { name: "Create mail account" }));
  expect(palette()).toBeNull();

  // Nor does it cover the form, or let the browser take what is typed elsewhere.
  expect(pressShortcut()).toBe(false);
  expect(palette()).toBeNull();
  fireEvent.change(form.getByRole("textbox", { name: "Address" }), { target: { value: "alex" } });
  fireEvent.click(form.getByRole("button", { name: "Create mail account" }));

  const shown = await screen.findByRole("dialog", { name: "Mail account created" });
  expect(pressShortcut()).toBe(false);
  expect(palette()).toBeNull();
  within(shown).getByDisplayValue("alex@example.test");
  fireEvent.click(within(shown).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  pressShortcut();
  await waitFor(() => expect(palette()).not.toBeNull());
});

test("the shortcut opens nothing over a Mail Account's menu, dialogs and new password", async () => {
  const alex: MailAccount = {
    id: MailAccountId.make(),
    instanceId: first.id,
    address: "alex@example.test",
    status: "active",
    storageQuota: { limitBytes: null, effectiveLimitBytes: null, usageBytes: "0" },
  };
  const answer = Promise.withResolvers<Response>();
  const limitAnswer = Promise.withResolvers<Response>();
  serveWith({
    [listMailAccounts]: () => list(alex),
    [`PATCH /v1/mail-accounts/${alex.id}/storage-quota`]: () => limitAnswer.promise,
    [`POST /v1/mail-accounts/${alex.id}/password-reset`]: () => answer.promise,
  });
  open(pathOf("mail-accounts"));
  const expectNoPalette = () => {
    expect(pressShortcut()).toBe(false);
    expect(palette()).toBeNull();
  };
  const choose = async (action: string, role = "alertdialog") => {
    fireEvent.click(await screen.findByRole("button", { name: `Actions: ${alex.address}` }));
    const item = await screen.findByRole("menuitem", { name: action });
    expectNoPalette();
    fireEvent.click(item);
    return within(await screen.findByRole(role));
  };

  const limit = await choose("Change storage limit", "dialog");
  expectNoPalette();
  fireEvent.click(limit.getByRole("switch", { name: /Storage limit/ }));
  const field = limit.getByRole<HTMLInputElement>("textbox", { name: "Storage limit" });
  fireEvent.change(field, { target: { value: "2" } });
  expectNoPalette();
  expect(field.value).toBe("2");
  fireEvent.click(limit.getByRole("button", { name: "Save limit" }));
  await limit.findByRole("button", { name: "Saving limit" });
  expectNoPalette();
  limitAnswer.resolve(Response.json(alex.storageQuota));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  const deletion = await choose("Delete mail account");
  expectNoPalette();
  fireEvent.click(deletion.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

  const reset = await choose("Reset password");
  expectNoPalette();
  fireEvent.click(reset.getByRole("button", { name: "Reset password" }));
  await reset.findByText("Resetting the password");
  expectNoPalette();
  answer.resolve(Response.json({ password: "shown-once" }));
  const shown = await screen.findByRole("dialog", { name: "Password reset" });
  expectNoPalette();
  within(shown).getByDisplayValue(alex.address);
  fireEvent.click(within(shown).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  // With nothing open any more, the palette starts the page's own action.
  pressShortcut();
  await pick("create mail");
  await waitFor(() => expect(dialogNames()).toEqual(["Create mail account"]));
});

test("an action starts on the page that is already open", async () => {
  serveWith();
  open(pathOf("domains"));
  await screen.findByRole("button", { name: "Link domain" });
  pressShortcut();
  await pick("link");
  await waitFor(() => expect(dialogNames()).toEqual(["Link domain"]));
});

test("without a verified Domain, creating a Mail Account leads to verifying one", async () => {
  serveWith({ [listDomains]: () => list(pending) });
  open(pathOf("domains"));
  await title("Domains");
  pressShortcut();
  await pick("create mail");
  await screen.findByText("Verify your domain first");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
});

test("an Organization without a domain offers only to add one", async () => {
  serveWith({ [listInstances]: () => list() });
  open(`/${organizationId}`);
  await title("Add your first domain");
  pressShortcut();
  await screen.findByRole("combobox", { name: "Command palette" });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Add a domain",
  ]);
  await pick("add");
  await screen.findByRole("dialog", { name: "Add a domain" });
  await waitFor(() => expect(dialogNames()).toEqual(["Add a domain"]));
});

test("a domain opens on the page that is open", async () => {
  const second = instance(`${"s".repeat(63)}.test`);
  serveWith({
    [listInstances]: () => list(first, second),
    [`GET /v1/instances/${second.id}/domains`]: () =>
      list({ ...pending, ...second.primaryDomain, id: DomainId.make(), instanceId: second.id }),
  });
  const router = open(pathOf("domains"));
  await title("Domains");
  pressShortcut();
  await search("sss");
  expect(screen.getByRole("option").textContent).toContain("Not verified yet");
  await pick("sss");
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${organizationId}/${second.id}/domains`),
  );
});

test("two domains that wait for the same name are both offered", async () => {
  const second = instance(first.primaryDomain.name);
  serveWith({ [listInstances]: () => list(first, second) });
  open(pathOf("domains"));
  await title("Domains");
  pressShortcut();
  await search("example");
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
  expect(screen.getAllByRole("option", { selected: true })).toHaveLength(1);
});

test("a domain that is renamed while the palette is open is found by its new name", async () => {
  serveWith();
  const caches: QueryClient[] = [];
  open(pathOf("domains"), (cache) => caches.push(cache));
  await title("Domains");
  pressShortcut();
  const field = await search("renamed");
  await screen.findByText("Nothing matches.");

  const renamed = { ...first.primaryDomain, name: "renamed.test" };
  serveWith({ [listInstances]: () => list({ ...first, primaryDomain: renamed }) });
  await Promise.all(caches.map((cache) => cache.invalidateQueries({ queryKey: ["instances"] })));
  const option = await screen.findByRole("option", { name: /renamed\.test/ });
  expect(screen.queryByText("Nothing matches.")).toBeNull();
  await waitFor(() => expect(field.getAttribute("aria-activedescendant")).toBe(option.id));
  await search("example");
  await screen.findByText("Nothing matches.");
});

test("a button closes the palette, also when nothing matches", async () => {
  serveWith();
  open(pathOf("domains"));
  await title("Domains");
  pressShortcut();
  await search("nothing like it");
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  await waitFor(() => expect(palette()).toBeNull());
});

test("an action waits for its page, and is forgotten when another one is opened", async () => {
  const domains = Promise.withResolvers<Response>();
  serveWith({ [listDomains]: () => domains.promise });
  open(pathOf("settings"));
  await title("Settings");
  pressShortcut();
  await pick("link");
  await title("Domains");
  fireEvent.click(screen.getByRole("link", { name: "Settings" }));
  await title("Settings");
  domains.resolve(list(domain));
  fireEvent.click(screen.getByRole("link", { name: "Domains" }));
  await screen.findByRole("button", { name: "Link domain" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an action that waited does not open over what the User opened meanwhile", async () => {
  const domains = Promise.withResolvers<Response>();
  serveWith({ [listDomains]: () => domains.promise });
  open(pathOf("mail-accounts"));
  await title("Mail accounts");
  pressShortcut();
  await pick("link");
  await title("Domains");
  pressShortcut();
  await waitFor(() => expect(palette()).not.toBeNull());
  domains.resolve(list(domain));
  await screen.findByRole("button", { name: "Link domain", hidden: true });
  await vi.waitFor(() => expect(dialogNames()).toEqual(["Command palette"]));
  pressShortcut();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("an action whose page cannot be read does not start later by itself", async () => {
  serveWith({ [listDomains]: () => problem(403, "forbidden") });
  open(pathOf("settings"));
  await title("Settings");
  pressShortcut();
  await pick("link");
  await title("Domains");
  const retry = await screen.findByRole("button", { name: /try again/i });
  serveWith();
  fireEvent.click(retry);
  await screen.findByRole("button", { name: "Link domain" });
  expect(screen.queryByRole("dialog")).toBeNull();
});
