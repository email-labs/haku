import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { getRouter } from "../src/router";

// Better Auth's client keeps the `fetch` it finds when it is imported.
const server = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  return fetch;
});

/** jsdom does not draw or lay out. These stand-ins record whether a drawing asks to move. */
const frames = vi.fn(() => 1);
const observer = class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  server.mockImplementation((input, init) => {
    const { pathname } = new URL(new Request(input, { ...init, signal: null }).url);
    return Promise.resolve(
      pathname === "/v1/setup/lookups"
        ? new Response(null, { status: 204 })
        : Response.json(
            pathname === "/v1/status" ? { setupComplete: false, signInMethods: [] } : null,
          ),
    );
  });
  vi.stubGlobal("requestAnimationFrame", frames);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("ResizeObserver", observer);
  vi.stubGlobal("IntersectionObserver", observer);
  const context = { setTransform() {}, clearRect() {}, fillText() {} };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the drawings call only these
  const drawable = context as unknown as ReturnType<HTMLCanvasElement["getContext"]>;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(drawable);
});
afterEach(() => {
  cleanup();
  frames.mockClear();
  vi.restoreAllMocks();
});

/** Opens a setup link in a browser that prefers reduced motion, or does not. */
function openSetup(reducedMotion: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches: reducedMotion,
    addEventListener() {},
    removeEventListener() {},
  }));
  const router = getRouter();
  const history = createMemoryHistory({ initialEntries: ["/setup#token=token"] });
  router.update({ ...router.options, history });
  render(<RouterProvider router={router} />);
}

// The browser test checks that nothing in the still intro animates with CSS.
for (const { name, reducedMotion } of [
  { name: "moves", reducedMotion: false },
  { name: "is still when reduced motion is preferred", reducedMotion: true },
]) {
  test(`the intro ${name}, then leads to the first step`, async () => {
    openSetup(reducedMotion);
    await screen.findByRole("heading", { name: "Welcome to Haku." });
    expect(frames.mock.calls.length > 0).toBe(!reducedMotion);
    await screen.findByRole("heading", { name: "Create the administrator" }, { timeout: 4000 });
  });
}
