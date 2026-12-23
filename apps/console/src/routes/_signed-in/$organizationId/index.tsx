/** An Organization's own address, which leads to one of its Instances. */
import { PageHeader, PageHeaderTitle } from "@haku/ui/components/page-header";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Navigate, createFileRoute } from "@tanstack/react-router";

import { instancesQuery } from "../../../queries";

export const Route = createFileRoute("/_signed-in/$organizationId/")({
  component: FirstInstance,
});

/** Leads to the Organization's first Instance. */
function FirstInstance() {
  const { organizationId } = Route.useParams();
  const { data: [first] = [] } = useQuery(instancesQuery(organizationId));
  return first ? (
    <Navigate
      to="/$organizationId/$instanceId"
      params={{ organizationId, instanceId: first.id }}
      replace
    />
  ) : (
    <>
      <PageHeader>
        <PageHeaderTitle>No domain</PageHeaderTitle>
      </PageHeader>
      <Text>This organization has no domain yet.</Text>
    </>
  );
}
