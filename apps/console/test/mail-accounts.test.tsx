import { MailAccountId } from "@haku/id";
import type { Domain, MailAccount } from "@haku/sdk/management";
import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  type Answer,
  answers,
  drops,
  first,
  goOffline,
  goOnline,
  instanceStorageQuota,
  open,
  organizationId,
  problem,
  readStorageQuota,
  serve,
  serveUntilDropped,
} from "./signed-in";

// Drawing a full page of 50 rows takes seconds on a busy machine, and a test draws several. What
// never comes is still reported earlier, by the wait for it.
vi.setConfig({ testTimeout: 60_000 });

const page = `/${organizationId}/${first.id}/mail-accounts`;
const listDomains = `GET /v1/instances/${first.id}/domains`;
const listMailAccounts = `GET /v1/instances/${first.id}/mail-accounts`;
const createMailAccount = `POST /v1/instances/${first.id}/mail-accounts`;

const domain: Domain = {
  ...first.primaryDomain,
  status: "admitted",
  instanceId: first.id,
  isPrimary: true,
  requiredRecords: [
    {
      purpose: "mx",
      type: "MX",
      name: "example.test",
      expectedValue: "mx.example.test",
      check: null,
    },
  ],
};

const mailAccount = (address: string, usageBytes: string, limit: string | null): MailAccount => ({
  id: MailAccountId.make(),
  instanceId: first.id,
  address,
  status: "active",
  storageQuota: { limitBytes: null, effectiveLimitBytes: limit, usageBytes },
});

// Every `waitFor` here is Testing Library's, with the time that signed-in.tsx sets. A read that
// failed is tried again after a second, which is all that Vitest's own would wait.

const list = (data: readonly unknown[], nextCursor: string | null = null) =>
  Response.json({ data, nextCursor });

/** Answers the list as the API does, from `mailAccounts` as they are when it is asked. */
const pagesOf =
  (mailAccounts: readonly MailAccount[]): Answer =>
  ({ searchParams }) => {
    const prefix = searchParams.get("prefix") ?? "";
    const after = searchParams.get("cursor") ?? "";
    const limit = Number(searchParams.get("limit") ?? 50);
    const found = mailAccounts
      .filter(({ address }) => address.startsWith(prefix) && address > after)
      .sort((one, other) => (one.address < other.address ? -1 : 1));
    const data = found.slice(0, limit);
    return list(data, found.length > limit ? (data.at(-1)?.address ?? null) : null);
  };

/** Makes `count` Mail Accounts, from user000@example.test on. */
const users = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    mailAccount(`user${String(index).padStart(3, "0")}@example.test`, "0", "10000000000"),
  );

/** Serves an Instance with one verified Domain and these Mail Accounts. */
const serveMailAccounts = (
  mailAccounts: readonly MailAccount[],
  more: Record<string, Answer> = {},
) =>
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: pagesOf(mailAccounts),
    ...more,
  });

// By their text, because looking for a role reads the whole page, which is slow with 50 rows.
const startingWith = (address: string) => new RegExp(`^${address}\\S*$`);
/** Waits for the row of the address that starts like this. */
async function findRow(address: string) {
  const row = (await screen.findByText(startingWith(address))).closest('[role="row"]');
  return row?.textContent ?? "";
}
const queryRow = (address: string) => screen.queryByText(startingWith(address));
/** The addresses in the table, from the top. */
const addresses = () =>
  screen
    .queryAllByText(/^\S+@example\.test$/)
    // Not the signed-in User's own, in the sidebar.
    .filter((element) => element.closest('[role="row"]') !== null)
    .map(({ textContent }) => textContent);
const press = (name: string) =>
  fireEvent.click(screen.queryByLabelText(name) ?? screen.getByText(name));
const nextPage = "Go to next page";
const previousPage = "Go to previous page";
const search = (prefix: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Search by address" }), {
    target: { value: prefix },
  });

test("the table shows the storage that each Mail Account uses", async () => {
  serveMailAccounts([
    mailAccount("alex@example.test", "1073741824", "10000000000"),
    mailAccount("ben@example.test", "2048", "10000000000"),
    mailAccount("cleo@example.test", "0", "10000000000"),
    mailAccount("zoe@example.test", "2500000000", null),
  ]);
  open(page);
  expect(await findRow("alex@")).toContain("1.07 GB of 10 GB");
  expect(await findRow("ben@")).toContain("Under 0.01 GB of 10 GB");
  expect(await findRow("cleo@")).toContain("0 GB of 10 GB");
  expect(await findRow("zoe@")).toContain("2.5 GB, no limit");
  expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();
});

test("many Mail Accounts are shown 50 to a page", async () => {
  serveMailAccounts(users(120));
  open(page);
  await findRow("user000@");
  expect(addresses()).toHaveLength(50);
  expect(screen.getByLabelText(previousPage)).toHaveProperty("ariaDisabled", "true");

  press(nextPage);
  await findRow("user050@");
  expect(addresses()).toHaveLength(50);
  expect(queryRow("user049@")).toBeNull();

  press(nextPage);
  await findRow("user119@");
  expect(addresses()).toHaveLength(20);
  expect(screen.getByLabelText(nextPage)).toHaveProperty("ariaDisabled", "true");

  press(previousPage);
  await findRow("user050@");
  press(previousPage);
  await findRow("user000@");
});

test("a page that Haku cannot read can be tried again, and left", async () => {
  const everyone = users(60);
  serveMailAccounts(everyone);
  open(page);
  await findRow("user000@");
  answers[listMailAccounts] = () => problem(503, "unavailable");
  press(nextPage);
  await screen.findByText("Haku did not answer", undefined, { timeout: 6000 });
  expect(queryRow("user000@")).toBeNull();

  answers[listMailAccounts] = pagesOf(everyone);
  press("Try again");
  await findRow("user050@");
  press(previousPage);
  await findRow("user000@");
});

test("a search finds addresses by how they start, and says when there are none", async () => {
  serveMailAccounts([...users(60), mailAccount("zoe@example.test", "0", null)]);
  open(page);
  await findRow("user000@");
  press(nextPage);
  await findRow("user050@");
  // From the first page of what it finds, whichever page was open.
  search("user00");
  await waitFor(() => expect(addresses()).toHaveLength(10));
  search("oe@");
  await screen.findByText("No address starts with “oe@”");
  expect(screen.queryByText("No mail accounts yet")).toBeNull();
  press("Clear search");
  await findRow("user000@");
  expect(addresses()).toHaveLength(50);
});

