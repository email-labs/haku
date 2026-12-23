import { createRouter } from "@tanstack/react-router";

import { makeOuterQueryClient, makeUserQueryClient } from "./queries";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    context: { outerQueryClient: makeOuterQueryClient(), makeUserQueryClient },
    defaultPreload: "intent",
    // One "Not found" page for every address, instead of one inside the page around it.
    notFoundMode: "root",
    scrollRestoration: true,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
  interface HistoryState {
    /** Set when a Sign-in Link led to the sign-in page because it no longer works. */
    refusedLink?: { readonly email: string | undefined };
  }
}
