import { OrganizationId } from "@haku/id";
import { PageHeader, PageHeaderTitle } from "@haku/ui/components/page-header";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { management } from "../../api";
import { QueryState } from "../../components/query-state";
import { sessionQuery } from "../../queries";

export const Route = createFileRoute("/_signed-in/")({ component: HomePage });

/** The active Organization. The resource pages will take its place. */
function HomePage() {
  const { data: session } = useQuery(sessionQuery);
  const active = session?.session.activeOrganizationId;
  return (
    <main className="flex flex-col gap-6 p-6">
      {OrganizationId.is(active) ? (
        <ActiveOrganization organizationId={active} />
      ) : (
        <PageHeader>
          <PageHeaderTitle>No organization</PageHeaderTitle>
          <Text>You do not own an organization yet.</Text>
        </PageHeader>
      )}
    </main>
  );
}

function ActiveOrganization({ organizationId }: { organizationId: OrganizationId }) {
  const organization = useQuery({
    queryKey: ["organization", organizationId],
    queryFn: () => management().organizations.read({ params: { organizationId } }),
  });
  if (organization.data === undefined) {
    return <QueryState query={organization} />;
  }
  return (
    <PageHeader>
      <PageHeaderTitle>{organization.data.name}</PageHeaderTitle>
    </PageHeader>
  );
}
