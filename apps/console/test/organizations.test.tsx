import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import type { Instance, Organization } from "@haku/sdk/management";
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  type Answer,
  ada,
  answers,
  first,
  goOffline,
  goOnline,
  open,
  organizationId,
  problem,
  readSession,
  serve as serveOne,
} from "./signed-in";

const analytical: Organization = { id: organizationId, name: "Analytical Engines" };
const difference: Organization = { id: OrganizationId.make(), name: "Difference Engines" };
const hopping: Organization = { id: OrganizationId.make(), name: "Frequency Hopping" };

const instanceOf = (owner: Organization, name: string): Instance => ({
  id: InstanceId.make(),
  organizationId: owner.id,
  primaryDomain: { id: DomainId.make(), name, status: "pending" },
});
const differenceInstance = instanceOf(difference, "difference.test");

const setActive = "POST /api/auth/organization/set-active";
const listOrganizations = "GET /v1/organizations";
const create = "POST /v1/organizations";
const instancesOf = ({ id }: Organization) => `/v1/organizations/${id}/instances`;

const list = (...data: readonly unknown[]) => Response.json({ data, nextCursor: null });
const never = () => new Promise<Response>(() => {});
const unreachable = () => {
  throw new TypeError("Failed to fetch");
};

/** What the API answers about an Organization and the Instances it has. */
const about = (shown: Organization, ...instances: readonly Instance[]): Record<string, Answer> => ({
  [`GET /v1/organizations/${shown.id}`]: () => Response.json(shown),
  [`GET ${instancesOf(shown)}`]: () => list(...instances),
  ...Object.fromEntries(
    instances.flatMap(({ id }): [string, Answer][] => [
      [`GET /v1/instances/${id}/domains`, () => list()],
      [`GET /v1/instances/${id}/mail-accounts`, () => list()],
    ]),
  ),
});

/** Answers a signed-in User with two Organizations, and what a test adds. */
function serve(more: Record<string, Answer>) {
  let active: string = analytical.id;
  serveOne({
    [readSession]: () =>
      Response.json({ ...ada, session: { ...ada.session, activeOrganizationId: active } }),
    [setActive]: async (_url, request) => {
      active = await opened(request);
      return Response.json({ id: active });
    },
    [listOrganizations]: () => list(analytical, difference),
    ...about(analytical, first),
    ...about(difference, differenceInstance),
    ...more,
  });
}

/** The Organization that a request makes the active one. */
async function opened(request: Request) {
  const body: unknown = await request.json();
  if (typeof body !== "object" || body === null || !("organizationId" in body)) {
    throw new Error("The request names no Organization");
  }
  return String(body.organizationId);
}

const analyticalPath = `/${analytical.id}/${first.id}/domains`;

/** Waits until the pages show an Organization, and returns its menu. */
const menuOf = ({ name }: Organization) =>
  screen.findByRole("combobox", { name: new RegExp(`^Organization: ${name},`) });

/** Waits until the pages show a domain, and returns the domain selector. */
async function selectorOf(name: string) {
  const [selector] = await screen.findAllByRole("combobox", {
    name: new RegExp(`^Domain: ${name}`),
  });
  if (selector === undefined) {
    throw new Error(`The page has no domain selector on ${name}`);
  }
  return selector;
}

async function openMenu(shown: Organization) {
  fireEvent.click(await menuOf(shown));
  return screen.findByRole("dialog", { name: "Organizations" });
}

async function choose(shown: Organization, next: Organization) {
  await openMenu(shown);
  fireEvent.click(await screen.findByRole("option", { name: next.name }));
}

/** Opens the dialog that creates an Organization. */
async function openDialog(shown: Organization) {
  const menu = await openMenu(shown);
  fireEvent.click(within(menu).getByRole("button", { name: "Create organization" }));
  const dialog = await screen.findByRole("dialog", { name: "Create organization" });
  const field = within(dialog).getByRole<HTMLInputElement>("textbox", {
    name: "Organization name",
  });
  return { dialog, field };
}