/** Records what a cache holds at each change it reports, as text. */
const recordInto = (held: string[]) => (cache: QueryClient) => {
  cache.getQueryCache().subscribe(({ query }) => {
    held.push(JSON.stringify([query.queryKey, query.state]));
  });
  cache.getMutationCache().subscribe(({ mutation }) => {
    held.push(JSON.stringify(mutation?.state ?? null));
  });
};

/** Delays the list's answers to the requests that `isHeld` picks until the test lets them go. */
function hold(isHeld: (searchParams: URLSearchParams) => boolean) {
  const answer = answers[listMailAccounts];
  let asked = false;
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  answers[listMailAccounts] = async (url, request) => {
    // As the API finds it when it is asked, however late that arrives.
    const found = await (answer?.(url, request) ?? problem(500, "internal"));
    if (isHeld(url.searchParams)) {
      asked = true;
      await released;
    }
    return found;
  };
  return { release, waitUntilAsked: () => waitFor(() => expect(asked).toBe(true)) };
}

test("an earlier search that is answered late does not replace a later one", async () => {
  serveMailAccounts([...users(3), mailAccount("zoe@example.test", "0", null)]);
  const held: string[] = [];
  open(page, recordInto(held));
  await findRow("user000@");
  const slow = hold((asked) => asked.get("prefix") === "user");
  search("user");
  await slow.waitUntilAsked();
  search("zoe");
  await waitFor(() => expect(addresses()).toEqual(["zoe@example.test"]));
  held.length = 0;
  slow.release();
  await waitFor(() => expect(held.some((state) => state.includes("user000@"))).toBe(true));
  expect(addresses()).toEqual(["zoe@example.test"]);
});

test("a page that is answered late does not replace a search", async () => {
  serveMailAccounts([...users(60), mailAccount("zoe@example.test", "0", null)]);
  const held: string[] = [];
  open(page, recordInto(held));
  await findRow("user000@");
  const slow = hold((asked) => asked.has("cursor"));
  press(nextPage);
  await slow.waitUntilAsked();
  // Until its page is here, the button cannot skip one.
  expect(screen.getByLabelText(nextPage)).toHaveProperty("ariaDisabled", "true");
  search("zoe");
  await waitFor(() => expect(addresses()).toEqual(["zoe@example.test"]));
  held.length = 0;
  slow.release();
  await waitFor(() => expect(held.some((state) => state.includes("user050@"))).toBe(true));
  expect(addresses()).toEqual(["zoe@example.test"]);
});

test("offline, a page that was not read yet leaves the way back", async () => {
  serveMailAccounts(users(60));
  open(page);
  await findRow("user000@");
  goOffline();
  press(nextPage);
  await screen.findByText("Waiting for your connection");
  press(previousPage);
  await waitFor(() => expect(screen.queryByText("Waiting for your connection")).toBeNull());
  press(nextPage);
  goOnline();
  await findRow("user050@");
});

/** Opens the form of an Instance without Mail Accounts, fills in the address and submits it. */
async function submit(localPart: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Create mail account" }));
  const form = within(await screen.findByRole("dialog", { name: "Create mail account" }));
  const field = form.getByRole<HTMLInputElement>("textbox", { name: "Address" });
  fireEvent.change(field, { target: { value: localPart } });
  const send = () => fireEvent.click(form.getByRole("button", { name: "Create mail account" }));
  send();
  return { form, field, send };
}

const lost = () => Promise.reject(new TypeError("Failed to fetch"));

test("a Mail Account whose answer was lost is found, without saying who created it", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => {
      answers[listMailAccounts] = () => list([mailAccount("alex@example.test", "0", null)]);
      return lost();
    },
  });
  open(page);
  const { form, field } = await submit("alex");
  await form.findByText(/alex@example\.test exists, but the answer to this request was lost/);
  form.getByText(/find it in the table and reset its password/);
  expect(field.value).toBe("alex");
  expect(form.queryByText(/not confirm/)).toBeNull();
});

test("a Mail Account that appears after its answer was lost needs a reset too", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => problem(503, "unavailable"),
  });
  open(page);
  const { form, field, send } = await submit("alex");
  await form.findByText("Haku did not confirm the mail account");
  form.getByText(/alex@example\.test does not exist so far/);
  expect(field.value).toBe("alex");

  answers[createMailAccount] = () => problem(409, "conflict", { existingId: MailAccountId.make() });
  send();
  await form.findByText(/find it in the table and reset its password/);
  expect(field.value).toBe("alex");
});

test("without any answer, a Mail Account may exist", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => {
      answers[listMailAccounts] = lost;
      return lost();
    },
  });
  open(page);
  const { form, field } = await submit("alex");
  await form.findByText(/alex@example\.test may exist by now/);
  expect(field.value).toBe("alex");
});

test("a Domain that is no longer verified is marked beside the choice", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => problem(409, "conflict"),
  });
  open(page);
  const { form, field } = await submit("alex");
  await form.findByText(/example\.test is not verified any more/);
  expect(field.getAttribute("aria-invalid")).toBe("false");
  expect(form.getByRole("combobox", { name: "Domain" }).getAttribute("aria-invalid")).toBe("true");
});

test("the generated password is shown once and never enters a cache", async () => {
  const held: string[] = [];
  const password = "generated-password-for-this-test";
  const created = mailAccount("alex@example.test", "0", "10000000000");
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => {
      answers[listMailAccounts] = () => list([created]);
      return Response.json({ ...created, password }, { status: 201 });
    },
  });
  const router = open(page, recordInto(held));
  await submit("alex");

  const dialog = within(await screen.findByRole("dialog", { name: "Mail account created" }));
  fireEvent.click(dialog.getByRole("button", { name: "Show password" }));
  expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "Password" }).value).toBe(password);
  expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "Server" }).value).toBe(
    "mx.example.test",
  );
  await waitFor(() => expect(held.some((state) => state.includes(created.id))).toBe(true));
  fireEvent.click(dialog.getByRole("button", { name: "Done" }));
  await screen.findByRole("row", { name: /alex@example\.test/ });

  // The mutation itself was recorded, so its result would have been too.
  expect(held.some((state) => state.includes('"localPart":"alex"'))).toBe(true);
  expect(held.some((state) => state.includes(password))).toBe(false);
  expect(document.documentElement.outerHTML).not.toContain(password);
  expect(
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  ).not.toContain(password);
  expect(router.history.location.href).toBe(page);
  expect(JSON.stringify(router.history.location.state)).not.toContain(password);
});

