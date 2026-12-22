import { buttonVariants } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ClientOnly,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  createRootRouteWithContext,
} from "@tanstack/react-router";

import { CenteredPage } from "../components/centered-page";
import "../styles/app.css";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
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
  const { queryClient } = Route.useRouteContext();
  return (
    <ClientOnly>
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    </ClientOnly>
  );
}

function NotFoundPage() {
  return (
    <CenteredPage title="Page not found">
      <Text>Nothing is at this address. Check it for a typing mistake, or start again.</Text>
      <Link to="/" className={buttonVariants({ className: "self-start" })}>
        Open the console
      </Link>
    </CenteredPage>
  );
}
