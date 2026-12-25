import { DomainId } from "@haku/id";
import type { Domain } from "@haku/sdk/management";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import {
  type Answer,
  answers,
  first,
  goOffline,
  goOnline,
  instance,
  open,
  organizationId,
  problem,
  serve,
} from "./signed-in";

const primary: Domain = {
  ...first.primaryDomain,
  instanceId: first.id,
  isPrimary: true,
  requiredRecords: [],
};
const linked: Domain = { ...primary, id: DomainId.make(), name: "linked.test", isPrimary: false };
const second = instance("second.test");

const list = (...data: readonly unknown[]) => Response.json({ data, nextCursor: null });
const gone = () => problem(404, "not-found");
const unreachable = () => {
  throw new TypeError("Failed to fetch");
};
const never = () => new Promise<Response>(() => {});
const done = () => new Response(null, { status: 204 });

const readInstances = `GET /v1/organizations/${organizationId}/instances`;
const readDomains = `GET /v1/instances/${first.id}/domains`;
const readLinked = `GET /v1/domains/${linked.id}`;
const deleteLinked = `DELETE /v1/domains/${linked.id}`;
const deletePrimary = `DELETE /v1/domains/${primary.id}`;
const deleteFirst = `DELETE /v1/instances/${first.id}`;

const domainsPath = `/${organizationId}/${first.id}/domains`;
const settingsPath = `/${organizationId}/${first.id}/settings`;

/** Both of the Instance's Domains, and what a test adds. */
const serveDomains = (more: Record<string, Answer>) =>
  serve({
    [readDomains]: () => list(primary, linked),
    ...Object.fromEntries(
      [primary, linked].flatMap((domain) => [
        [`GET /v1/domains/${domain.id}`, () => Response.json(domain)],
        [`POST /v1/domains/${domain.id}/record-checks`, () => Response.json(domain)],
      ]),
    ),
    ...more,
  });

/** What was on the page at any time during a test, however briefly. */
let shown = "";
beforeEach(() => {
  shown = "";
  const observer = new MutationObserver(() => {
    shown += document.body?.textContent ?? "";
  });
  observer.observe(document, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
});

const press = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole("button", { name }));

/** Opens a Domain's page and asks to delete it. */
async function askToDelete({ id }: Domain) {
  const router = open(`${domainsPath}/${id}`);
  fireEvent.click(await screen.findByRole("button", { name: "Delete domain" }));
  return { router, dialog: await screen.findByRole("alertdialog") };
}

/**
 * Opens Settings, asks to delete the Instance and types a name. Unless a test answers otherwise, the
 * Instance has one Domain.
 */
async function askToDeleteEverything(typed = "example.test") {
  serve({ [readDomains]: () => list(primary), ...answers });
  const router = open(settingsPath);
  fireEvent.click(await screen.findByRole("button", { name: "Delete everything" }));
  const dialog = await screen.findByRole("alertdialog");
  const field = within(dialog).getByRole<HTMLInputElement>("textbox");
  fireEvent.change(field, { target: { value: typed } });
  return { router, dialog, field };
}

/** Waits for the Domains that the dialog says it deletes. */
const domainsShown = (dialog: HTMLElement) =>
  within(dialog).findByRole("list", { name: "Domains to delete" });

const expectDomains = (router: ReturnType<typeof open>) =>
  vi.waitFor(() => expect(router.state.location.pathname).toBe(domainsPath));

test("a deleted Domain leads to the others, also when the connection drops", async () => {
  serveDomains({
    [deleteLinked]: () => {
      serve(Object.fromEntries(Object.keys(answers).map((request) => [request, unreachable])));
      goOffline();
      return done();
    },
  });
  const { router, dialog } = await askToDelete(linked);
  press(dialog, "Delete domain");
  await expectDomains(router);
  await screen.findByRole("link", { name: "example.test" });
  expect(screen.queryByRole("link", { name: "linked.test" })).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(shown).not.toContain("Page not found");
});

test("a Domain found gone before its deletion is answered is not an unknown address", async () => {
  const answer = Promise.withResolvers<Response>();
  serveDomains({ [deleteLinked]: () => answer.promise });
  const { router, dialog } = await askToDelete(linked);
  press(dialog, "Delete domain");
  await within(dialog).findByText("Deleting linked.test");
  serve({ ...answers, [readLinked]: gone, [readDomains]: () => list(primary) });
  fireEvent(window, new Event("visibilitychange"));
  await expectDomains(router);
  answer.resolve(done());
  await screen.findByRole("link", { name: "example.test" });
  expect(shown).not.toContain("Page not found");
});