test("a Mail Account submitted offline is never sent and stays typed", async () => {
  const create = vi.fn(() => problem(503, "unavailable"));
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: create,
  });
  open(page);
  await screen.findByRole("button", { name: "Create mail account" });
  goOffline();
  const { form, field, send } = await submit("alex");
  await form.findByText(/Nothing was sent, because your browser is offline/);
  expect(form.queryByText(/not confirm|may exist/)).toBeNull();
  expect(field.value).toBe("alex");
  expect(form.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);

  goOnline();
  // An address that was never sent is simply taken, by whoever has it.
  create.mockImplementation(() => problem(409, "conflict", { existingId: MailAccountId.make() }));
  await screen.findByRole("dialog");
  expect(create).not.toHaveBeenCalled();
  send();
  await form.findByText("alex@example.test already exists. Enter another one.");
  expect(create).toHaveBeenCalledOnce();
});

test("submitting twice at once sends one request", async () => {
  const create = vi.fn(() => new Promise<Response>(() => {}));
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: create,
  });
  open(page);
  fireEvent.click(await screen.findByRole("button", { name: "Create mail account" }));
  const form = await screen.findByRole("dialog", { name: "Create mail account" });
  fireEvent.change(within(form).getByRole("textbox", { name: "Address" }), {
    target: { value: "alex" },
  });
  const button = within(form).getByRole("button", { name: "Create mail account" });
  button.click();
  button.click();
  await waitFor(() => expect(create).toHaveBeenCalled());
  expect(create).toHaveBeenCalledOnce();
});

test("a Mail Account that is found once the lists are read again is not said to be missing", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => {
      answers[listMailAccounts] = lost;
      return lost();
    },
  });
  open(page);
  const { form } = await submit("alex");
  await form.findByText(/alex@example\.test may exist by now/);
  answers[listMailAccounts] = () => list([mailAccount("alex@example.test", "0", null)]);
  await form.findByText(/find it in the table and reset its password/, undefined, {
    timeout: 4000,
  });
  expect(form.queryByText(/may exist by now/)).toBeNull();
});

const alex = mailAccount("alex@example.test", "0", "10000000000");
const zoe = mailAccount("zoe@example.test", "0", "10000000000");

test.each(drops)("a new Mail Account shows when the connection drops %s", async (drop) => {
  serve({ [listDomains]: () => list([domain]), [listMailAccounts]: () => list([zoe]) });
  const reconnect = serveUntilDropped(
    drop,
    createMailAccount,
    { ...alex, password: "generated" },
    { [listMailAccounts]: () => list([alex, zoe]) },
  );
  open(page);
  await submit("alex");
  const dialog = within(await screen.findByRole("dialog", { name: "Mail account created" }));
  fireEvent.click(dialog.getByRole("button", { name: "Done" }));
  // Only the API knows its place, so it is apart until the list is read again.
  expect(await findRow("alex@")).toContain("Just created");
  expect(addresses()).toEqual(["alex@example.test", "zoe@example.test"]);
  await reconnect();
  await waitFor(() => expect(screen.queryByText("Just created")).toBeNull());
  expect(addresses()).toEqual(["alex@example.test", "zoe@example.test"]);
});

test("a new Mail Account stays in the list, with a retry, when reading it again fails", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => {
      answers[listMailAccounts] = () => problem(500, "internal");
      return Response.json({ ...alex, password: "generated" }, { status: 201 });
    },
  });
  open(page);
  await submit("alex");
  const dialog = within(await screen.findByRole("dialog", { name: "Mail account created" }));
  fireEvent.click(dialog.getByRole("button", { name: "Done" }));
  // A read is tried three times, over three seconds, before it counts as failed.
  const alert = await screen.findByRole("alert", undefined, { timeout: 6000 });
  expect(alert.textContent).toContain("Haku did not answer");
  screen.getByRole("row", { name: /alex@example\.test/ });

  answers[listMailAccounts] = () => list([alex, zoe]);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("row", { name: /zoe@example\.test/ });
  expect(screen.queryByRole("alert")).toBeNull();
});

/** Creates a Mail Account in the open console and closes its password. */
async function createAndClose(localPart: string) {
  await submit(localPart);
  const dialog = within(await screen.findByRole("dialog", { name: "Mail account created" }));
  fireEvent.click(dialog.getByRole("button", { name: "Done" }));
}

test.each(drops)(
  "a new Mail Account of another page shows when the connection drops %s",
  async (drop) => {
    const everyone = users(60);
    serveMailAccounts(everyone);
    const reconnect = serveUntilDropped(
      drop,
      createMailAccount,
      { ...zoe, password: "generated" },
      { [listMailAccounts]: pagesOf([...everyone, zoe]) },
    );
    open(page);
    await findRow("user000@");
    await createAndClose("zoe");
    expect(await findRow("zoe@")).toContain("Just created");
    await reconnect();
    // The first page is read again, and the new one is not in it.
    await findRow("zoe@");
    press(nextPage);
    await findRow("user050@");
    expect(addresses().filter((address) => address === zoe.address)).toHaveLength(1);
    expect(screen.queryByText("Just created")).toBeNull();
  },
);

test("new Mail Accounts stay on every page until the lists are read again", async () => {
  const everyone = users(60);
  const working = pagesOf(everyone);
  serveMailAccounts(everyone);
  const created = [alex, zoe];
  answers[createMailAccount] = () => {
    answers[listMailAccounts] = () => problem(500, "internal");
    const next = created.shift();
    everyone.push(...(next ? [next] : []));
    return Response.json({ ...next, password: "generated" }, { status: 201 });
  };
  const router = open(page);
  await findRow("user000@");
  press(nextPage);
  await findRow("user050@");
  await createAndClose("alex");
  await findRow("alex@");
  await createAndClose("zoe");
  await findRow("zoe@");
  await findRow("alex@");

  // On the first page as it was read before, which has neither of them.
  press(previousPage);
  await findRow("user000@");
  expect(addresses().filter((address) => !address.startsWith("user"))).toEqual([
    zoe.address,
    alex.address,
  ]);
  await router.navigate({ to: page.replace("mail-accounts", "domains") });
  await screen.findByRole("heading", { name: "Domains", level: 1 });
  await router.navigate({ to: page });
  await findRow("user000@");
  await findRow("alex@");
  await findRow("zoe@");

  // Once read, each is only where the API puts it.
  await screen.findByText("Try again", undefined, { timeout: 6000 });
  answers[listMailAccounts] = working;
  press("Try again");
  await waitFor(() => expect(screen.queryByText("Just created")).toBeNull());
  expect(addresses()).toHaveLength(50);
  expect(addresses()[0]).toBe(alex.address);
  press(nextPage);
  await findRow("zoe@");
  expect(addresses()).toHaveLength(12);
  expect(screen.queryByText("Just created")).toBeNull();
});