async function submitHopping() {
  const { dialog, field } = await openDialog(analytical);
  fireEvent.change(field, { target: { value: hopping.name } });
  fireEvent.submit(field);
  return { dialog, field };
}

const dialogClosed = () =>
  vi.waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Create organization" })).toBeNull(),
  );

const hoppingCreated: Record<string, Answer> = {
  [listOrganizations]: () => list(analytical, difference, hopping),
  ...about(hopping),
};

test("a domain that is added late appears in its own Organization and in no other", async () => {
  const added = instanceOf(analytical, "late.test");
  const answer = Promise.withResolvers<Response>();
  serve({ [`POST ${instancesOf(analytical)}`]: () => answer.promise });
  const router = open(`/${difference.id}`);
  await selectorOf("difference.test");
  await router.navigate({
    to: "/$organizationId/$instanceId/domains",
    params: { organizationId: analytical.id, instanceId: first.id },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Add a domain" }));
  const dialog = await screen.findByRole("dialog");
  const field = within(dialog).getByRole("textbox", { name: "Domain" });
  fireEvent.change(field, { target: { value: "late.test" } });
  fireEvent.submit(field);
  await within(dialog).findByText("Looking up late.test");
  await router.navigate({ to: "/$organizationId", params: { organizationId: difference.id } });
  await selectorOf("difference.test");

  // The lists are not read again, so they show only what the answer changed.
  serve({
    ...answers,
    [`GET ${instancesOf(analytical)}`]: never,
    [`GET ${instancesOf(difference)}`]: never,
  });
  const response = Response.json(added, { status: 201 });
  answer.resolve(response);
  await vi.waitFor(() => expect(response.bodyUsed).toBe(true));
  await router.navigate({ to: "/$organizationId", params: { organizationId: analytical.id } });
  fireEvent.click(await selectorOf("example.test"));
  await screen.findByRole("option", { name: /late\.test/ });

  await router.navigate({ to: "/$organizationId", params: { organizationId: difference.id } });
  fireEvent.click(await selectorOf("difference.test"));
  await screen.findByRole("option", { name: /difference\.test/ });
  expect(screen.queryByRole("option", { name: /late\.test/ })).toBeNull();
  expect(screen.queryByRole("dialog", { name: "Add a domain" })).toBeNull();
});

test("the menu finds an Organization that is not on the first page of the list", async () => {
  serve({
    ...about(hopping),
    [listOrganizations]: ({ searchParams }) =>
      searchParams.get("cursor") === "second"
        ? list(hopping)
        : Response.json({ data: [analytical, difference], nextCursor: "second" }),
  });
  open(analyticalPath);
  await openMenu(analytical);
  await screen.findByRole("option", { name: hopping.name });
  fireEvent.change(screen.getByRole("combobox", { name: "Find an organization" }), {
    target: { value: "freq" },
  });
  await vi.waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
  fireEvent.click(screen.getByRole("option", { name: hopping.name }));
  await menuOf(hopping);
  await screen.findByRole("heading", { name: "Add your first domain" });
});

test("the menu says when the Organizations could not be read, and still signs out", async () => {
  serve({ [listOrganizations]: () => problem(500, "server-error") });
  open(analyticalPath);
  const menu = await openMenu(analytical);
  await within(menu).findByText("Haku did not answer");
  within(menu).getByRole("button", { name: "Sign out" });
  serve({});
  fireEvent.click(within(menu).getByRole("button", { name: "Try again" }));
  await screen.findByRole("option", { name: difference.name });
});

test("the address decides what is shown, and the last one opened is what `/` leads to", async () => {
  serve({});
  const router = open(`/${difference.id}`);
  await selectorOf("difference.test");
  // As the session says first, before this page was opened: analytical.
  await vi.waitFor(async () => {
    await router.navigate({ to: "/" });
    expect(router.state.location.pathname).toContain(difference.id);
  });
  await menuOf(difference);
});

test("Organizations opened in turn become active in that order", async () => {
  const first = Promise.withResolvers<Response>();
  const asked: string[] = [];
  serve({
    [setActive]: async (_url, request) => {
      asked.push(await opened(request));
      return asked.length === 1 ? first.promise : Response.json({});
    },
  });
  open(analyticalPath);
  await vi.waitFor(() => expect(asked).toEqual([analytical.id]));
  await choose(analytical, difference);
  await selectorOf("difference.test");
  // The second waits: were both on their way, the first could arrive last.
  expect(asked).toEqual([analytical.id]);
  first.resolve(Response.json({}));
  await vi.waitFor(() => expect(asked).toEqual([analytical.id, difference.id]));
});

test("an Organization that is not the User's does not become active", async () => {
  const activate = vi.fn(() => Response.json({}));
  serve({
    [setActive]: activate,
    [`GET /v1/organizations/${hopping.id}`]: () => problem(404, "not-found"),
    [`GET ${instancesOf(hopping)}`]: () => problem(404, "not-found"),
  });
  open(`/${hopping.id}`);
  await screen.findByRole("heading", { name: "Page not found" });
  expect(activate).not.toHaveBeenCalled();
});

test.each([
  ["Haku fails", () => Response.json({}, { status: 503 })],
  ["the connection drops", unreachable],
])(
  "an Organization that could not become active when %s is shown, and is not tried later",
  async (_when, fail) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const activate = vi.fn(fail);
    serve({ [setActive]: activate });
    open(analyticalPath);
    await selectorOf("example.test");
    // By a later attempt, another tab could have opened another Organization.
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "active_organization_not_set",
          organizationId: analytical.id,
        }),
      ),
    );
    const readAgain = vi.fn(() => list(analytical, difference));
    serve({ ...answers, [listOrganizations]: readAgain });
    goOffline();
    goOnline();
    await vi.waitFor(() => expect(readAgain).toHaveBeenCalled());
    expect(activate).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
    warn.mockRestore();
  },
);

