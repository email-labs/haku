/** The signed-in console. Without a session, every page in it leads to sign-in and back. */
import { returnPath } from "@haku/contract/return-path";
import { QueryClientProvider } from "@tanstack/react-query";
import { Outlet, createFileRoute, useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { QueryState } from "../components/query-state";
import { useSession } from "../queries";
import { CreateOrganizationProvider } from "../shell/create-organization";

export const Route = createFileRoute("/_signed-in")({ component: SignedInLayout });

function SignedInLayout() {
  const session = useSession();
  if (session.data === null) {
    return <ToSignIn />;
  }
  if (session.data === undefined) {
    return (
      <main className="flex flex-col gap-4 p-6">
        <QueryState query={session} />
      </main>
    );
  }
  return (
    <UserCache key={session.data.user.id}>
      <CreateOrganizationProvider>
        <Outlet />
      </CreateOrganizationProvider>
    </UserCache>
  );
}

/** Gives the pages in it a cache of their own. The key above makes another for another User. */
function UserCache({ children }: { readonly children: ReactNode }) {
  const { outerQueryClient, makeUserQueryClient } = Route.useRouteContext();
  const [client] = useState(() => makeUserQueryClient(outerQueryClient));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function ToSignIn() {
  const router = useRouter();
  // Once, when the session turns out to be missing: the address changes while this is shown.
  useEffect(() => {
    const returnTo = returnPath(router.latestLocation.href);
    // Not awaited: the router itself shows a page that fails to open.
    void router.navigate({
      to: "/sign-in",
      search: returnTo === undefined || returnTo === "/" ? {} : { returnTo },
      replace: true,
    });
  }, [router]);
  return null;
}