test("a page that was empty can be opened again once it has a Mail Account", async () => {
  const everyone = [...users(50), zoe];
  const another = mailAccount("zack@example.test", "0", "10000000000");
  serveMailAccounts(everyone, {
    [`DELETE /v1/mail-accounts/${zoe.id}`]: () => {
      everyone.pop();
      return noContent();
    },
    [createMailAccount]: () => {
      everyone.push(another);
      return Response.json({ ...another, password: "generated" }, { status: 201 });
    },
  });
  open(page);
  await findRow("user000@");
  press(nextPage);
  const { confirm } = await choose(zoe.address, "Delete mail account");
  confirm();
  await findRow("user049@");
  await waitFor(() => expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull());
  await createAndClose("zack");
  await screen.findByRole("navigation", { name: "Pagination" });
  press(nextPage);
  await waitFor(() => expect(addresses()).toEqual([another.address]));
  screen.getByText("Page 2");
});

test("a new Mail Account shows during a search that does not find it", async () => {
  const everyone = [...users(3), zoe];
  serveMailAccounts(everyone, {
    [createMailAccount]: () => {
      everyone.push(alex);
      return Response.json({ ...alex, password: "generated" }, { status: 201 });
    },
  });
  open(page);
  await findRow("user000@");
  search("nobody");
  await screen.findByText(/No address starts with/);
  await createAndClose("alex");
  await findRow("alex@");
  search("zoe");
  await waitFor(() => expect(addresses()).toEqual([zoe.address]));
});

const resetPassword = `POST /v1/mail-accounts/${alex.id}/password-reset`;
const deleteAlex = `DELETE /v1/mail-accounts/${alex.id}`;
const noContent = () => new Response(null, { status: 204 });

