import type { MailAccount } from "@haku/sdk/management";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  addresses,
  alex,
  choose,
  createAndClose,
  createMailAccount,
  deleteAlex,
  domain,
  findRow,
  hold,
  list,
  listDomains,
  listMailAccounts,
  lost,
  mailAccount,
  noContent,
  page,
  pagesOf,
  queryRow,
  serveMailAccounts,
  zoe,
} from "./mail-accounts-helpers";
import {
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

vi.setConfig({ testTimeout: 60_000 });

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