test("an Organization opened without a connection does not become active once it returns", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  serve({});
  open(analyticalPath);
  await openMenu(analytical);
  await screen.findByRole("option", { name: difference.name });
  const activate = vi.fn(unreachable);
  serve({ ...answers, [setActive]: activate });
  goOffline();
  fireEvent.click(screen.getByRole("option", { name: difference.name }));
  await screen.findByText("Loading");
  goOnline();
  await selectorOf("difference.test");
  await vi.waitFor(() =>
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ organizationId: difference.id })),
  );
  expect(activate).toHaveBeenCalledOnce();
  warn.mockRestore();
});

test("a new Organization opens and asks for its first domain", async () => {
  serve({
    [create]: () => {
      serve({ ...answers, ...hoppingCreated });
      return Response.json(hopping, { status: 201 });
    },
  });
  const router = open(analyticalPath);
  await submitHopping();
  await screen.findByRole("heading", { name: "Add your first domain" });
  await dialogClosed();
  expect(router.state.location.pathname).toBe(`/${hopping.id}`);
  await openMenu(hopping);
  await screen.findByRole("option", { name: hopping.name });
});

test("a new Organization opens when the connection drops right after it is created", async () => {
  serve({
    [create]: () => {
      serve({ [listOrganizations]: unreachable, [setActive]: unreachable });
      goOffline();
      return Response.json(hopping, { status: 201 });
    },
  });
  open(analyticalPath);
  await submitHopping();
  await screen.findByRole("heading", { name: "Add your first domain" });
  await dialogClosed();
  await openMenu(hopping);
  await screen.findByRole("option", { name: hopping.name });
});

