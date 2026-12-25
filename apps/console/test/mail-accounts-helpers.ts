import { MailAccountId } from "@haku/id";
import type { Domain, MailAccount } from "@haku/sdk/management";
import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

import { type Answer, answers, first, organizationId, problem, serve } from "./signed-in";

export const page = `/${organizationId}/${first.id}/mail-accounts`;
export const listDomains = `GET /v1/instances/${first.id}/domains`;
export const listMailAccounts = `GET /v1/instances/${first.id}/mail-accounts`;
export const createMailAccount = `POST /v1/instances/${first.id}/mail-accounts`;

export const domain: Domain = {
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

export const mailAccount = (
  address: string,
  usageBytes: string,
  limit: string | null,
): MailAccount => ({
  id: MailAccountId.make(),
  instanceId: first.id,
  address,
  status: "active",
  storageQuota: { limitBytes: null, effectiveLimitBytes: limit, usageBytes },
});

export const list = (data: readonly unknown[], nextCursor: string | null = null) =>
  Response.json({ data, nextCursor });

/** Answers the list as the API does, from `mailAccounts` as they are when it is asked. */
export const pagesOf =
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
export const users = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    mailAccount(`user${String(index).padStart(3, "0")}@example.test`, "0", "10000000000"),
  );

/** Serves an Instance with one verified Domain and these Mail Accounts. */
export const serveMailAccounts = (
  mailAccounts: readonly MailAccount[],
  more: Record<string, Answer> = {},
) =>
  serve({
    [listDomains]: () => list([domain]),
    [listMailAccounts]: pagesOf(mailAccounts),
    ...more,
  });

// By their text, because looking for a role reads the whole page, which is slow with 50 rows.
export const startingWith = (address: string) => new RegExp(`^${address}\\S*$`);

/** Waits for the row of the address that starts like this. */
export async function findRow(address: string) {
  const row = (await screen.findByText(startingWith(address))).closest('[role="row"]');
  return row?.textContent ?? "";
}

export const queryRow = (address: string) => screen.queryByText(startingWith(address));

export const lost = () => Promise.reject(new TypeError("Failed to fetch"));
export const alex = mailAccount("alex@example.test", "0", "10000000000");
export const zoe = mailAccount("zoe@example.test", "0", "10000000000");
export const resetPassword = `POST /v1/mail-accounts/${alex.id}/password-reset`;
export const deleteAlex = `DELETE /v1/mail-accounts/${alex.id}`;
export const noContent = () => new Response(null, { status: 204 });

/** Opens the confirmation that an action of a row's menu leads to. */
export async function choose(address: string, action: "Reset password" | "Delete mail account") {
  fireEvent.click(await screen.findByRole("button", { name: `Actions: ${address}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
  const dialog = within(await screen.findByRole("alertdialog"));
  return { dialog, confirm: () => fireEvent.click(dialog.getByRole("button", { name: action })) };
}

/** The addresses in the table, from the top. */
export const addresses = () =>
  screen
    .queryAllByText(/^\S+@example\.test$/)
    // Not the signed-in User's own, in the sidebar.
    .filter((element) => element.closest('[role="row"]') !== null)
    .map(({ textContent }) => textContent);

/** Delays the list's answers to the requests that `isHeld` picks until the test lets them go. */
export function hold(isHeld: (searchParams: URLSearchParams) => boolean) {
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

/** Opens the form of an Instance without Mail Accounts, fills in the address and submits it. */
export async function submit(localPart: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Create mail account" }));
  const form = within(await screen.findByRole("dialog", { name: "Create mail account" }));
  const field = form.getByRole<HTMLInputElement>("textbox", { name: "Address" });
  fireEvent.change(field, { target: { value: localPart } });
  const send = () => fireEvent.click(form.getByRole("button", { name: "Create mail account" }));
  send();
  return { form, field, send };
}

/** Creates a Mail Account in the open console and closes its password. */
export async function createAndClose(localPart: string) {
  await submit(localPart);
  const dialog = within(await screen.findByRole("dialog", { name: "Mail account created" }));
  fireEvent.click(dialog.getByRole("button", { name: "Done" }));
}

export const press = (name: string) =>
  fireEvent.click(screen.queryByLabelText(name) ?? screen.getByText(name));
export const nextPage = "Go to next page";
export const previousPage = "Go to previous page";
export const search = (prefix: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Search by address" }), {
    target: { value: prefix },
  });

/** Records what a cache holds at each change it reports, as text. */
export const recordInto = (held: string[]) => (cache: QueryClient) => {
  cache.getQueryCache().subscribe(({ query }) => {
    held.push(JSON.stringify([query.queryKey, query.state]));
  });
  cache.getMutationCache().subscribe(({ mutation }) => {
    held.push(JSON.stringify(mutation?.state ?? null));
  });
};
