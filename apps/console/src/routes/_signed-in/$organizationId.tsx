/** An Organization's pages. What they show comes from the address alone, so two tabs can differ. */
import { OrganizationId } from "@haku/id";
import { NotFoundError } from "@haku/sdk/errors";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Outlet, createFileRoute, useParams } from "@tanstack/react-router";

import { NotFoundPage } from "../../components/not-found-page";
import { QueryState } from "../../components/query-state";
import { domainQuery, instancesQuery, organizationQuery } from "../../queries";
import { ConsoleShell } from "../../shell/console-shell";

export const Route = createFileRoute("/_signed-in/$organizationId")({
  params: {
    parse: ({ organizationId }) => OrganizationId.is(organizationId) && { organizationId },
  },
  component: OrganizationLayout,
});

/**
 * Reads the Organization, Instance and Domain that the address names. They are read together, so
 * whichever is missing shows the same page.
 */
function OrganizationLayout() {
  const { organizationId } = Route.useParams();
  const { instanceId, domainId } = useParams({ strict: false });
  const organization = useQuery(organizationQuery(organizationId));
  const instances = useQuery(instancesQuery(organizationId));
  const [domain] = useQueries({
    queries: [domainId].flatMap((id) => (id === undefined ? [] : [domainQuery(id)])),
  });

  const chosen = instances.data?.find(({ id }) => id === instanceId);
  // An Instance that was just created can be missing until the list has been read again.
  const unlisted = instanceId !== undefined && instances.data !== undefined && !chosen;
  const missing =
    [organization, instances, domain].some((query) => query?.error instanceof NotFoundError) ||
    (unlisted && instances.isSuccess && !instances.isFetching) ||
    (domain?.data !== undefined && domain.data.instanceId !== instanceId);
  if (missing) {
    return <NotFoundPage />;
  }
  if (organization.data === undefined || instances.data === undefined || unlisted) {
    return (
      <main className="flex flex-col gap-4 p-6">
        <QueryState query={organization.data === undefined ? organization : instances} />
      </main>
    );
  }
  return (
    <ConsoleShell organization={organization.data} instances={instances.data} chosen={chosen}>
      <Outlet />
    </ConsoleShell>
  );
}
