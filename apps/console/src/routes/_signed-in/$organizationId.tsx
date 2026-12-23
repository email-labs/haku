/** An Organization's pages. What they show comes from the address alone, so two tabs can differ. */
import { OrganizationId } from "@haku/id";
import { NotFoundError } from "@haku/sdk/errors";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Navigate, Outlet, createFileRoute, useParams } from "@tanstack/react-router";

import { NotFoundPage } from "../../components/not-found-page";
import { QueryState } from "../../components/query-state";
import {
  domainQuery,
  instancesQuery,
  organizationQuery,
  useDeletion,
  useOpenOrganization,
} from "../../queries";
import { AddDomainProvider } from "../../shell/add-domain";
import { ConsoleShell } from "../../shell/console-shell";
import { FullStorageAlert } from "../../shell/full-storage-alert";

export const Route = createFileRoute("/_signed-in/$organizationId")({
  params: {
    parse: ({ organizationId }) => OrganizationId.is(organizationId) && { organizationId },
  },
  component: OrganizationLayout,
});

/**
 * Reads the Organization, Instance and Domain that the address names. They are read together, so
 * whichever is missing shows the same page. What this page deleted is left for the page before it.
 */
function OrganizationLayout() {
  const { organizationId } = Route.useParams();
  const { instanceId, domainId } = useParams({ strict: false });
  const organization = useQuery(organizationQuery(organizationId));
  useOpenOrganization(organizationId, organization.data !== undefined);
  const instances = useQuery(instancesQuery(organizationId));
  const [domain] = useQueries({
    queries: [domainId].flatMap((id) => (id === undefined ? [] : [domainQuery(id)])),
  });

  const chosen = instances.data?.find(({ id }) => id === instanceId);
  // An Instance created elsewhere is missing until the list is read again. Only a finished read
  // confirms that there is none: one that failed, or waits for a connection, says nothing.
  const unlisted = instanceId !== undefined && instances.data !== undefined && !chosen;
  const instanceDeletion = useDeletion(instanceId);
  const domainDeletion = useDeletion(instanceId, domainId);
  const instanceDeleted = unlisted && instanceDeletion !== undefined;
  const domainMissing = domain?.error instanceof NotFoundError;
  // It can be gone before the deletion is answered, or when that answer was lost.
  const domainDeleted =
    domainDeletion === "success" || (domainMissing && domainDeletion !== undefined);
  // It can also go with its Instance, whose own absence is what leads away. A deletion that failed
  // explains nothing by itself, except until the Instances have been read again after it.
  const rereading = instances.fetchStatus !== "idle";
  const goesWithInstance =
    domain?.data !== undefined &&
    (instanceDeleted ||
      instanceDeletion === "pending" ||
      (instanceDeletion === "error" && rereading));
  const missing =
    [organization, instances].some(({ error }) => error instanceof NotFoundError) ||
    (domainMissing && !domainDeleted && !goesWithInstance) ||
    (unlisted && !instanceDeleted && instances.isSuccess && instances.fetchStatus === "idle") ||
    (domain?.data !== undefined && domain.data.instanceId !== instanceId);
  if (missing) {
    return <NotFoundPage />;
  }
  if (
    organization.data === undefined ||
    instances.data === undefined ||
    (unlisted && !instanceDeleted)
  ) {
    return (
      <main className="flex flex-col gap-4 p-6">
        <QueryState query={organization.data === undefined ? organization : instances} />
      </main>
    );
  }
  return (
    // Another Organization starts with nothing being added, so an answer that comes late cannot
    // reach it.
    <AddDomainProvider
      key={organizationId}
      organizationId={organizationId}
      first={instances.data.length === 0}
    >
      <ConsoleShell organization={organization.data} instances={instances.data} chosen={chosen}>
        {chosen && <FullStorageAlert key={chosen.id} instance={chosen} />}
        {instanceDeleted ? (
          <Navigate to="/$organizationId" params={{ organizationId }} replace />
        ) : domainDeleted && chosen ? (
          <Navigate
            to="/$organizationId/$instanceId/domains"
            params={{ organizationId, instanceId: chosen.id }}
            replace
          />
        ) : (
          <Outlet />
        )}
      </ConsoleShell>
    </AddDomainProvider>
  );
}
