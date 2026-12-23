/** The page of one Domain. */
import { DomainId } from "@haku/id";
import { Badge } from "@haku/ui/components/badge";
import { Button } from "@haku/ui/components/button";
import { Glyph } from "@haku/ui/components/glyph";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { DeleteDomain } from "../../../../../components/delete-domain";
import { PageHeading } from "../../../../../components/page-heading";
import { QueryState } from "../../../../../components/query-state";
import { RequiredRecords } from "../../../../../components/required-records";
import { domainQuery, useRecordChecks } from "../../../../../queries";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/domains/$domainId")({
  params: { parse: ({ domainId }) => DomainId.is(domainId) && { domainId } },
  head: () => ({ meta: [{ title: "Domain | Haku console" }] }),
  component: function DomainPage() {
    const { domainId } = Route.useParams();
    // Another Domain starts with checks of its own.
    return <DomainRecords key={domainId} domainId={domainId} />;
  },
});

/** A Domain's Required Records, checked when the page opens and whenever the User asks. */
function DomainRecords({ domainId }: { readonly domainId: DomainId }) {
  const { organizationId, instanceId } = Route.useParams();
  const domain = useQuery(domainQuery(domainId));
  const checks = useRecordChecks(domainId);
  const { mutate: check } = checks;
  const loaded = domain.data !== undefined;
  // After the stored results have arrived, because starting the checks cancels reading them.
  useEffect(() => {
    if (loaded) {
      check();
    }
  }, [loaded, check]);

  if (domain.data === undefined) {
    return <QueryState query={domain} />;
  }
  const { name, isPrimary } = domain.data;
  return (
    <>
      <PageHeading
        icon="globe"
        title={name}
        detail={
          <Text variant="caption" render={<div />} className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Glyph name="caret-left" />
              <Link
                to="/$organizationId/$instanceId/domains"
                params={{ organizationId, instanceId }}
                className="link"
              >
                Domains
              </Link>
            </span>
            {isPrimary && <Badge variant="outline">Primary</Badge>}
          </Text>
        }
        actions={
          <>
            <Button
              variant="outline"
              focusableWhenDisabled
              disabled={checks.isPending}
              onClick={() => check()}
            >
              Check now
            </Button>
            <DeleteDomain domain={domain.data} organizationId={organizationId} />
          </>
        }
      />
      <section className="flex flex-col gap-4">
        <Text variant="heading" level={2}>
          Required records
        </Text>
        <Text variant="muted" size="xs">
          Publish these records at your DNS provider, then check them.
        </Text>
        <RequiredRecords domain={domain.data} checks={checks} />
      </section>
    </>
  );
}