/** Opens the confirmation that an action of a row's menu leads to. */
async function choose(address: string, action: "Reset password" | "Delete mail account") {
  fireEvent.click(await screen.findByRole("button", { name: `Actions: ${address}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
  const dialog = within(await screen.findByRole("alertdialog"));
  return { dialog, confirm: () => fireEvent.click(dialog.getByRole("button", { name: action })) };
}

test("a reset password is shown once and never enters a cache", async () => {
  const held: string[] = [];
  const password = "replacement-password-for-this-test";
  const reset = vi.fn(() => Response.json({ password }));
  serveMailAccounts([alex, zoe], { [resetPassword]: reset });
  const router = open(page, recordInto(held));
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  dialog.getByText(/alex@example\.test/);
  expect(reset).not.toHaveBeenCalled();
  confirm();

  const shown = within(await screen.findByRole("dialog", { name: "Password reset" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(shown.getByRole("button", { name: "Show password" }));
  const value = (name: string) => shown.getByRole<HTMLInputElement>("textbox", { name }).value;
  expect(value("Password")).toBe(password);
  expect(value("Address")).toBe(alex.address);
  expect(value("Server")).toBe("mx.example.test");
  fireEvent.click(shown.getByRole("button", { name: "Done" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: `Actions: ${alex.address}` }),
    ),
  );
  expect(held.some((state) => state.includes(alex.id))).toBe(true);
  expect(held.some((state) => state.includes(password))).toBe(false);
  expect(document.documentElement.outerHTML).not.toContain(password);
  expect(
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  ).not.toContain(password);
  expect(router.history.location.href).toBe(page);
});

/** Creates alex@example.test, on an Instance with these Mail Accounts, and sees the API place it. */
async function createAndPlace(everyone: MailAccount[]) {
  serveMailAccounts(everyone, {
    [createMailAccount]: () => {
      everyone.push(alex);
      return Response.json({ ...alex, password: "generated" }, { status: 201 });
    },
  });
  open(page);
  await findRow(everyone[0]?.address ?? "");
  await createAndClose("alex");
  await findRow("alex@");
  await waitFor(() => expect(screen.queryByText("Just created")).toBeNull());
}

test("a new Mail Account that is deleted elsewhere does not come back", async () => {
  const everyone = [zoe];
  await createAndPlace(everyone);
  everyone.splice(0, 2, zoe, mailAccount("ben@example.test", "0", null));
  // Coming back online reads the lists again.
  goOffline();
  goOnline();
  await findRow("ben@");
  expect(addresses()).toEqual(["ben@example.test", zoe.address]);
});

test("a new Mail Account that a reset finds deleted does not come back", async () => {
  const everyone = [zoe];
  await createAndPlace(everyone);
  answers[resetPassword] = () => {
    everyone.splice(0, 2, zoe, mailAccount("ben@example.test", "0", null));
    return problem(404, "not-found");
  };
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  confirm();
  await dialog.findByText("This mail account no longer exists");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await findRow("ben@");
  expect(addresses()).toEqual(["ben@example.test", zoe.address]);
});

test("a new Mail Account of another page goes once a reset finds it deleted", async () => {
  const everyone = users(60);
  serveMailAccounts(everyone, {
    [createMailAccount]: () => {
      everyone.push(zoe);
      return Response.json({ ...zoe, password: "generated" }, { status: 201 });
    },
    [`POST /v1/mail-accounts/${zoe.id}/password-reset`]: () => {
      everyone.pop();
      return problem(404, "not-found");
    },
  });
  open(page);
  await findRow("user000@");
  await createAndClose("zoe");
  await findRow("zoe@");
  // By its text: with 50 rows, looking for a role is slow.
  fireEvent.click(screen.getByLabelText(`Actions: ${zoe.address}`));
  fireEvent.click(await screen.findByText("Reset password"));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Reset password" }));
  await dialog.findByText("This mail account no longer exists");
  await waitFor(() => expect(queryRow("zoe@")).toBeNull());
});

test("a delayed search does not bring back what a reset found deleted", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, {
    [resetPassword]: () => {
      everyone.shift();
      return problem(404, "not-found");
    },
  });
  open(page);
  await findRow("alex@");
  const slow = hold((asked) => asked.get("prefix") === "alex");
  search("alex");
  await slow.waitUntilAsked();
  search("");
  await waitFor(() => expect(screen.queryByText("Loading")).toBeNull());
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  confirm();
  await dialog.findByText("This mail account no longer exists");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(addresses()).toEqual([zoe.address]));

  goOffline();
  slow.release();
  search("alex");
  // Nothing is known about this search, so it waits instead of showing the late answer.
  await screen.findByText("Waiting for your connection");
  expect(queryRow("alex@")).toBeNull();
});

test("a search that a reset interrupts is made again", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, {
    [resetPassword]: () => {
      everyone.shift();
      return problem(404, "not-found");
    },
  });
  open(page);
  await findRow("alex@");
  let searches = 0;
  const slow = hold((asked) => asked.get("prefix") === "alex" && ++searches === 1);
  search("alex");
  await slow.waitUntilAsked();
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  confirm();
  await dialog.findByText("This mail account no longer exists");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  // The first answer never arrives.
  await screen.findByText("No address starts with “alex”");
  slow.release();
});

test.each(["can", "cannot"])(
  "an address that is created again has one row when the lists %s be read",
  async (read) => {
    const everyone = [zoe];
    await createAndPlace(everyone);
    const again = mailAccount(alex.address, "0", null);
    answers[createMailAccount] = () => {
      everyone.splice(0, 2, zoe, again);
      if (read === "cannot") {
        answers[listMailAccounts] = () => problem(500, "internal");
      }
      return Response.json({ ...again, password: "generated" }, { status: 201 });
    };
    // Another session has deleted the first one.
    await createAndClose("alex");
    await waitFor(() => expect(document.body.textContent).toContain("0 GB, no limit"));
    expect(addresses()).toEqual([alex.address, zoe.address]);
    if (read === "can") {
      await waitFor(() => expect(screen.queryByText("Just created")).toBeNull());
      expect(addresses()).toEqual([alex.address, zoe.address]);
    }
  },
);

test("a reset without an answer may have replaced the password, and can be repeated", async () => {
  serveMailAccounts([alex], { [resetPassword]: lost });
  open(page);
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  confirm();
  await dialog.findByText("Haku did not confirm the new password");
  dialog.getByText(/old password may already have stopped working/);

  // What was said about the first attempt stays true when the next one is not even sent.
  goOffline();
  confirm();
  await dialog.findByText(/Nothing was sent/);
  dialog.getByText(/old password may already have stopped working/);
  expect(dialog.queryByText(/still works/)).toBeNull();

  goOnline();
  answers[resetPassword] = () => Response.json({ password: "generated" });
  confirm();
  await screen.findByRole("dialog", { name: "Password reset" });
});

test("a reset that is asked for offline is never sent", async () => {
  const reset = vi.fn(() => Response.json({ password: "generated" }));
  serveMailAccounts([alex], { [resetPassword]: reset });
  open(page);
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  goOffline();
  confirm();
  await dialog.findByText(/Nothing was sent/);
  dialog.getByText(/The old password still works/);
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  goOnline();
  await findRow("alex@");
  expect(reset).not.toHaveBeenCalled();
});

test("a password of a Mail Account that is gone cannot be reset", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, {
    [resetPassword]: () => {
      everyone.shift();
      return problem(404, "not-found");
    },
  });
  open(page);
  const { dialog, confirm } = await choose(alex.address, "Reset password");
  confirm();
  await dialog.findByText("This mail account no longer exists");
  expect(dialog.queryByRole("button", { name: "Reset password" })).toBeNull();
  await waitFor(() => expect(document.body.textContent).toContain(zoe.address));
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(queryRow("alex@")).toBeNull());
});

test.each([
  ["Reset password", resetPassword],
  ["Delete mail account", deleteAlex],
] as const)("%s, confirmed twice at once, sends one request", async (action, request) => {
  const change = vi.fn(() => new Promise<Response>(() => {}));
  serveMailAccounts([alex], { [request]: change });
  open(page);
  const { dialog } = await choose(alex.address, action);
  const button = dialog.getByRole("button", { name: action });
  button.click();
  button.click();
  await waitFor(() => expect(change).toHaveBeenCalled());
  expect(change).toHaveBeenCalledOnce();
});

test.each([
  ["Reset password", resetPassword],
  ["Delete mail account", deleteAlex],
] as const)("%s does not lock its dialog when the connection drops", async (action, request) => {
  serveMailAccounts([alex], {
    [request]: () => {
      goOffline();
      return lost();
    },
  });
  open(page);
  const { dialog, confirm } = await choose(alex.address, action);
  confirm();
  await dialog.findByText(/did not confirm/);
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test.each(drops)("a deleted Mail Account goes when the connection drops %s", async (drop) => {
  serveMailAccounts([alex, zoe]);
  const reconnect = serveUntilDropped(drop, deleteAlex, undefined, {
    [listMailAccounts]: pagesOf([zoe]),
  });
  open(page);
  const { dialog, confirm } = await choose(alex.address, "Delete mail account");
  dialog.getByText(/all its mail/);
  confirm();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() => expect(addresses()).toEqual([zoe.address]));
  await reconnect();
  await findRow("zoe@");
  expect(queryRow("alex@")).toBeNull();
});

test("a deletion that Compute did not finish is repeated from the same dialog", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, {
    [deleteAlex]: () => {
      // As the API does: it leaves out a Mail Account that Compute has already removed.
      everyone.shift();
      return problem(503, "unavailable");
    },
  });
  open(page);
  const { dialog, confirm } = await choose(alex.address, "Delete mail account");
  confirm();
  await dialog.findByText("Haku did not confirm the deletion");
  await waitFor(() => expect(document.body.textContent).toContain(zoe.address));
  answers[deleteAlex] = noContent;
  confirm();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(addresses()).toEqual([zoe.address]);
});

test("a deletion whose answer was lost ends once the Mail Account is gone", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, { [deleteAlex]: lost });
  open(page);
  const { dialog, confirm } = await choose(alex.address, "Delete mail account");
  confirm();
  await dialog.findByText("Haku did not confirm the deletion");
  everyone.shift();
  answers[deleteAlex] = () => problem(404, "not-found");
  confirm();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() => expect(addresses()).toEqual([zoe.address]));
});

test("deleting the only Mail Account leaves the focus on creating one", async () => {
  const everyone = [alex];
  serveMailAccounts(everyone, {
    [deleteAlex]: () => {
      everyone.pop();
      return noContent();
    },
  });
  open(page);
  const { confirm } = await choose(alex.address, "Delete mail account");
  confirm();
  await screen.findByText("No mail accounts yet");
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Create mail account" }),
    ),
  );
});

test("deleting the last Mail Account of a page leads to the page before it", async () => {
  const everyone = [...users(50), zoe];
  serveMailAccounts(everyone, {
    [`DELETE /v1/mail-accounts/${zoe.id}`]: () => {
      // The lists cannot be read again either.
      answers[listMailAccounts] = () => problem(500, "internal");
      return noContent();
    },
  });
  open(page);
  await findRow("user000@");
  press(nextPage);
  const { confirm } = await choose(zoe.address, "Delete mail account");
  confirm();
  await findRow("user049@");
  expect(queryRow("zoe@")).toBeNull();
});

/** Opens the form, and records what it asks the API for each time it is submitted. */
async function openForm(more: Parameters<typeof serve>[0]) {
  const asked: unknown[] = [];
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: async (_, request) => {
      asked.push(await request.json());
      return Response.json({ ...alex, password: "generated" }, { status: 201 });
    },
    ...more,
  });
  open(page);
  fireEvent.click(await screen.findByRole("button", { name: "Create mail account" }));
  const form = within(await screen.findByRole("dialog", { name: "Create mail account" }));
  fireEvent.change(form.getByRole("textbox", { name: "Address" }), { target: { value: "alex" } });
  const limit = form.getByRole<HTMLInputElement>("textbox", { name: "Storage limit" });
  const send = () => fireEvent.click(form.getByRole("button", { name: "Create mail account" }));
  return { asked, form, limit, send };
}

test("a new Mail Account gets the limited default, which the form shows", async () => {
  const { asked, form, send } = await openForm({});
  await form.findByText(/The default is 5 GB\. .*a mail account cannot be unlimited/);
  expect(form.getByRole("switch", { name: "Default Storage limit" })).toHaveProperty(
    "ariaChecked",
    "true",
  );
  expect(form.queryByRole("switch", { name: /Unlimited/ })).toBeNull();
  send();
  await screen.findByRole("dialog", { name: "Mail account created" });
  expect(asked).toEqual([{ address: "alex@example.test", storageLimitBytes: null }]);
});

test("a new Mail Account can have a limit of its own, which must be whole gigabytes", async () => {
  const { asked, form, limit, send } = await openForm({});
  await form.findByText(/The default is 5 GB/);
  fireEvent.click(form.getByRole("switch", { name: "Default Storage limit" }));
  fireEvent.change(limit, { target: { value: "2.5" } });
  send();
  await form.findByText("Enter a whole number of gigabytes, or turn on Default.");
  expect(limit.value).toBe("2.5");
  expect(document.activeElement).toBe(limit);
  expect(asked).toEqual([]);
  fireEvent.change(limit, { target: { value: "2" } });
  send();
  await screen.findByRole("dialog", { name: "Mail account created" });
  expect(asked).toEqual([{ address: "alex@example.test", storageLimitBytes: "2000000000" }]);
});

test("a new Mail Account can be unlimited while the default is", async () => {
  const { asked, form, send } = await openForm({
    [readStorageQuota]: () =>
      Response.json(instanceStorageQuota({ mailAccountDefaultBytes: null })),
  });
  await form.findByText(/Unlimited is the default/);
  form.getByRole("switch", { name: "Unlimited Storage limit" });
  send();
  await screen.findByRole("dialog", { name: "Mail account created" });
  expect(asked).toEqual([{ address: "alex@example.test", storageLimitBytes: null }]);
});

test("a limit stays typed when the answer to a new Mail Account was lost", async () => {
  const { form, limit, send } = await openForm({ [createMailAccount]: lost });
  fireEvent.click(form.getByRole("switch", { name: "Default Storage limit" }));
  fireEvent.change(limit, { target: { value: "2" } });
  send();
  await form.findByText(/did not confirm/);
  expect(limit.value).toBe("2");
});

test("without knowing the default, a Mail Account is created all the same", async () => {
  const { form, send } = await openForm({ [readStorageQuota]: () => problem(503, "unavailable") });
  await form.findByText(/current default could not be read/);
  send();
  await screen.findByRole("dialog", { name: "Mail account created" });
});

test("a changed default shows on the Mail Accounts that have it, without a connection", async () => {
  const ben = mailAccount("ben@example.test", "0", "3000000000");
  const own = { ...ben, storageQuota: { ...ben.storageQuota, limitBytes: "3000000000" } };
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([mailAccount("alex@example.test", "0", "5000000000"), own]),
    [`PATCH /v1/instances/${first.id}/storage-quota`]: () => {
      goOffline();
      return Response.json(instanceStorageQuota({ mailAccountDefaultBytes: "6000000000" }));
    },
  });
  const router = open(page);
  expect(await findRow("alex@")).toContain("0 GB of 5 GB");
  await router.navigate({ to: `/${organizationId}/${first.id}/settings` });
  const field = await screen.findByRole("textbox", { name: "Each mail account" });
  fireEvent.change(field, { target: { value: "6" } });
  fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save limits" }).ariaDisabled).toBe("true"),
  );
  await router.navigate({ to: page });
  expect(await findRow("alex@")).toContain("0 GB of 6 GB");
  expect(await findRow("ben@")).toContain("0 GB of 3 GB");
});

test("the advice about a mistaken limit follows the default", async () => {
  const { form, limit, send } = await openForm({
    [readStorageQuota]: () =>
      Response.json(instanceStorageQuota({ mailAccountDefaultBytes: null })),
  });
  fireEvent.click(await form.findByRole("switch", { name: "Unlimited Storage limit" }));
  fireEvent.change(limit, { target: { value: "2.5" } });
  send();
  await form.findByText("Enter a whole number of gigabytes, or turn on Unlimited.");
  answers[readStorageQuota] = () => Response.json(instanceStorageQuota());
  fireEvent(window, new Event("visibilitychange"));
  await form.findByText("Enter a whole number of gigabytes, or turn on Default.");
  expect(form.queryByText(/turn on Unlimited/)).toBeNull();
  expect(limit.value).toBe("2.5");
});

const limitAlex = `PATCH /v1/mail-accounts/${alex.id}/storage-quota`;
const updateInstanceStorageQuota = `PATCH /v1/instances/${first.id}/storage-quota`;

/** A Mail Account with a limit of its own, or with an Instance's default of 5 GB. */
const limited = (to: MailAccount, limitBytes: string | null): MailAccount => ({
  ...to,
  storageQuota: {
    ...to.storageQuota,
    limitBytes,
    effectiveLimitBytes: limitBytes ?? "5000000000",
  },
});

/** Opens the dialog that changes the limit of alex@example.test. */
async function openLimit() {
  fireEvent.click(await screen.findByRole("button", { name: `Actions: ${alex.address}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Change storage limit" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Change storage limit" }));
  const field = dialog.getByRole<HTMLInputElement>("textbox", { name: "Storage limit" });
  const button = dialog.getByRole("button", { name: "Save limit" });
  return {
    dialog,
    field,
    button,
    toggle: (name: "Default" | "Unlimited") =>
      fireEvent.click(dialog.getByRole("switch", { name: `${name} Storage limit` })),
    type: (value: string) => fireEvent.change(field, { target: { value } }),
    save: () => fireEvent.click(button),
  };
}
const limitIsClosed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

