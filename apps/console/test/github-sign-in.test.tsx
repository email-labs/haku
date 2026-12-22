import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { getRouter } from "../src/router";

// Better Auth's client keeps the `fetch` it finds when it is imported.
const server = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  return fetch;
});

// The browser test has no GitHub, whose addresses are fixed, so what it cannot reach is here.
afterEach(cleanup);

/** Opens `path` on a server with these sign-in methods and returns the GitHub requests made. */
function open(path: string, signInMethods: string[], session: object | null = null) {
  const requests: unknown[] = [];
  server.mockImplementation(async (input, init) => {
    // Without the signal, which jsdom makes and Node's Request refuses.
    const request = new Request(input, { ...init, signal: null });
    switch (`${request.method} ${new URL(request.url).pathname}`) {
      case "GET /v1/status":
        return Response.json({ setupComplete: true, signInMethods });
      case "GET /api/auth/get-session":
        return Response.json(session);
      case "POST /api/auth/sign-in/social":
        requests.push(await request.json());
        return Response.json({ message: "Unavailable" }, { status: 500 });
      default:
        return new Response(null, { status: 404 });
    }
  });
  const router = getRouter();
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  render(<RouterProvider router={router} />);
  return { requests, router };
}

const button = () => screen.findByRole("button", { name: "Continue with GitHub" });

test("GitHub is offered only when it is on, and is the main action when alone", async () => {
  open("/sign-in", ["github"]);
  expect((await button()).dataset["variant"]).toBe("default");
  cleanup();

  open("/sign-in", ["email", "github"]);
  expect((await button()).dataset["variant"]).toBe("outline");
  cleanup();

  open("/sign-in", ["email"]);
  await screen.findByRole("textbox", { name: "Docker Compose command" });
  expect(screen.queryByRole("button", { name: "Continue with GitHub" })).toBeNull();
});

test("GitHub leads back to the page that was asked for, also after an error", async () => {
  const { requests } = open("/sign-in?returnTo=%2Fdomains%3Fq%3Da%2Bb*%26page%3D2", ["github"]);
  fireEvent.click(await button());
  await screen.findByText("Haku could not start GitHub sign-in. Try again.");
  const back = "/sign-in?returnTo=%2Fdomains%3Fq%3Da%2Bb*%26page%3D2";
  expect(requests).toEqual([{ provider: "github", callbackURL: back, errorCallbackURL: back }]);
  cleanup();

  const returned = open(back, ["github"], { session: {}, user: { email: "ada@example.test" } });
  await waitFor(() => expect(returned.router.history.location.href).toBe("/domains?q=a+b*&page=2"));
});

test("a return path on another origin is not passed on", async () => {
  const { requests } = open("/sign-in?returnTo=%2F%2Fevil.test%2F", ["github"]);
  fireEvent.click(await button());
  await waitFor(() =>
    expect(requests).toEqual([
      { provider: "github", callbackURL: "/sign-in", errorCallbackURL: "/sign-in" },
    ]),
  );
});

test("a refusal says why, and GitHub can be tried again", async () => {
  for (const [error, title] of [
    ["email_not_found", "This GitHub account cannot sign in"],
    ["account_not_linked", "This GitHub account cannot sign in"],
    ["access_denied", "GitHub sign-in was cancelled"],
    ["state_mismatch", "GitHub sign-in did not finish"],
  ] as const) {
    const { requests } = open(`/sign-in?returnTo=%2Fdomains&error=${error}`, ["github"]);
    expect((await screen.findByRole("alert")).textContent).toContain(title);
    fireEvent.click(await button());
    await waitFor(() =>
      expect(requests).toMatchObject([{ callbackURL: "/sign-in?returnTo=%2Fdomains" }]),
    );
    cleanup();
  }
});
