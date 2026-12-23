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

afterEach(cleanup);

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