test.each(drops)("a changed limit shows when the connection drops %s", async (drop) => {
  const asked: unknown[] = [];
  const changed = limited(alex, "2000000000");
  serveMailAccounts([limited(alex, null), zoe]);
  const reconnect = serveUntilDropped(drop, limitAlex, changed.storageQuota, {
    [listMailAccounts]: pagesOf([changed, zoe]),
  });
  const answer = answers[limitAlex];
  answers[limitAlex] = async (url, request) => {
    asked.push(await request.clone().json());
    return answer?.(url, request) ?? problem(500, "internal");
  };
  open(page);
  const { dialog, field, toggle, type, save } = await openLimit();
  dialog.getByText(/alex@example\.test/);
  await dialog.findByText(/The default is 5 GB\. .*a mail account cannot be unlimited/);
  expect(dialog.queryByRole("switch", { name: /Unlimited/ })).toBeNull();
  toggle("Default");
  type("2.5");
  save();
  await dialog.findByText("Enter a whole number of gigabytes, or turn on Default.");
  expect(document.activeElement).toBe(field);
  type("2");
  save();
  await limitIsClosed();
  expect(asked).toEqual([{ limitBytes: "2000000000" }]);
  expect(await findRow("alex@")).toContain("0 GB of 2 GB");
  expect(await findRow("zoe@")).toContain("0 GB of 10 GB");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText(`Actions: ${alex.address}`)),
  );
  await reconnect();
  expect(await findRow("alex@")).toContain("0 GB of 2 GB");
});

