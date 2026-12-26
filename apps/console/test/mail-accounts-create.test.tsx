import { MailAccountId } from "@haku/id";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  addresses,
  alex,
  choose,
  createAndClose,
  createMailAccount,
  domain,
  findRow,
  list,
  listDomains,
  listMailAccounts,
  lost,
  mailAccount,
  nextPage,
  noContent,
  page,
  pagesOf,
  press,
  previousPage,
  recordInto,
  search,
  serveMailAccounts,
  submit,
  users,
  zoe,
} from "./mail-accounts-helpers";
import {
  answers,
  drops,
  goOffline,
  goOnline,
  open,
  problem,
  serve,
  serveUntilDropped,
} from "./signed-in";

vi.setConfig({ testTimeout: 60_000 });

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

test("a deletion that did not finish is why no Mail Account can be created", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: () => list([]),
    [createMailAccount]: () => problem(409, "instance-is-deleting"),
  });
  open(page);
  const { form, field } = await submit("alex");
  await form.findByText("The domains here are being deleted");
  expect(form.queryByText(/not verified any more|already exists/)).toBeNull();
  expect(field.value).toBe("alex");
  expect(field.getAttribute("aria-invalid")).toBe("false");
  expect(form.getByRole("combobox", { name: "Domain" }).getAttribute("aria-invalid")).toBe("false");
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
