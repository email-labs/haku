/** An Organization's own address, which leads to one of its Instances. */
import { Button } from "@haku/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@haku/ui/components/empty";
import { PageHeaderTitle } from "@haku/ui/components/page-header";
import { AsciiBackground } from "@haku/ui/lib/ascii/background";
import { useQuery } from "@tanstack/react-query";
import { Navigate, createFileRoute } from "@tanstack/react-router";

import { instancesQuery } from "../../../queries";
import { useAddDomainDialog } from "../../../shell/add-domain";

export const Route = createFileRoute("/_signed-in/$organizationId/")({
  component: FirstInstance,
});

/** Leads to the Organization's first Instance, or asks for a domain when it has none. */
function FirstInstance() {
  const { organizationId } = Route.useParams();
  const { data: [first] = [] } = useQuery(instancesQuery(organizationId));
  const { isOpen: adding } = useAddDomainDialog();
  // A domain added here opens its own page, which leading to its Instance would replace.
  return first && !adding ? (
    <Navigate
      to="/$organizationId/$instanceId"
      params={{ organizationId, instanceId: first.id }}
      replace
    />
  ) : (
    <NoDomain />
  );
}

/** Asks for the Organization's first domain, without which no page has anything to show. */
function NoDomain() {
  const addDomain = useAddDomainDialog();
  return (
    <Empty className="relative isolate min-h-108 border">
      <AsciiBackground />
      <EmptyHeader>
        <PageHeaderTitle>Add your first domain</PageHeaderTitle>
        <EmptyDescription>
          Everything in this organization starts with a domain that is yours.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={addDomain.open}>Add a domain</Button>
      </EmptyContent>
    </Empty>
  );
}