test("a deletion whose answer was lost is unconfirmed, and can be repeated", async () => {
  serveDomains({ [deleteLinked]: unreachable });
  const { router, dialog } = await askToDelete(linked);
  press(dialog, "Delete domain");
  await within(dialog).findByText("Haku did not confirm that linked.test is deleted");

  // It had reached the API after all.
  serve({ ...answers, [deleteLinked]: gone });
  press(dialog, "Delete domain");
  await expectDomains(router);
  expect(shown).not.toContain("Page not found");
});

test("a lost answer is forgotten once the Domain is seen to be gone", async () => {
  serveDomains({
    [deleteLinked]: () => {
      serve({ ...answers, [readLinked]: gone, [readDomains]: () => list(primary) });
      return problem(503, "unavailable");
    },
  });
  const { router, dialog } = await askToDelete(linked);
  press(dialog, "Delete domain");
  await expectDomains(router);
  await screen.findByRole("link", { name: "example.test" });
  expect(shown).not.toContain("Page not found");
});

test("deleting a Domain twice at once sends one request", async () => {
  const remove = vi.fn(never);
  serveDomains({ [deleteLinked]: remove });
  const { dialog } = await askToDelete(linked);
  const button = within(dialog).getByRole("button", { name: "Delete domain" });
  button.click();
  button.click();
  await within(dialog).findByText("Deleting linked.test");
  expect(remove).toHaveBeenCalledOnce();
});

