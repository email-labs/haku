import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import type { Domain, Instance } from "@haku/sdk/management";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const organizationId = OrganizationId.make();

const instance = (name: string): Instance => ({
  id: InstanceId.make(),
  organizationId,
  primaryDomain: { id: DomainId.make(), name, status: "pending" },
});
const first = instance("example.test");

const domain: Domain = {
  ...first.primaryDomain,
  instanceId: first.id,
  isPrimary: true,
  requiredRecords: [
    {
      purpose: "ownership",
      type: "TXT",
      name: "_haku.example.test",
      expectedValue: "haku-verification=token",
      check: {
        result: "mismatched",
        foundValue: "haku-verification=mistyped",
        checkedAt: "2026-12-20T10:00:00.000Z",
      },
    },
  ],
};

const readSession = "GET /api/auth/get-session";
const ada = {
  session: { id: "session", activeOrganizationId: organizationId },
  user: { id: "user", name: "Ada", email: "ada@example.test" },
};

type Answer = (url: URL) => Response | Promise<Response>;

/** What the API answers a signed-in User with one Organization. Each test adds its own. */
let answers: Record<string, Answer> = {};
function serve(more: Record<string, Answer>) {
  answers = {
    [readSession]: () => Response.json(ada),
    [`GET /v1/organizations/${organizationId}`]: () =>
      Response.json({ id: organizationId, name: "Analytical Engines" }),
    [`GET /v1/organizations/${organizationId}/instances`]: () =>
      Response.json({ data: [first], nextCursor: null }),
    ...more,
  };
}

// Better Auth's client keeps the `fetch` it finds when it is loaded.
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const answer = answers[`${request.method} ${url.pathname}`];
  return answer?.(url) ?? new Response(null, { status: 404 });
});
const { getRouter } = await import("../src/router");

function open(path: string) {
  const router = getRouter();
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  // As in the browser: the console renders the whole document, and React never finishes handling
  // an event when that document is inside one of its own elements.
  render(<RouterProvider router={router} />, { container: document });
  return router;
}

// jsdom has none of these, nor a canvas, which the page's icon does without.
vi.stubGlobal("matchMedia", () => ({
  matches: true,
  addEventListener() {},
  removeEventListener() {},
}));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
vi.stubGlobal("scrollTo", () => {});
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

afterEach(() => {
  // While a page still listens: TanStack Query keeps what it last heard for the next test.
  window.dispatchEvent(new Event("online"));
  cleanup();
});

test("earlier results stay visible while the checks run and after they could not", async () => {
  const unavailable = Promise.withResolvers<Response>();
  serve({
    [`GET /v1/domains/${domain.id}`]: () => Response.json(domain),
    [`POST /v1/domains/${domain.id}/record-checks`]: () => unavailable.promise,
  });
  open(`/${organizationId}/${first.id}/domains/${domain.id}`);

  const record = await screen.findByRole("listitem", { name: "TXT record" });
  await screen.findByText("Checking the records of example.test");
  within(record).getByText("Does not match");

  unavailable.resolve(
    Response.json(
      { type: "https://haku.example/problems/unavailable", status: 503, title: "Unavailable" },
      { status: 503, headers: { "content-type": "application/problem+json" } },
    ),
  );
  await screen.findByText("The records could not be checked");
  within(record).getByText("Does not match");
  within(record).getByText("haku-verification=mistyped");
});

test("the domain selector finds a domain that is not on the first page of the list", async () => {
  serve({
    [`GET /v1/organizations/${organizationId}/instances`]: ({ searchParams }) =>
      searchParams.get("cursor") === "second"
        ? Response.json({ data: [instance("later.test")], nextCursor: null })
        : Response.json({ data: [first], nextCursor: "second" }),
    [`GET /v1/instances/${first.id}/domains`]: () =>
      Response.json({ data: [domain], nextCursor: null }),
  });
  open(`/${organizationId}/${first.id}/domains`);

  const [selector] = await screen.findAllByRole("combobox", { name: /^Domain: example\.test/ });
  if (selector === undefined) {
    throw new Error("The page has no domain selector");
  }
  fireEvent.click(selector);
  fireEvent.change(await screen.findByRole("combobox", { name: "Find a domain" }), {
    target: { value: "later" },
  });
  await screen.findByRole("option", { name: /later\.test/ });
  expect(screen.queryByRole("option", { name: /example\.test/ })).toBeNull();
});

