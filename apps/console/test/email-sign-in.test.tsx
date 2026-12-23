import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { getRouter } from "../src/router";

// Better Auth's client keeps the `fetch` it finds when it is imported.
const server = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  return fetch;
});

// The browser test asks for a link that arrives. What its install does not answer is here.
afterEach(cleanup);

const problem = (name: string, status: number) =>
  new Response(JSON.stringify({ type: `https://haku.example/problems/${name}`, status }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });

/** Opens `path` on a server that answers a request for a link with `answer`. */
function open(
  path: string,
  { signInMethods = ["email"], answer = () => new Response(null, { status: 202 }) } = {},
) {
  const requests: unknown[] = [];
  server.mockImplementation(async (input, init) => {
    // Without the signal, which jsdom makes and Node's Request refuses.
    const request = new Request(input, { ...init, signal: null });
    switch (`${request.method} ${new URL(request.url).pathname}`) {
      case "GET /v1/status":
        return Response.json({ setupComplete: true, signInMethods });
      case "GET /api/auth/get-session":
        return Response.json(null);
      case "POST /v1/sign-in-links/requests":
        requests.push(await request.json());
        return answer();
      default:
        return problem("not-found", 404);
    }
  });
  const router = getRouter();
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  render(<RouterProvider router={router} />);
  return { requests, router };
}

const command = () =>
  screen.findByRole<HTMLInputElement>("textbox", { name: "Docker Compose command" });
const field = () => screen.findByRole<HTMLInputElement>("textbox", { name: "Email" });

async function ask(email: string) {
  fireEvent.change(await field(), { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
}

test("without a sign-in method there is no form, and sign-in says so", async () => {
  open("/sign-in", { signInMethods: [] });
  await screen.findByText("No sign-in method is configured on this server.");
  expect(screen.queryByRole("textbox", { name: "Email" })).toBeNull();
  expect((await command()).value).toBe("docker compose exec api haku sign-in-link <email>");
});

test("the command for the server is shown only while no sign-in method is on", async () => {
  for (const signInMethods of [["email"], ["github"], ["email", "github"]]) {
    open("/sign-in", { signInMethods });
    await screen.findAllByRole("button", { name: /Email me a link|Continue with GitHub/ });
    expect(screen.queryByRole("textbox", { name: "Docker Compose command" })).toBeNull();
    expect(screen.queryByText(/haku sign-in-link/)).toBeNull();
    cleanup();
  }
});

test("the command has the address of a link that no longer works, unless a shell could run it", async () => {
  for (const [email, argument] of [
    ["ada+haku@example.test", "ada+haku@example.test"],
    ["$(id)@example.test", "<email>"],
  ] as const) {
    open(`/sign-in/link#token=used&email=${encodeURIComponent(email)}`, { signInMethods: [] });
    expect((await command()).value).toBe(`docker compose exec api haku sign-in-link ${argument}`);
    cleanup();
  }
});

test("a link that no longer works keeps its address and return path for the next one", async () => {
  const { requests, router } = open(
    "/sign-in/link#token=used&returnTo=%2Fdomains%3Fq%3Da%252Bb&email=ada%2Bhaku%40example.test",
  );
  expect((await field()).value).toBe("ada+haku@example.test");
  expect(router.state.location.search).toEqual({ returnTo: "/domains?q=a%2Bb" });
  fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
  await screen.findByText("Check your email");
  expect(requests).toEqual([{ email: "ada+haku@example.test", returnTo: "/domains?q=a%2Bb" }]);
});

test("a link that no longer works cannot lead away from the console", async () => {
  const { requests } = open("/sign-in/link#token=used&returnTo=%2F%5Cevil.test");
  await ask("ada@example.test");
  await screen.findByText("Check your email");
  expect(requests).toEqual([{ email: "ada@example.test" }]);
});

test("a return path too long for a link does not stop the request", async () => {
  const { requests } = open(`/sign-in?returnTo=/${"a".repeat(2000)}`);
  await ask("ada@example.test");
  await screen.findByText("Check your email");
  expect(requests).toEqual([{ email: "ada@example.test" }]);
});

test("a malformed address is marked beside its field and not sent", async () => {
  const { requests } = open("/sign-in");
  await ask("ada@example.test");
  await screen.findByText("Check your email");
  await ask("ada");
  await screen.findByText(/full email address/);
  expect(screen.queryByText("Check your email")).toBeNull();
  expect((await field()).getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(await field());
  expect(requests).toHaveLength(1);
});

test("a complete address that no User can have is refused with the reason", async () => {
  const { requests } = open("/sign-in");
  await ask("a&b@example.test");
  await screen.findByText(/only unaccented letters, digits/);
  expect(requests).toEqual([]);
});

test("too many requests and a failure each say what to do", async () => {
  open("/sign-in", { answer: () => problem("too-many-requests", 429) });
  await ask("ada@example.test");
  await screen.findByText(/Too many links.*in an hour/);
  cleanup();
  open("/sign-in", { answer: () => problem("server-error", 500) });
  await ask("ada@example.test");
  await screen.findByText(/did not answer.*Try again/);
});

test("a link asked for offline fails at once and is not sent later by itself", async () => {
  const { requests } = open("/sign-in", {
    answer: () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await field();
  fireEvent(window, new Event("offline"));
  try {
    await ask("ada@example.test");
    await screen.findByText(/did not answer.*Try again/);
  } finally {
    fireEvent(window, new Event("online"));
  }
  expect(requests).toHaveLength(1);
});
