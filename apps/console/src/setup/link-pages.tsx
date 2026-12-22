/** What someone sees who opens setup without a link that works. */
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { buttonVariants } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import { Text } from "@haku/ui/components/text";

import { CenteredPage } from "../components/centered-page";

/** Prints a new setup link on the server. */
export const setupLinkCommand = "docker compose exec api haku setup-link";

/** Says where the Administrator finds the setup link. `refused` says the one they opened is old. */
export function FindSetupLink({ refused }: { readonly refused: boolean }) {
  return (
    <CenteredPage title="Open the setup link">
      {refused && (
        <Alert variant="warning">
          <AlertTitle>This setup link does not work</AlertTitle>
          <AlertDescription>
            Each start of the api service and each new link replaces the one before it.
          </AlertDescription>
        </Alert>
      )}
      <Text>
        Haku is not set up yet. Whoever runs this server can do it with the setup link in the log of
        the api service.
      </Text>
      <CopyField label="Find the link in the log" value="docker compose logs api" />
      <CopyField label="Or get a new one" value={setupLinkCommand} />
    </CenteredPage>
  );
}

/** Tells someone who came too late, or lost a race, and leads them to sign-in. */
export function AlreadySetUp() {
  return (
    <CenteredPage title="Haku is already set up">
      <Text>Setup runs only once, and someone has finished it. Sign in to use the console.</Text>
      {/* A new page, so the console asks again whether setup is complete. */}
      <a href="/sign-in" className={buttonVariants({ className: "self-start" })}>
        Go to sign-in
      </a>
    </CenteredPage>
  );
}