/** What the browser reports when the User comes back to this tab. */
const lookAtTab = () => fireEvent(window, new Event("visibilitychange"));

/** Follows a Domain's page back to the list. */
function openDomains() {
  const [link] = screen.getAllByRole("link", { name: "Domains" });
  if (link === undefined) {
    throw new Error("The page has no link to the Domains");
  }
  fireEvent.click(link);
}

const domainPath = `/${organizationId}/${first.id}/domains/${domain.id}`;
const readDomain = `GET /v1/domains/${domain.id}`;
const checkRecords = `POST /v1/domains/${domain.id}/record-checks`;
const passing: Domain = {
  ...domain,
  requiredRecords: domain.requiredRecords.map((record) => ({
    ...record,
    check: { result: "passes", foundValue: null, checkedAt: "2026-12-21T10:00:00.000Z" },
  })),
};
const problem = (status: number, type: string) =>
  Response.json(
    { type: `https://haku.example/problems/${type}`, status, title: type },
    { status, headers: { "content-type": "application/problem+json" } },
  );
const notFound = () => problem(404, "not-found");

const never = () => new Promise<Response>(() => {});
const bob = () =>
  Response.json({
    session: { id: "other", activeOrganizationId: organizationId },
    user: { id: "bob", name: "Bob", email: "bob@example.test" },
  });

/** An answer that waits, and that returns once the console has read it. */
function later() {
  const body = Promise.withResolvers<unknown>();
  const given: Response[] = [];
  const asked = vi.fn(async () => {
    const response = Response.json(await body.promise);
    given.push(response);
    return response;
  });
  const answer = async (value: unknown) => {
    body.resolve(value);
    await vi.waitFor(() => {
      expect(given).toHaveLength(asked.mock.calls.length);
      expect(given.every(({ bodyUsed }) => bodyUsed)).toBe(true);
    });
  };
  return { asked, answer };
}

/** Opens the Domain as Ada, whose checks still run when Bob replaces the session in another tab. */
async function replaceSessionDuringChecks() {
  const adasChecks = later();
  const bobsRead = later();
  serve({ [readDomain]: () => Response.json(domain), [checkRecords]: adasChecks.asked });
  open(domainPath);
  await screen.findByText("Checking the records of example.test");
  within(screen.getByRole("listitem", { name: "TXT record" })).getByText("Does not match");

  serve({ [readSession]: bob, [readDomain]: bobsRead.asked, [checkRecords]: never });
  lookAtTab();
  await screen.findByText(/bob@example\.test/);
  await vi.waitFor(() => expect(bobsRead.asked).toHaveBeenCalled());
  expect(screen.queryByText("Does not match")).toBeNull();
  return { adasChecks, bobsRead };
}

test("checks that end after another User signed in do not stop that User's read", async () => {
  const { adasChecks, bobsRead } = await replaceSessionDuringChecks();
  await adasChecks.answer(domain);
  expect(screen.queryByText("Does not match")).toBeNull();
  await bobsRead.answer(passing);
  await screen.findByText("Passes");
});

test("checks that end after another User signed in do not replace what that User read", async () => {
  const { adasChecks, bobsRead } = await replaceSessionDuringChecks();
  await bobsRead.answer(passing);
  await screen.findByText("Passes");
  await adasChecks.answer(domain);
  screen.getByText("Passes");
});

