import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ClientOnly,
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
} from "@tanstack/react-router";

import { NotFoundPage } from "../components/not-found-page";
import "../styles/app.css";

export const Route = createRootRouteWithContext<{
  outerQueryClient: QueryClient;
  /** Makes the cache of a signed-in User, given the outer one. */
  makeUserQueryClient: (outer: QueryClient) => QueryClient;
}>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Haku console" },
    ],
  }),
  shellComponent: ({ children }) => (
    // oxlint-disable-next-line better-tailwindcss/no-unknown-classes -- `dark` is the class the theme's dark variant reads, not a utility
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

function RootLayout() {
  const { outerQueryClient } = Route.useRouteContext();
  return (
    <ClientOnly>
      <QueryClientProvider client={outerQueryClient}>
        <Outlet />
      </QueryClientProvider>
    </ClientOnly>
  );
}
