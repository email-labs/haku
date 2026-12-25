/** The signed-in console of a User with one Organization, against an API that each test answers. */
import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import type { Instance, InstanceStorageQuota } from "@haku/sdk/management";
import type { QueryClient } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { cleanup, configure, render } from "@testing-library/react";
import { afterEach, expect, vi } from "vitest";

/** The Organization that the signed-in User owns. */
export const organizationId = OrganizationId.make();

/** Makes an Instance of that Organization, with this Primary Domain. */
export const instance = (name: string): Instance => ({
  id: InstanceId.make(),
  organizationId,
  primaryDomain: { id: DomainId.make(), name, status: "pending" },
});

/** The Organization's only Instance, unless a test serves others. */
export const first = instance("example.test");

/** The request that reads that Instance's Storage Quota. */
export const readStorageQuota = `GET /v1/instances/${first.id}/storage-quota`;

/** An Instance's Storage Quota as the management API gives it: 10 GB, a fifth of it used. */
export const instanceStorageQuota = (
  more: Partial<InstanceStorageQuota> = {},
): InstanceStorageQuota => ({
  limitBytes: "10000000000",
  mailAccountDefaultBytes: "5000000000",
  usageBytes: "2000000000",
  billingManaged: false,
  ...more,
});

/** The request that says who is signed in. */
export const readSession = "GET /api/auth/get-session";

/** The session of the signed-in User. */
export const ada = {
  session: { id: "session", activeOrganizationId: organizationId },
  user: { id: "user", name: "Ada", email: "ada@example.test" },
};

/** What the API answers a request. */
export type Answer = (url: URL, request: Request) => Response | Promise<Response>;

/** What the API answers now, by request. */
export let answers: Record<string, Answer> = {};

/** Answers a signed-in User with one Organization, and what a test adds. */
export function serve(more: Record<string, Answer>) {
  answers = {
    [readSession]: () => Response.json(ada),
    [`GET /v1/organizations/${organizationId}`]: () =>
      Response.json({ id: organizationId, name: "Analytical Engines" }),
    [`GET /v1/organizations/${organizationId}/instances`]: () =>
      Response.json({ data: [first], nextCursor: null }),
    [readStorageQuota]: () => Response.json(instanceStorageQuota()),
    ...more,
  };
}

/** A refusal of the API, with what it adds to its problem. */
export const problem = (status: number, type: string, more: Record<string, unknown> = {}) =>
  Response.json(
    { type: `https://haku.example/problems/${type}`, status, title: type, ...more },
    { status, headers: { "content-type": "application/problem+json" } },
  );

// Better Auth's client keeps the `fetch` it finds when it is loaded.
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const answer = answers[`${request.method} ${url.pathname}`];
  return answer?.(url, request) ?? new Response(null, { status: 404 });
});
const { getRouter } = await import("../src/router");

/** Opens the console at an address. `onCache` is given each of its caches before it is used. */
export function open(path: string, onCache: (cache: QueryClient) => void = () => {}) {
  const router = getRouter();
  const { context } = router.options;
  onCache(context.outerQueryClient);
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: {
      ...context,
      makeUserQueryClient: (outer) => {
        const cache = context.makeUserQueryClient(outer);
        onCache(cache);
        return cache;
      },
    },
  });
  // As in the browser: the console renders the whole document, and React never finishes handling
  // an event when that document is inside one of its own elements.
  render(<RouterProvider router={router} />, { container: document });
  return router;
}

// The first page of a test file also loads the console, which takes over the usual second on a busy
// machine.
configure({ asyncUtilTimeout: 3000 });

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

/** Tells the console that the browser lost its connection. */
export const goOffline = () => window.dispatchEvent(new Event("offline"));
/** Tells the console that the browser has its connection again. */
export const goOnline = () => window.dispatchEvent(new Event("online"));

/** When the connection drops after the API has made a change. */
export const drops = ["before the lists are read again", "while the lists are read again"] as const;

/**
 * Has the API answer `change` with `answer`, or with no content, after which `later` is what it answers. The
 * connection drops at the given time, and until it returns nothing else is answered.
 */
export function serveUntilDropped(
  drop: (typeof drops)[number],
  change: string,
  answer: unknown,
  later: Record<string, Answer>,
) {
  let offline = false;
  // Record Checks are run with a POST too, but create nothing.
  const creates = change.startsWith("POST") && !change.endsWith("/record-checks");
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
      return answer === undefined
        ? new Response(null, { status: 204 })
        : Response.json(answer, { status: creates ? 201 : 200 });
    },
  });
  return async () => {
    await vi.waitFor(() => expect(offline).toBe(true));
    serve({ ...answers, ...later });
    goOnline();
  };
}

afterEach(() => {
  // While a page still listens: TanStack Query keeps what it last heard for the next test.
  goOnline();
  cleanup();
});
