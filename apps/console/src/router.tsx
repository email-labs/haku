import { createRouter } from "@tanstack/react-router";

import { makeQueryClient } from "./queries";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    context: { queryClient: makeQueryClient() },
    defaultPreload: "intent",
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