test("a Domain with Mail Accounts says to delete them first", async () => {
  serveDomains({ [deleteLinked]: () => problem(409, "domain-has-mail-accounts") });
  const { dialog } = await askToDelete(linked);
  press(dialog, "Delete domain");
  await screen.findByText("linked.test has mail accounts");
  press(screen.getByRole("alertdialog"), "Close");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test("a Domain that became primary elsewhere offers another one, also offline", async () => {
  const nowPrimary = { ...linked, isPrimary: true };
  serveDomains({
    [deleteLinked]: () => {
      serve({
        ...answers,
        [readDomains]: () => list({ ...primary, isPrimary: false }, nowPrimary),
        [readLinked]: () => Response.json(nowPrimary),
      });
      return problem(409, "domain-is-primary");
    },
  });
  const { dialog } = await askToDelete(linked);
  press(dialog, "Delete domain");
  await screen.findByText("linked.test is the primary domain");

  const update = `PATCH /v1/instances/${first.id}`;
  serve({ ...answers, [update]: unreachable });
  const offered = "Make primary: example.test";
  fireEvent.click(await screen.findByRole("button", { name: offered }));
  await screen.findByText(/Haku did not confirm that example\.test is primary/);
  serve({
    ...answers,
    [readDomains]: () => list(primary, linked),
    [readLinked]: () => Response.json(linked),
    [update]: () => Response.json(first),
  });
  fireEvent.click(screen.getByRole("button", { name: offered }));
  await screen.findByText("Delete linked.test?");
});

test("the last Domain asks to delete everything, also when others were just deleted", async () => {
  serveDomains({
    [deletePrimary]: () => problem(409, "domain-is-last"),
    // As it was before another tab deleted the linked one, so the refusal is what tells.
    [readDomains]: vi
      .fn<Answer>(never)
      .mockImplementationOnce(() => list({ ...primary, isPrimary: false }, linked)),
  });
  const { dialog } = await askToDelete(primary);
  press(dialog, "Delete domain");
  await screen.findByText("Delete example.test and everything in it?");
});

test("an Instance is deleted only once its Primary Domain is typed", async () => {
  const remove = vi.fn<Answer>(() => {
    serve({ ...answers, [readInstances]: () => list(second) });
    return done();
  });
  serve({
    [readInstances]: () => list(first, second),
    [`GET /v1/instances/${second.id}/domains`]: () => list(),
    [`GET /v1/instances/${second.id}/mail-accounts`]: () => list(),
    [deleteFirst]: remove,
  });
  const { router, dialog, field } = await askToDeleteEverything("example.tes");
  await domainsShown(dialog);
  expect(within(dialog).getByRole("button", { name: "Delete everything" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.keyDown(field, { key: "Enter" });
  expect(remove).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "example.test" } });
  press(dialog, "Delete everything");
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${organizationId}/${second.id}/mail-accounts`),
  );
  expect(remove.mock.calls[0]?.[0].searchParams.get("confirm")).toBe("example.test");
  expect(shown).not.toContain("Page not found");
});

test("a deletion that failed halfway keeps the domain listed, and is repeated", async () => {
  serve({ [deleteFirst]: () => problem(503, "unavailable") });
  const { router, dialog, field } = await askToDeleteEverything();
  await domainsShown(dialog);
  press(dialog, "Delete everything");
  await within(dialog).findByText("Haku did not confirm that example.test is deleted");
  expect(screen.getAllByRole("combobox", { hidden: true, name: /example\.test/ })).not.toEqual([]);
  expect(field.value).toBe("example.test");

  serve({
    ...answers,
    [deleteFirst]: () => {
      serve(Object.fromEntries(Object.keys(answers).map((request) => [request, unreachable])));
      goOffline();
      return done();
    },
  });
  press(dialog, "Delete everything");
  await screen.findByRole("heading", { name: "Add your first domain" });
  expect(router.state.location.pathname).toBe(`/${organizationId}`);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(shown).not.toContain("Page not found");
});

test("deleting the last Domain with everything does not flash an unknown address", async () => {
  serveDomains({
    [readDomains]: () => list(primary),
    [deleteFirst]: () => {
      serveDomains({
        [readInstances]: () => list(),
        [readDomains]: gone,
        [`GET /v1/domains/${primary.id}`]: gone,
      });
      return done();
    },
  });
  const { dialog } = await askToDelete(primary);
  await within(dialog).findByText(/no other domain beside it/);
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "example.test" } });
  press(dialog, "Delete everything");
  await screen.findByRole("heading", { name: "Add your first domain" });
  expect(shown).not.toContain("Page not found");
});

/** The refusal of a name that is not the Primary Domain's. */
const badRequest = () =>
  Response.json(
    { type: "about:blank", status: 400, title: "Bad Request" },
    { status: 400, headers: { "content-type": "application/problem+json" } },
  );

const noLongerPrimary: Domain = { ...primary, isPrimary: false };
const nowPrimary: Domain = { ...linked, isPrimary: true };
const renamed = { ...first, primaryDomain: { ...first.primaryDomain, name: "newer.test" } };

/** Asks to delete the only Domain with everything, and types its name. */
async function askToDeleteLast(more: Record<string, Answer>) {
  serveDomains({ [readDomains]: () => list(primary), ...more });
  const { router, dialog } = await askToDelete(primary);
  await within(dialog).findByText("Delete example.test and everything in it?");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "example.test" } });
  return { router, dialog };
}

/** The refusal of a deletion whose Domains are not the Instance's any more. */
const domainsChanged = () => problem(409, "instance-domains-changed");
const expectedDomains = (url: URL | undefined) => url?.searchParams.getAll("expectedDomainIds");

test.each([
  ["is still primary", [primary, linked], "example.test is the primary domain"],
  ["is no longer primary", [noLongerPrimary, nowPrimary], "Delete example.test?"],
])("a Domain linked elsewhere is not deleted with one that %s", async (_, domains, applies) => {
  const remove = vi.fn<Answer>(() => {
    serveDomains({ [readDomains]: () => list(...domains) });
    return domainsChanged();
  });
  const { dialog } = await askToDeleteLast({ [deleteFirst]: remove });
  press(dialog, "Delete everything");
  await screen.findByText(applies);
  expect(screen.queryByText("The domains have changed")).not.toBeNull();
  // The API was told of the one Domain that the User was shown, so it could refuse.
  expect(expectedDomains(remove.mock.calls[0]?.[0])).toEqual([primary.id]);
  expect(remove).toHaveBeenCalledOnce();
});

test("a Domain linked before an Instance is deleted is shown, to confirm again", async () => {
  const reread = Promise.withResolvers<Response>();
  const refuse = vi.fn<Answer>(() => {
    serve({ ...answers, [readDomains]: () => reread.promise });
    return domainsChanged();
  });
  serveDomains({ [readDomains]: () => list(primary), [deleteFirst]: refuse });
  const { dialog } = await askToDeleteEverything();
  await domainsShown(dialog);
  expect(
    within(dialog)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["example.test"]);
  press(dialog, "Delete everything");
  await screen.findByText("The domains have changed");
  expect(expectedDomains(refuse.mock.calls[0]?.[0])).toEqual([primary.id]);
  // Until they are read again, there is nothing to confirm.
  const asked = screen.getByRole("alertdialog");
  expect(within(asked).queryByRole("list")).toBeNull();
  const button = within(asked).getByRole("button", { name: "Delete everything" });
  expect(button).toHaveProperty("disabled", true);

  const remove = vi.fn<Answer>(() => {
    serve({ ...answers, [readInstances]: () => list() });
    return done();
  });
  serve({ ...answers, [deleteFirst]: remove, [readDomains]: () => list(primary, linked) });
  reread.resolve(list(primary, linked));
  await within(asked).findByText("linked.test");
  // The name was typed for the Domains shown before, so it does not confirm these.
  const field = within(asked).getByRole("textbox");
  expect(field).toHaveProperty("value", "");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(button).toHaveProperty("disabled", true);
  expect(remove).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "example.test" } });
  press(asked, "Delete everything");
  await screen.findByRole("heading", { name: "Add your first domain" });
  expect(expectedDomains(remove.mock.calls[0]?.[0])).toEqual([primary.id, linked.id]);
});

test("an Instance is not deleted before its Domains are shown", async () => {
  const remove = vi.fn<Answer>(() => {
    serve({ ...answers, [readInstances]: () => list() });
    return done();
  });
  serve({ [readDomains]: unreachable, [deleteFirst]: remove });
  const { dialog, field } = await askToDeleteEverything();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(within(dialog).getByRole("button", { name: "Delete everything" })).toHaveProperty(
    "disabled",
    true,
  );
  const again = await within(dialog).findByRole(
    "button",
    { name: "Try again" },
    // The console reads twice more by itself first.
    { timeout: 8000 },
  );
  serve({ ...answers, [readDomains]: () => list(primary) });
  fireEvent.click(again);
  await domainsShown(dialog);
  expect(remove).not.toHaveBeenCalled();
  press(dialog, "Delete everything");
  await screen.findByRole("heading", { name: "Add your first domain" });
  expect(remove).toHaveBeenCalledOnce();
}, 15_000);

test("the last Domain asks for its own name, whichever the Instance is listed under", async () => {
  await askToDeleteLast({
    [readInstances]: () => list({ ...first, primaryDomain: { ...linked } }),
  });
  expect(shown).not.toContain("Delete linked.test");
});

test("a Primary Domain that changed after a failed deletion asks for its new name", async () => {
  serve({ [deleteFirst]: () => problem(503, "unavailable") });
  const { dialog } = await askToDeleteEverything();
  await domainsShown(dialog);
  press(dialog, "Delete everything");
  await within(dialog).findByText("Haku did not confirm that example.test is deleted");
  serve({
    ...answers,
    [deleteFirst]: () => {
      serve({ ...answers, [readInstances]: () => list(renamed) });
      return badRequest();
    },
  });
  press(dialog, "Delete everything");
  await within(dialog).findByText("Delete newer.test and everything in it?");
  await within(dialog).findByText("Haku refused this attempt");
  // The attempt before it can have deleted a part.
  expect(shown).not.toContain("Nothing was deleted");
  expect(within(dialog).getByRole("button", { name: "Delete everything" })).toHaveProperty(
    "disabled",
    true,
  );
});

test.each(["is refused", "waits for a connection"])(
  "a refused name is not asked for again while reading the new one %s",
  async (reading) => {
    serve({
      [deleteFirst]: () => {
        serve({ ...answers, [readInstances]: () => problem(403, "forbidden") });
        if (reading === "waits for a connection") {
          goOffline();
        }
        return badRequest();
      },
    });
    const { dialog } = await askToDeleteEverything();
    await domainsShown(dialog);
    press(dialog, "Delete everything");
    await within(dialog).findByText("Haku refused this attempt");
    await within(dialog).findByText("Haku did not answer");
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Delete everything" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveProperty(
      "disabled",
      false,
    );

    serve({ ...answers, [readInstances]: () => list(renamed) });
    goOnline();
    press(dialog, "Try again");
    await within(dialog).findByText("Delete newer.test and everything in it?");
    expect(within(dialog).queryByRole("textbox")).not.toBeNull();
  },
);

test("a Domain deleted elsewhere after a failed deletion is an unknown address", async () => {
  const { dialog } = await askToDeleteLast({ [deleteFirst]: () => problem(503, "unavailable") });
  press(dialog, "Delete everything");
  await within(dialog).findByText("Haku did not confirm that example.test is deleted");
  serve({ ...answers, [`GET /v1/domains/${primary.id}`]: gone });
  fireEvent(window, new Event("visibilitychange"));
  await screen.findByRole("heading", { name: "Page not found" });
});

test("an Instance whose deletion was not confirmed does not flash an unknown address", async () => {
  const instances = Promise.withResolvers<Response>();
  const readPrimary = vi.fn(gone);
  const { dialog } = await askToDeleteLast({
    [deleteFirst]: () => {
      serve({
        ...answers,
        [readInstances]: () => instances.promise,
        [readDomains]: gone,
        [`GET /v1/domains/${primary.id}`]: readPrimary,
      });
      return problem(503, "unavailable");
    },
  });
  press(dialog, "Delete everything");
  await within(dialog).findByText("Haku did not confirm that example.test is deleted");
  await vi.waitFor(() => expect(readPrimary).toHaveBeenCalled());
  serve({ ...answers, [readInstances]: () => list() });
  instances.resolve(list());
  await screen.findByRole("heading", { name: "Add your first domain" });
  expect(shown).not.toContain("Page not found");
});