test("a Mail Account returns to the default", async () => {
  const everyone = [limited(alex, "2000000000")];
  const asked: unknown[] = [];
  serveMailAccounts(everyone, {
    [limitAlex]: async (_, request) => {
      asked.push(await request.json());
      everyone[0] = limited(alex, null);
      return Response.json(everyone[0].storageQuota);
    },
  });
  open(page);
  const { dialog, field, toggle, save } = await openLimit();
  await dialog.findByText(/The default is 5 GB/);
  expect(field.value).toBe("2");
  toggle("Default");
  save();
  await limitIsClosed();
  expect(asked).toEqual([{ limitBytes: null }]);
  expect(await findRow("alex@")).toContain("0 GB of 5 GB");
});

test("a Mail Account can become unlimited while the default is", async () => {
  const unlimited = { ...alex.storageQuota, limitBytes: null, effectiveLimitBytes: null };
  const everyone = [limited(alex, "2000000000")];
  const asked: unknown[] = [];
  serveMailAccounts(everyone, {
    [readStorageQuota]: () =>
      Response.json(instanceStorageQuota({ mailAccountDefaultBytes: null })),
    [limitAlex]: async (_, request) => {
      asked.push(await request.json());
      everyone[0] = { ...alex, storageQuota: unlimited };
      return Response.json(unlimited);
    },
  });
  open(page);
  const { dialog, toggle, save } = await openLimit();
  await dialog.findByText(/Unlimited is the default/);
  toggle("Unlimited");
  save();
  await limitIsClosed();
  expect(asked).toEqual([{ limitBytes: null }]);
  expect(await findRow("alex@")).toContain("0 GB, no limit");
});

const unlimitedDefault = () =>
  Response.json(instanceStorageQuota({ mailAccountDefaultBytes: null }));
/** Why a default that was read earlier may not hold any more. */
const outdated = {
  "fails to be read": () => {
    answers[readStorageQuota] = () => problem(503, "unavailable");
  },
  "cannot be read offline": goOffline,
};

test.each(Object.entries(outdated))(
  "an earlier unlimited default is not offered to a new Mail Account when it %s",
  async (_, happens) => {
    const { form } = await openForm({
      [readStorageQuota]: unlimitedDefault,
      [createMailAccount]: () =>
        Response.json({ ...limited(alex, null), password: "generated" }, { status: 201 }),
    });
    await form.findByText(/Unlimited is the default/);
    fireEvent.click(form.getByRole("button", { name: "Cancel" }));
    await limitIsClosed();
    happens();
    fireEvent.click(screen.getByRole("button", { name: "Create mail account" }));
    const again = within(await screen.findByRole("dialog", { name: "Create mail account" }));
    await again.findByText(/current default could not be read/);
    again.getByRole("switch", { name: "Default Storage limit" });
    expect(again.queryByText(/unlimited/i)).toBeNull();
    // The User decides without knowing it, and sees what it came to.
    goOnline();
    fireEvent.change(again.getByRole("textbox", { name: "Address" }), {
      target: { value: "alex" },
    });
    fireEvent.click(again.getByRole("button", { name: "Create mail account" }));
    const shown = within(await screen.findByRole("dialog", { name: "Mail account created" }));
    fireEvent.click(shown.getByRole("button", { name: "Done" }));
    expect(await findRow("alex@")).toContain("0 GB of 5 GB");
  },
);

test.each(Object.entries(outdated))(
  "an earlier unlimited default is not offered to a Mail Account when it %s",
  async (_, happens) => {
    const everyone = [limited(alex, "2000000000")];
    serveMailAccounts(everyone, {
      [readStorageQuota]: unlimitedDefault,
      [limitAlex]: () => {
        everyone[0] = limited(alex, null);
        return Response.json(everyone[0].storageQuota);
      },
    });
    open(page);
    const earlier = await openLimit();
    await earlier.dialog.findByText(/Unlimited is the default/);
    fireEvent.click(earlier.dialog.getByRole("button", { name: "Cancel" }));
    await limitIsClosed();
    happens();
    const { dialog, toggle, save } = await openLimit();
    await dialog.findByText(/current default could not be read/);
    expect(dialog.queryByText(/unlimited/i)).toBeNull();
    toggle("Default");
    goOnline();
    save();
    await limitIsClosed();
    expect(await findRow("alex@")).toContain("0 GB of 5 GB");
  },
);

