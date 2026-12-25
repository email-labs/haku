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
  findRow,
  hold,
  listMailAccounts,
  lost,
  mailAccount,
  nextPage,
  noContent,
  page,
  pagesOf,
  press,
  previousPage,
  queryRow,
  recordInto,
  resetPassword,
  search,
  serveMailAccounts,
  users,
  zoe,
} from "./mail-accounts-helpers";
import { answers, drops, goOffline, goOnline, open, problem, serveUntilDropped } from "./signed-in";

// Drawing a full page of 50 rows takes seconds on a busy machine, and a test draws several. What
// never comes is still reported earlier, by the wait for it.
vi.setConfig({ testTimeout: 60_000 });

// Every `waitFor` here is Testing Library's, with the time that signed-in.tsx sets. A read that
// failed is tried again after a second, which is all that Vitest's own would wait.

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
