import { returnPath } from "@haku/contract/return-path";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { CopyField } from "@haku/ui/components/copy-field";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Navigate, createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { CenteredPage } from "../../components/centered-page";
import { EmailSignIn } from "../../components/email-sign-in";
import { GitHubRefusal, GitHubSignIn } from "../../components/github-sign-in";
import { QueryState } from "../../components/query-state";
import { sessionQuery, statusQuery } from "../../queries";

export const Route = createFileRoute("/sign-in/")({
  // The key is always set: the router passes on the value from the address for one left out.
  validateSearch: (
    search: Record<string, unknown>,
  ): { returnTo?: string | undefined; error?: string | undefined } => ({
    returnTo: returnPath(search["returnTo"]),
    error: typeof search["error"] === "string" ? search["error"] : undefined,
  }),
  head: () => ({ meta: [{ title: "Sign in | Haku console" }] }),
  component: SignInPage,
});

function SignInPage() {
  const { returnTo = "/", error } = Route.useSearch();
  const refusedLink = useLocation({ select: ({ state }) => state.refusedLink });
  const session = useQuery(sessionQuery);
  const status = useQuery(statusQuery);

  // Also when the User signs in from another tab, which this one notices when it is looked at.
  // Someone whose link no longer works is told so first.
  if (session.data && refusedLink === undefined) {
    return <Return to={returnTo} />;
  }
  // There is nobody to sign in as yet.
  if (status.data?.setupComplete === false) {
    return <Navigate to="/setup" replace />;
  }
  return (
    <CenteredPage title="Sign in">
      {refusedLink && (
        <Alert variant="warning">
          <AlertTitle>This sign-in link no longer works</AlertTitle>
          <AlertDescription>
            It was already used, or it has expired. Ask for a new one, or sign in another way.
          </AlertDescription>
        </Alert>
      )}
      {error !== undefined && <GitHubRefusal error={error} />}
      {status.data === undefined ? (
        <QueryState query={status} />
      ) : (
        <>
          {status.data.signInMethods.length === 0 && (
            <>
              <Text>No sign-in method is configured on this server.</Text>
              <ServerCommand email={refusedLink?.email} />
            </>
          )}
          {status.data.signInMethods.includes("email") && (
            <EmailSignIn email={refusedLink?.email} returnTo={returnTo} />
          )}
          {status.data.signInMethods.includes("github") && (
            <GitHubSignIn returnTo={returnTo} isMain={status.data.signInMethods.length === 1} />
          )}
        </>
      )}
    </CenteredPage>
  );
}

function Return({ to }: { to: string }) {
  const { history } = useRouter();
  useEffect(() => history.replace(to), [history, to]);
  return null;
}

/** An address a shell reads as one plain word. Links are not trusted: anyone can write one. */
const plainAddress = /^[a-z0-9][a-z0-9._/=#+-]*@[a-z0-9.-]+$/i;

/** How to get a link from the server when it has no other way in, with the address if known. */
function ServerCommand({ email = "" }: { email: string | undefined }) {
  const address = plainAddress.test(email) ? email : "<email>";
  return (
    <>
      <Text>
        Ask whoever runs this server for a link, or run{" "}
        <Text variant="code">haku sign-in-link</Text> there yourself and open the address it prints.
      </Text>
      <CopyField
        label="Docker Compose command"
        value={`docker compose exec api haku sign-in-link ${address}`}
      />
    </>
  );
}