test("a session read that a newer one replaced takes nothing from the current User", async () => {
  serve({
    [`GET /v1/instances/${first.id}/domains`]: () =>
      Response.json({ data: [domain], nextCursor: null }),
    [readDomain]: () => Response.json(domain),
    [checkRecords]: () => Response.json(domain),
  });
  open(domainPath);
  await screen.findByText(/example\.test is not verified yet/);

  const earlier = later();
  serve({ ...answers, [readSession]: earlier.asked });
  lookAtTab();
  await vi.waitFor(() => expect(earlier.asked).toHaveBeenCalled());
  // The refused checks make the console read the session again, before the earlier answer.
  serve({
    ...answers,
    [readSession]: bob,
    [checkRecords]: vi
      .fn(() => Response.json(domain))
      .mockImplementationOnce(() => problem(401, "unauthorized")),
  });
  fireEvent.click(screen.getByRole("button", { name: "Check now" }));
  await screen.findByText(/bob@example\.test/);
  await screen.findByText(/example\.test is not verified yet/);

  await earlier.answer(ada);
  // Nothing answers now, so the next page has its surroundings only if they are still known.
  serve({
    ...answers,
    [`GET /v1/organizations/${organizationId}`]: never,
    [`GET /v1/organizations/${organizationId}/instances`]: never,
  });
  openDomains();
  await screen.findByRole("link", { name: "example.test" });
  screen.getByText(/bob@example\.test/);
});

test("a Domain deleted elsewhere is not found when it is opened again", async () => {
  serve({
    [`GET /v1/instances/${first.id}/domains`]: () =>
      Response.json({ data: [domain], nextCursor: null }),
    [readDomain]: () => Response.json(domain),
    [checkRecords]: () => Response.json(domain),
  });
  open(domainPath);
  await screen.findByRole("listitem", { name: "TXT record" });
  await screen.findByText(/example\.test is not verified yet/);
  openDomains();
  const again = await screen.findByRole("link", { name: "example.test" });

  serve({
    ...answers,
    // Slower than the checks, which cancel it.
    [readDomain]: () => new Promise((resolve) => setTimeout(() => resolve(notFound()), 20)),
    [checkRecords]: notFound,
  });
  fireEvent.click(again);
  await screen.findByRole("heading", { name: "Page not found" });
});

test("a read that began while the checks ran does not hide their results", async () => {
  const checks = Promise.withResolvers<Response>();
  const stale = later();
  serve({ [readDomain]: () => Response.json(domain), [checkRecords]: () => checks.promise });
  open(domainPath);
  const record = await screen.findByRole("listitem", { name: "TXT record" });
  await screen.findByText("Checking the records of example.test");

  serve({ ...answers, [readDomain]: stale.asked });
  lookAtTab();
  await vi.waitFor(() => expect(stale.asked).toHaveBeenCalled());
  checks.resolve(Response.json(passing));
  await within(record).findByText("Passes");
  await stale.answer(domain);
  within(record).getByText("Passes");
});

const instancesPath = `/v1/organizations/${organizationId}/instances`;
const domainsPath = `/v1/instances/${first.id}/domains`;
const list = (...data: readonly unknown[]) => Response.json({ data, nextCursor: null });

/** Another domain of the Organization, and what the API answers about its one Domain. */
const second = instance("second.test");
const secondDomain: Domain = {
  ...second.primaryDomain,
  instanceId: second.id,
  isPrimary: true,
  requiredRecords: [],
};
const secondAdded: Record<string, Answer> = {
  [`GET ${instancesPath}`]: () => list(first, second),
  [`GET /v1/instances/${second.id}/domains`]: () => list(secondDomain),
  [`GET /v1/domains/${secondDomain.id}`]: () => Response.json(secondDomain),
  [`POST /v1/domains/${secondDomain.id}/record-checks`]: () => Response.json(secondDomain),
};

/** Types second.test in the dialog that `action` opens on the Domains page, and submits it. */
async function submitSecond(action: "Add a domain" | "Link domain") {
  fireEvent.click(await screen.findByRole("button", { name: action }));
  const dialog = await screen.findByRole("dialog");
  const field = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Domain" });
  fireEvent.change(field, { target: { value: "second.test" } });
  fireEvent.submit(field);
  return { dialog, field };
}

