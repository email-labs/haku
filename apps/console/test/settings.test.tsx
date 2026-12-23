import { fireEvent, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { answers, first, goOffline, open, organizationId, problem, serve } from "./signed-in";

const read = `GET /v1/organizations/${organizationId}`;
const update = `PATCH /v1/organizations/${organizationId}`;
const readAll = "GET /v1/organizations";
const listed = (name: string) => () =>
  Response.json({ data: [{ id: organizationId, name }], nextCursor: null });
const named = (name: string) => () => Response.json({ id: organizationId, name });

const nameField = () => screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });

/** Opens Settings, types a name for the Organization and saves it. */
async function rename(name: string) {
  open(`/${organizationId}/${first.id}/settings`);
  const field = await nameField();
  fireEvent.change(field, { target: { value: name } });
  fireEvent.submit(field);
  return field;
}

test("a new name shows everywhere, also when the connection drops", async () => {
  serve({
    [update]: () => {
      goOffline();
      return named("Difference Engines")();
    },
  });
  const field = await rename("  Difference Engines ");
  await screen.findByRole("combobox", { name: /Organization:\s*Difference Engines/ });
  await vi.waitFor(() => expect(field.value).toBe("Difference Engines"));
  expect(screen.queryByRole("alert")).toBeNull();
});

/** Opens the Organization menu and waits until it lists the Organization by this name. */
async function expectListed(name: string) {
  fireEvent.click(await screen.findByRole("combobox", { name: /^Organization:/ }));
  await screen.findByRole("option", { name });
}

test("the Organization menu lists the new name, also when the connection drops", async () => {
  serve({
    [readAll]: listed("Analytical Engines"),
    [update]: () => {
      goOffline();
      return named("Difference Engines")();
    },
  });
  await rename("Difference Engines");
  await expectListed("Difference Engines");
});

test("the Organization menu is read again when the answer to a new name was lost", async () => {
  serve({
    [readAll]: listed("Analytical Engines"),
    [update]: () => {
      serve({ ...answers, [readAll]: listed("Difference Engines") });
      return problem(503, "unavailable");
    },
  });
  await rename("Difference Engines");
  await expectListed("Difference Engines");
});

test("a name that Haku does not take is marked beside its field", async () => {
  const save = vi.fn();
  serve({ [update]: save });
  const field = await rename(" ");
  await screen.findByText("Enter a name for the organization, in up to 200 characters.");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(save).not.toHaveBeenCalled();
});

test("a name whose answer was lost is unconfirmed until it is seen", async () => {
  serve({ [update]: () => problem(503, "unavailable") });
  const field = await rename("Difference Engines");
  await screen.findByText(/Haku did not confirm the new name/);
  expect(field.value).toBe("Difference Engines");

  serve({ ...answers, [read]: named("Difference Engines") });
  fireEvent(window, new Event("visibilitychange"));
  await screen.findByRole("combobox", { name: /Organization:\s*Difference Engines/ });
  await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("a name saved twice at once sends one request", async () => {
  const save = vi.fn(() => new Promise<Response>(() => {}));
  serve({ [update]: save });
  const field = await rename("Difference Engines");
  fireEvent.submit(field);
  await screen.findByRole("button", { name: "Saving name" });
  expect(save).toHaveBeenCalledOnce();
});