test("an earlier unlimited default is not offered before it is read again", async () => {
  serveMailAccounts([limited(alex, "2000000000")], { [readStorageQuota]: unlimitedDefault });
  open(page);
  const earlier = await openLimit();
  await earlier.dialog.findByText(/Unlimited is the default/);
  fireEvent.click(earlier.dialog.getByRole("button", { name: "Cancel" }));
  await limitIsClosed();
  const reading = Promise.withResolvers<Response>();
  answers[readStorageQuota] = () => reading.promise;
  const { dialog } = await openLimit();
  dialog.getByRole("switch", { name: "Default Storage limit" });
  reading.resolve(Response.json(instanceStorageQuota()));
  await dialog.findByText(/The default is 5 GB/);
});

test("a Mail Account that is gone is not taken for a limit that was confirmed", async () => {
  const everyone = [limited(alex, "2000000000"), zoe];
  serveMailAccounts(everyone, {
    [limitAlex]: () => {
      everyone.shift();
      return problem(404, "not-found");
    },
  });
  open(page);
  const { dialog, field, type, save } = await openLimit();
  everyone[0] = limited(alex, "3000000000");
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(field.value).toBe("3"));
  // What the limit was when the dialog opened.
  type("2");
  save();
  await dialog.findByText("This mail account no longer exists");
  await waitFor(() => expect(queryRow("alex@")).toBeNull());
  // On the page itself: a dialog that has closed still has its text.
  screen.getByText("This mail account no longer exists");
  expect(screen.queryByRole("dialog")).not.toBeNull();
});

test("a limit that is not whole gigabytes is shown as it is, and only an edit is sent", async () => {
  const change = vi.fn(() => problem(500, "internal"));
  serveMailAccounts([limited(alex, "2500000001")], { [limitAlex]: change });
  open(page);
  const { field, button, type, save } = await openLimit();
  expect(field.value).toBe("2.500000001");
  save();
  type("3");
  expect(button.ariaDisabled).not.toBe("true");
  type("2.500000001");
  expect(button.ariaDisabled).toBe("true");
  save();
  expect(change).not.toHaveBeenCalled();
});

test("a changed limit and a changed default show on a new Mail Account at once", async () => {
  const everyone = [zoe];
  serveMailAccounts(everyone, {
    [createMailAccount]: () => {
      // From here on, the lists cannot be read.
      answers[listMailAccounts] = () => problem(500, "internal");
      return Response.json({ ...limited(alex, null), password: "generated" }, { status: 201 });
    },
    [updateInstanceStorageQuota]: () =>
      Response.json(instanceStorageQuota({ mailAccountDefaultBytes: "6000000000" })),
    [limitAlex]: () => Response.json(limited(alex, "2000000000").storageQuota),
  });
  const router = open(page);
  await findRow("zoe@");
  await createAndClose("alex");
  expect(await findRow("alex@")).toContain("Just created");

  await router.navigate({ to: `/${organizationId}/${first.id}/settings` });
  const field = await screen.findByRole("textbox", { name: "Each mail account" });
  fireEvent.change(field, { target: { value: "6" } });
  fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save limits" }).ariaDisabled).toBe("true"),
  );
  await router.navigate({ to: page });
  expect(await findRow("alex@")).toContain("0 GB of 6 GB");

  const { toggle, type, save } = await openLimit();
  toggle("Default");
  type("2");
  save();
  await limitIsClosed();
  expect(await findRow("alex@")).toContain("0 GB of 2 GB");
});

test("a limit whose answer was lost stays typed, until the list confirms it", async () => {
  const everyone = [limited(alex, "3000000000")];
  serveMailAccounts(everyone, {
    [limitAlex]: () => {
      goOffline();
      return lost();
    },
  });
  open(page);
  const { dialog, field, type, save } = await openLimit();
  type("2");
  save();
  await dialog.findByText("Haku did not confirm the new limit");
  expect(field.value).toBe("2");
  save();
  await dialog.findByText(/Nothing was sent/);
  expect(field.value).toBe("2");
  everyone[0] = limited(alex, "2000000000");
  goOnline();
  await limitIsClosed();
  expect(await findRow("alex@")).toContain("0 GB of 2 GB");
});

test("the dialog of a limit is not locked when the connection drops", async () => {
  serveMailAccounts([limited(alex, "3000000000")], {
    [limitAlex]: () => {
      goOffline();
      return lost();
    },
  });
  open(page);
  const { dialog, type, save } = await openLimit();
  type("2");
  save();
  await dialog.findByText("Haku did not confirm the new limit");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await limitIsClosed();
  expect(await findRow("alex@")).toContain("0 GB of 3 GB");
});

test("a limit that Haku refuses stays typed", async () => {
  serveMailAccounts([limited(alex, "3000000000")], {
    [limitAlex]: () => problem(403, "forbidden"),
  });
  open(page);
  const { dialog, field, type, save } = await openLimit();
  type("2");
  save();
  await dialog.findByText("Haku refused the new limit");
  expect(field.value).toBe("2");
});

test("a limit saved twice at once sends one request", async () => {
  const change = vi.fn(() => new Promise<Response>(() => {}));
  serveMailAccounts([limited(alex, "3000000000")], { [limitAlex]: change });
  open(page);
  const { button, type } = await openLimit();
  type("2");
  button.click();
  button.click();
  await waitFor(() => expect(change).toHaveBeenCalled());
  expect(change).toHaveBeenCalledOnce();
});

test("the limit of a Mail Account that is gone cannot be changed", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, {
    [limitAlex]: () => {
      everyone.shift();
      return problem(404, "not-found");
    },
  });
  open(page);
  const { dialog, toggle, type, save } = await openLimit();
  // A read that began before must not bring it back.
  const slow = hold(() => true);
  fireEvent(window, new Event("visibilitychange"));
  await slow.waitUntilAsked();
  toggle("Default");
  type("2");
  save();
  await dialog.findByText("This mail account no longer exists");
  expect(dialog.queryByRole("button", { name: "Save limit" })).toBeNull();
  slow.release();
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await limitIsClosed();
  await waitFor(() => expect(addresses()).toEqual([zoe.address]));
});

test("deleting a Mail Account reads what the Instance uses again", async () => {
  const everyone = [alex, zoe];
  serveMailAccounts(everyone, {
    [readStorageQuota]: () =>
      Response.json(
        instanceStorageQuota({ usageBytes: everyone.length > 1 ? "10000000000" : "0" }),
      ),
    [deleteAlex]: () => {
      everyone.shift();
      return noContent();
    },
  });
  open(page);
  await screen.findByText("example.test has no storage left");
  const { confirm } = await choose(alex.address, "Delete mail account");
  confirm();
  await waitFor(() => expect(screen.queryByText("example.test has no storage left")).toBeNull());
});
