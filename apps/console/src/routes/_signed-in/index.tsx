/** The console's own address, which leads to an Organization. */
import { OrganizationId } from "@haku/id";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { Text } from "@haku/ui/components/text";
import { Navigate, createFileRoute } from "@tanstack/react-router";

import { CenteredPage } from "../../components/centered-page";
import { useSession } from "../../queries";
import { signOutFailure, useSignOut } from "../../shell/use-sign-out";

export const Route = createFileRoute("/_signed-in/")({ component: ActiveOrganization });

/** Leads to the session's active Organization. */
function ActiveOrganization() {
  const { data: session } = useSession();
  const active = session?.session.activeOrganizationId;
  return OrganizationId.is(active) ? (
    <Navigate to="/$organizationId" params={{ organizationId: active }} replace />
  ) : (
    <NoOrganization />
  );
}

function NoOrganization() {
  const signOut = useSignOut();
  return (
    <CenteredPage title="No organization">
      <Text>You do not own an organization yet.</Text>
      <Button
        variant="outline"
        className="self-start"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
      >
        Sign out
      </Button>
      {signOut.isError && <FieldError>{signOutFailure}</FieldError>}
    </CenteredPage>
  );
}
