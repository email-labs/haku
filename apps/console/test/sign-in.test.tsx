import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { afterEach, expect, test, vi } from "vitest";

import { getRouter } from "../src/router";

afterEach(() => vi.unstubAllGlobals());

// The browser test runs with email configured, so an install without it is shown here.
test("without a sign-in method, sign-in says so and how to get a link on the server", async () => {
  const answers: Record<string, unknown> = {
    "/v1/status": { setupComplete: true, signInMethods: [] },
    "/api/auth/get-session": null,
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    Response.json(answers[new URL(new Request(input, init).url).pathname]),
  );
  const router = getRouter();
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: ["/sign-in"] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText("No sign-in method is configured on this server.");
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: "Docker Compose command" }).value,
  ).toMatch(/ haku sign-in-link <email>$/);
});