test("a domain that could not be added stays typed, to try again", async () => {
  serve({
    [`GET ${domainsPath}`]: () => list(domain),
    [`POST ${instancesPath}`]: () => problem(503, "unavailable"),
  });
  open(`/${organizationId}/${first.id}/domains`);
  const { dialog, field } = await submitSecond("Add a domain");
  await within(dialog).findByText("Haku did not answer");
  expect(field.value).toBe("second.test");

  serve({
    ...answers,
    ...secondAdded,
    [`POST ${instancesPath}`]: () => Response.json(second, { status: 201 }),
  });
  fireEvent.submit(field);
  await screen.findByRole("heading", { name: "second.test", level: 1 });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a domain whose page does not open is not added again", async () => {
  const add = vi.fn(() => {
    serve({ ...answers, ...secondAdded });
    return Response.json(second, { status: 201 });
  });
  serve({ [`GET ${domainsPath}`]: () => list(domain), [`POST ${instancesPath}`]: add });
  const router = open(`/${organizationId}/${first.id}/domains`);
  await screen.findByRole("button", { name: "Add a domain" });
  vi.spyOn(router, "navigate").mockRejectedValueOnce(new Error("no page"));
  const { dialog } = await submitSecond("Add a domain");
  await within(dialog).findByText("second.test was added");
  expect(within(dialog).getByRole("button", { name: "Close" })).toHaveProperty("disabled", false);

  fireEvent.click(within(dialog).getByRole("button", { name: "Open its page" }));
  await screen.findByRole("heading", { name: "second.test", level: 1 });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(add).toHaveBeenCalledOnce();
});

test("a domain submitted offline is not added later by itself", async () => {
  const link = vi.fn(() => {
    throw new TypeError("Failed to fetch");
  });
  serve({ [`GET ${domainsPath}`]: () => list(domain), [`POST ${domainsPath}`]: link });
  open(`/${organizationId}/${first.id}/domains`);
  await screen.findByRole("button", { name: "Link domain" });
  fireEvent(window, new Event("offline"));
  try {
    const { dialog } = await submitSecond("Link domain");
    await within(dialog).findByText("Haku did not answer");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  } finally {
    fireEvent(window, new Event("online"));
  }
  await screen.findByRole("link", { name: "example.test" });
  expect(link).toHaveBeenCalledOnce();
});

const linked: Domain = {
  ...domain,
  id: DomainId.make(),
  name: "linked.test",
  isPrimary: false,
};
const update = `PATCH /v1/instances/${first.id}`;

