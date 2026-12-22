/** Opens a Sign-in Link: says whose it is, and spends it only once they confirm. */
import { BadRequestError, NotFoundError } from "@haku/sdk/errors";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { Text } from "@haku/ui/components/text";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { management } from "../../api";
import { CenteredPage } from "../../components/centered-page";
import { QueryState } from "../../components/query-state";
import { returnPath } from "@haku/contract/return-path";

export const Route = createFileRoute("/sign-in/link")({
  head: () => ({ meta: [{ title: "Sign in | Haku console" }] }),
  component: SignInLinkPage,
});

const isRefusal = (error: Error | null) =>
  error instanceof NotFoundError || error instanceof BadRequestError;

function SignInLinkPage() {
  // From the whole address, because the router decodes `hash`, and a decoded `+` is a space.
  const fragment = useLocation({ select: ({ href }) => href.split("#")[1] ?? "" });
  const details = new URLSearchParams(fragment);
  const token = details.get("token") ?? "";
  // Anyone can write a link, so it may not lead away from the console.
  const returnTo = returnPath(details.get("returnTo"));

  const link = useQuery({
    queryKey: ["sign-in-link", token],
    queryFn: () => management().signInLinks.lookUp({ payload: { token } }),
    staleTime: Infinity,
  });
  const redeem = useMutation({
    mutationFn: () => management().signInLinks.redeem({ payload: { token } }),
    // A new page, so nothing of the User this browser was signed in as stays in memory.
    onSuccess: () => window.location.replace(returnTo ?? "/"),
  });

  if (isRefusal(link.error) || isRefusal(redeem.error)) {
    return <RefusedLink email={details.get("email") ?? undefined} returnTo={returnTo} />;
  }
  return (
    <CenteredPage title="Sign in">
      {link.data === undefined ? (
        <QueryState query={link} />
      ) : (
        <>
          <Text>
            This link signs you in as{" "}
            <Text variant="title" render={<strong />}>
              {link.data.name}
            </Text>{" "}
            ({link.data.email}).
          </Text>
          <Button
            className="self-start"
            disabled={redeem.isPending || redeem.isSuccess}
            onClick={() => redeem.mutate()}
          >
            Sign in
          </Button>
          {redeem.isError && <FieldError>Haku could not sign you in. Try again.</FieldError>}
        </>
      )}
    </CenteredPage>
  );
}

function RefusedLink({
  email,
  returnTo,
}: {
  email: string | undefined;
  returnTo: string | undefined;
}) {
  const router = useRouter();
  useEffect(() => {
    // Not awaited: the router itself shows a page that fails to open.
    void router.navigate({
      to: "/sign-in",
      search: returnTo === undefined ? {} : { returnTo },
      state: { refusedLink: { email } },
      replace: true,
    });
  }, [router, email, returnTo]);
  return null;
}
