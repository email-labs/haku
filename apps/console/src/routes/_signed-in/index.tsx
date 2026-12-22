import { type DomainId, OrganizationId } from "@haku/id";
import { Button } from "@haku/ui/components/button";
import { PageHeader, PageHeaderTitle } from "@haku/ui/components/page-header";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { management } from "../../api";
import { QueryState } from "../../components/query-state";
import { RequiredRecords } from "../../components/required-records";
import { domainQuery, sessionQuery, useRecordChecks } from "../../queries";

export const Route = createFileRoute("/_signed-in/")({ component: HomePage });

/** The active Organization and the records of its first Domain. The resource pages will take its place. */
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
    <>
      <PageHeader>
        <PageHeaderTitle>{organization.data.name}</PageHeaderTitle>
      </PageHeader>
      <FirstDomain organizationId={organizationId} />
    </>
  );
}

function FirstDomain({ organizationId }: { organizationId: OrganizationId }) {
  const instances = useQuery({
    queryKey: ["first-instance", organizationId],
    queryFn: () => management().instances.list({ params: { organizationId }, query: { limit: 1 } }),
  });
  if (instances.data === undefined) {
    return <QueryState query={instances} />;
  }
  const [first] = instances.data.data;
  return first ? (
    <DomainRecords domainId={first.primaryDomain.id} />
  ) : (
    <Text>This organization has no domain yet.</Text>
  );
}

function DomainRecords({ domainId }: { domainId: DomainId }) {
  const domain = useQuery(domainQuery(domainId));
  const checks = useRecordChecks(domainId);
  if (domain.data === undefined) {
    return <QueryState query={domain} />;
  }
  return (
    <section className="flex w-full max-w-3xl flex-col gap-4">
      <Text variant="heading" level={2} size="sm" className="break-words">
        {domain.data.name}
      </Text>
      <Text variant="muted" size="xs">
        Publish these records at your DNS provider, then check them.
      </Text>
      <RequiredRecords domain={domain.data} checks={checks} />
      <Button
        className="self-start"
        focusableWhenDisabled
        disabled={checks.isPending}
        onClick={() => checks.mutate()}
      >
        Check records
      </Button>
    </section>
  );
}