test("a Domain made primary by an answer that was lost is not said to have failed", async () => {
  serve({
    [`GET ${domainsPath}`]: () => list(domain, linked),
    [update]: () => {
      serve({
        ...answers,
        [`GET ${domainsPath}`]: () =>
          list({ ...domain, isPrimary: false }, { ...linked, isPrimary: true }),
      });
      return problem(503, "unavailable");
    },
  });
  open(`/${organizationId}/${first.id}/domains`);
  fireEvent.click(await screen.findByRole("button", { name: "Make primary: linked.test" }));
  await screen.findByRole("button", { name: "Make primary: example.test" });
  expect(screen.queryByRole("alert")).toBeNull();

  // Nor later, once another Domain is primary again.
  serve({
    ...answers,
    [`GET ${domainsPath}`]: () => list(domain, linked),
    [update]: () => Response.json(first),
  });
  fireEvent.click(screen.getByRole("button", { name: "Make primary: example.test" }));
  await screen.findByRole("button", { name: "Make primary: linked.test" });
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a Domain that may not have been made primary says that Haku did not confirm it", async () => {
  serve({
    [`GET ${domainsPath}`]: () => list(domain, linked),
    [update]: () => problem(503, "unavailable"),
  });
  open(`/${organizationId}/${first.id}/domains`);
  fireEvent.click(await screen.findByRole("button", { name: "Make primary: linked.test" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Haku did not confirm that linked.test is primary");
});

const goOffline = () => window.dispatchEvent(new Event("offline"));
const goOnline = () => window.dispatchEvent(new Event("online"));

/** When the connection drops after the API has made a change. */
const drops = ["before the lists are read again", "while the lists are read again"] as const;

/**
 * Has the API answer `change` with `answer`, after which `later` is what it answers. The
 * connection drops at the given time, and until it returns nothing else is answered.
 */
function serveUntilDropped(
  drop: (typeof drops)[number],
  change: string,
  answer: unknown,
  later: Record<string, Answer>,
) {
  let offline = false;
  serve({
    ...answers,
    [change]: () => {
      const unreachable = Object.keys(later).map((request) => [
        request,
        () => {
          offline = true;
          goOffline();
          throw new TypeError("Failed to fetch");
        },
      ]);
      serve({ ...answers, ...Object.fromEntries(unreachable) });
      if (drop === "before the lists are read again") {
        offline = true;
        goOffline();
      }
      return Response.json(answer, { status: change.startsWith("POST") ? 201 : 200 });
    },
  });
  return async () => {
    await vi.waitFor(() => expect(offline).toBe(true));
    serve({ ...answers, ...later });
    goOnline();
  };
}

test.each(drops)("an added domain opens when the connection drops %s", async (drop) => {
  serve({ [`GET ${domainsPath}`]: () => list(domain) });
  const reconnect = serveUntilDropped(drop, `POST ${instancesPath}`, second, secondAdded);
  const router = open(`/${organizationId}/${first.id}/domains`);
  await submitSecond("Add a domain");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(router.state.location.pathname).toBe(
    `/${organizationId}/${second.id}/domains/${secondDomain.id}`,
  );
  await screen.findAllByRole("combobox", { name: /^Domain: second\.test/ });
  expect(screen.queryByText("Page not found")).toBeNull();
  await reconnect();
  await screen.findByRole("heading", { name: "second.test", level: 1 });
});

test.each(drops)("a linked Domain opens when the connection drops %s", async (drop) => {
  const added = { ...linked, name: "second.test" };
  serve({ [`GET ${domainsPath}`]: () => list(domain) });
  const reconnect = serveUntilDropped(drop, `POST ${domainsPath}`, added, {
    [`GET ${domainsPath}`]: () => list(domain, added),
    [`GET /v1/domains/${added.id}`]: () => Response.json(added),
    [`POST /v1/domains/${added.id}/record-checks`]: () => Response.json(added),
  });
  open(`/${organizationId}/${first.id}/domains`);
  await submitSecond("Link domain");
  await screen.findByRole("heading", { name: "second.test", level: 1 });
  expect(screen.queryByRole("dialog")).toBeNull();
  openDomains();
  await screen.findByRole("link", { name: "second.test" });
  await reconnect();
  await screen.findByRole("link", { name: "second.test" });
});

test.each(drops)("a Domain made primary shows when the connection drops %s", async (drop) => {
  const renamed = {
    ...first,
    primaryDomain: { id: linked.id, name: linked.name, status: linked.status },
  };
  serve({ [`GET ${domainsPath}`]: () => list(domain, linked) });
  const reconnect = serveUntilDropped(drop, update, renamed, {
    [`GET ${instancesPath}`]: () => list(renamed),
    [`GET ${domainsPath}`]: () =>
      list({ ...domain, isPrimary: false }, { ...linked, isPrimary: true }),
  });
  open(`/${organizationId}/${first.id}/domains`);
  fireEvent.click(await screen.findByRole("button", { name: "Make primary: linked.test" }));
  await screen.findByRole("button", { name: "Make primary: example.test" });
  await screen.findAllByRole("combobox", { name: /^Domain: linked\.test/ });
  await reconnect();
  await screen.findByRole("button", { name: "Make primary: example.test" });
});

test("a domain missing from a list that waits to be read again is not said to be gone", async () => {
  serve({ [`GET ${domainsPath}`]: () => list(domain) });
  const router = open(`/${organizationId}/${first.id}/domains`);
  await screen.findByRole("link", { name: "example.test" });
  // Added elsewhere, such as in another tab.
  serve({ ...answers, ...secondAdded });
  goOffline();
  lookAtTab();
  await router.navigate({
    to: "/$organizationId/$instanceId/domains",
    params: { organizationId, instanceId: second.id },
  });
  await screen.findByText("Loading");
  expect(screen.queryByText("Page not found")).toBeNull();
  goOnline();
  await screen.findByRole("link", { name: "second.test" });
});

test("while a Domain is being made primary, no other can be", async () => {
  const third: Domain = { ...linked, id: DomainId.make(), name: "third.test" };
  const answer = Promise.withResolvers<Response>();
  const change = vi.fn(() => answer.promise);
  serve({
    [`GET ${domainsPath}`]: () => list(domain, linked, third),
    [readDomain]: () => Response.json(domain),
    [checkRecords]: () => Response.json(domain),
    [update]: change,
  });
  open(`/${organizationId}/${first.id}/domains`);
  const button = await screen.findByRole("button", { name: "Make primary: linked.test" });
  button.focus();
  fireEvent.click(button);
  const expectOtherRefused = async () => {
    const other = await screen.findByRole("button", { name: "Make primary: third.test" });
    await vi.waitFor(() => expect(other.getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(other);
  };
  await expectOtherRefused();
  await screen.findByRole("button", { name: "Making primary: linked.test" });
  expect(document.activeElement).toBe(button);

  // Nor after leaving the page and coming back.
  fireEvent.click(screen.getByRole("link", { name: "example.test" }));
  await screen.findByRole("heading", { name: "example.test", level: 1 });
  openDomains();
  await expectOtherRefused();

  serve({
    ...answers,
    [`GET ${domainsPath}`]: () =>
      list({ ...domain, isPrimary: false }, { ...linked, isPrimary: true }, third),
  });
  answer.resolve(Response.json({ ...first, primaryDomain: linked }));
  await screen.findByRole("button", { name: "Make primary: example.test" });
  await vi.waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Make primary: third.test" })
        .getAttribute("aria-disabled"),
    ).not.toBe("true"),
  );
  expect(change).toHaveBeenCalledOnce();
});

test("two Domains made primary at once send one request", async () => {
  const third: Domain = { ...linked, id: DomainId.make(), name: "third.test" };
  const change = vi.fn(never);
  serve({ [`GET ${domainsPath}`]: () => list(domain, linked, third), [update]: change });
  open(`/${organizationId}/${first.id}/domains`);
  const one = await screen.findByRole("button", { name: "Make primary: linked.test" });
  const other = screen.getByRole("button", { name: "Make primary: third.test" });
  one.click();
  other.click();
  await screen.findByRole("button", { name: "Making primary: linked.test" });
  await vi.waitFor(() => expect(change).toHaveBeenCalled());
  expect(change).toHaveBeenCalledOnce();
});

test("focus follows a Domain made primary, unless the User moved it", async () => {
  for (const moved of [false, true]) {
    const answer = Promise.withResolvers<Response>();
    serve({
      [`GET ${domainsPath}`]: () => list(domain, linked),
      [update]: () => answer.promise,
    });
    open(`/${organizationId}/${first.id}/domains`);
    const button = await screen.findByRole("button", { name: "Make primary: linked.test" });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole("button", { name: "Making primary: linked.test" });
    if (moved) {
      button.blur();
    }
    serve({
      ...answers,
      [`GET ${domainsPath}`]: () =>
        list({ ...domain, isPrimary: false }, { ...linked, isPrimary: true }),
    });
    answer.resolve(Response.json({ ...first, primaryDomain: linked }));
    const next = await screen.findByRole("button", { name: "Make primary: example.test" });
    await vi.waitFor(() => expect(next.getAttribute("aria-disabled")).not.toBe("true"));
    expect(document.activeElement).toBe(
      moved ? document.body : screen.getByRole("link", { name: "linked.test" }),
    );
    cleanup();
  }
});