test("a name that Haku refuses is marked beside its field", async () => {
  // As the API refuses a malformed request.
  const refusal = {
    type: "about:blank",
    status: 400,
    title: "Bad Request",
    errors: [{ path: ["payload", "name"], message: "Expected a name" }],
  };
  const headers = { "content-type": "application/problem+json" };
  serve({ [create]: () => Response.json(refusal, { status: 400, headers }) });
  open(analyticalPath);
  const { dialog, field } = await openDialog(analytical);
  for (const name of ["  ", "a".repeat(201), "refused by the API"]) {
    fireEvent.change(field, { target: { value: name } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.submit(field);
    const mistake = await within(dialog).findByRole("alert");
    expect(mistake.textContent).toContain("Enter a name for the organization");
    expect(field.value).toBe(name);
  }
});

test("a User who may not create Organizations is told who can", async () => {
  serve({ [create]: () => problem(403, "forbidden") });
  open(analyticalPath);
  const { dialog } = await submitHopping();
  await within(dialog).findByText("You cannot create organizations");
});

test("after a lost answer, an Organization of that name is not presented as the new one", async () => {
  serve({
    [create]: () => {
      serve({ ...answers, [listOrganizations]: () => list(analytical, difference, hopping) });
      return problem(503, "unavailable");
    },
  });
  const router = open(analyticalPath);
  const { dialog, field } = await submitHopping();
  await within(dialog).findByText(`Haku did not confirm that ${hopping.name} was created`);
  expect(field.value).toBe(hopping.name);
  expect(field.readOnly).toBe(false);
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await dialogClosed();
  // The menu has been read again, so the User can look there.
  await openMenu(analytical);
  await screen.findByRole("option", { name: hopping.name });
  expect(router.state.location.pathname).toBe(analyticalPath);
});

test("a refusal stays one when an Organization of that name appears", async () => {
  serve({
    [create]: () => {
      serve({ ...answers, [listOrganizations]: () => list(analytical, difference, hopping) });
      return problem(403, "forbidden");
    },
  });
  open(analyticalPath);
  await screen.findByRole("button", { name: "Add a domain" });
  const { dialog } = await submitHopping();
  await within(dialog).findByText("You cannot create organizations");
  expect(within(dialog).queryByText(/was created/)).toBeNull();
  within(dialog).getByRole("button", { name: "Create organization" });
});

test("offline, creating one fails at once, does not run later and locks nothing", async () => {
  const attempt = vi.fn(unreachable);
  serve({ [create]: attempt });
  open(analyticalPath);
  await menuOf(analytical);
  goOffline();
  const { dialog } = await submitHopping();
  await within(dialog).findByText(/Haku did not confirm/);
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await dialogClosed();
  goOnline();
  await menuOf(analytical);
  expect(attempt).toHaveBeenCalledOnce();
});

test("the dialog closes while Haku has not answered, and the answer still counts", async () => {
  const answer = Promise.withResolvers<Response>();
  serve({ [create]: () => answer.promise });
  const router = open(analyticalPath);
  const { dialog } = await submitHopping();
  await within(dialog).findByText(`Creating ${hopping.name}`);
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  await dialogClosed();

  serve({ ...answers, ...hoppingCreated });
  answer.resolve(Response.json(hopping, { status: 201 }));
  await openMenu(analytical);
  await screen.findByRole("option", { name: hopping.name });
  expect(router.state.location.pathname).toBe(analyticalPath);
});

test("submitting twice at once creates one Organization", async () => {
  const createOnce = vi.fn(never);
  serve({ [create]: createOnce });
  open(analyticalPath);
  const { dialog, field } = await openDialog(analytical);
  fireEvent.change(field, { target: { value: hopping.name } });
  // Not through `fireEvent`, which lets React render in between.
  const submit = () =>
    field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  submit();
  submit();
  await within(dialog).findByText(`Creating ${hopping.name}`);
  await vi.waitFor(() => expect(createOnce).toHaveBeenCalled());
  expect(createOnce).toHaveBeenCalledOnce();
});
