import { MailAccountId } from "@haku/id";
import type { Domain, MailAccount } from "@haku/sdk/management";
import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  answers,
  drops,
  first,
  goOffline,
  goOnline,
  open,
  organizationId,
  problem,
  serve,
  serveUntilDropped,
} from "./signed-in";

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

const list = (data: readonly unknown[], nextCursor: string | null = null) =>
  Response.json({ data, nextCursor });

test("the table lists every page of Mail Accounts with the storage each uses", async () => {
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: ({ searchParams }) =>
      searchParams.get("cursor") === "second"
        ? list([mailAccount("zoe@example.test", "2500000000", null)])
        : list(
            [
              mailAccount("alex@example.test", "1073741824", "10000000000"),
              mailAccount("ben@example.test", "2048", "10000000000"),
              mailAccount("cleo@example.test", "0", "10000000000"),
            ],
            "second",
          ),
  });
  open(page);
  const row = (address: RegExp) => screen.findByRole("row", { name: address });
  expect((await row(/alex@/)).textContent).toContain("1.07 GB of 10 GB");
  expect((await row(/ben@/)).textContent).toContain("Under 0.01 GB of 10 GB");
  expect((await row(/cleo@/)).textContent).toContain("0 GB of 10 GB");
  expect((await row(/zoe@/)).textContent).toContain("2.5 GB, no limit");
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
  form.getByText(/reset it with the management API/);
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
  await form.findByText(/reset it with the management API/);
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

/** Records what a cache holds at each change it reports, as text. */
const recordInto = (held: string[]) => (cache: QueryClient) => {
  cache.getQueryCache().subscribe(({ query }) => {
    held.push(JSON.stringify([query.queryKey, query.state]));
  });
  cache.getMutationCache().subscribe(({ mutation }) => {
    held.push(JSON.stringify(mutation?.state ?? null));
  });
};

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
  await vi.waitFor(() => expect(held.some((state) => state.includes(created.id))).toBe(true));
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
  await vi.waitFor(() => expect(create).toHaveBeenCalled());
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
  await form.findByText(/reset it with the management API/, undefined, { timeout: 4000 });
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
  await screen.findByRole("row", { name: /alex@example\.test/ });
  // In its place, before the list is read again.
  const shown = screen.getAllByRole("row").map((row) => row.textContent);
  expect(shown.findIndex((text) => text.includes("alex@"))).toBeLessThan(
    shown.findIndex((text) => text.includes("zoe@")),
  );
  await reconnect();
  await screen.findByRole("row", { name: /alex@example\.test/ });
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
}, 12_000);
