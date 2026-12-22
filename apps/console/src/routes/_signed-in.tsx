/** The signed-in console. Without a session, every page in it leads to sign-in and back. */
import { UnavailableError } from "@haku/sdk/errors";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { Logo } from "@haku/ui/components/logo";
import { Text } from "@haku/ui/components/text";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Outlet, createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { auth } from "../api";
import { QueryState } from "../components/query-state";
import { sessionQuery } from "../queries";
import { returnPath } from "@haku/contract/return-path";

export const Route = createFileRoute("/_signed-in")({ component: SignedInLayout });

function SignedInLayout() {
  const session = useQuery(sessionQuery);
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
    <>
      <header className="flex flex-wrap items-center gap-4 border-b p-4">
        <Logo label="Haku" className="size-6" />
        <Text variant="muted" size="xs" className="ml-auto truncate">
          {session.data.user.email}
        </Text>
        <SignOut />
      </header>
      <Outlet />
    </>
  );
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

function SignOut() {
  const signOut = useMutation({
    mutationFn: async () => {
      const { error } = await auth.signOut();
      if (error) {
        throw new UnavailableError("Haku could not sign you out");
      }
    },
    // A new page, so nothing the User could see stays in memory.
    onSuccess: () => window.location.assign("/sign-in"),
  });
  return (
    <>
      <Button variant="outline" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
        Sign out
      </Button>
      {signOut.isError && (
        <FieldError className="w-full">You are still signed in. Try again.</FieldError>
      )}
    </>
  );
}
