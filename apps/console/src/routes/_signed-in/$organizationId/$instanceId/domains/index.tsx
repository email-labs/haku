/** The Domains page. */
import type { Domain } from "@haku/sdk/management";
import { Badge } from "@haku/ui/components/badge";
import { Glyph } from "@haku/ui/components/glyph";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";

import { DomainStatus } from "../../../../../components/domain-status";
import { PageHeading } from "../../../../../components/page-heading";
import { QueryState } from "../../../../../components/query-state";
import { domainsQuery } from "../../../../../queries";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/domains/")({
  head: () => ({ meta: [{ title: "Domains | Haku console" }] }),
  component: DomainsPage,
});

/** The chosen Instance's Domains, with the linked ones beneath the Primary Domain. */
function DomainsPage() {
  const { instanceId } = Route.useParams();
  const domains = useQuery(domainsQuery(instanceId));
  return (
    <>
      <PageHeading
        icon="globe"
        title="Domains"
        detail={<Text variant="caption">Each with the DNS records it needs.</Text>}
      />
      {domains.data === undefined ? (
        <QueryState query={domains} />
      ) : (
        <Ledger aria-label="Domains" columns="1fr 10rem 6rem 1ch" narrowColumns="1fr 1ch">
          <LedgerHeader>
            <span>Domain</span>
            <span>Status</span>
            <span>Records</span>
            <span />
          </LedgerHeader>
          {[...domains.data]
            .sort((one, other) => Number(other.isPrimary) - Number(one.isPrimary))
            .map((domain) => (
              <DomainRow key={domain.id} domain={domain} />
            ))}
        </Ledger>
      )}
    </>
  );
}

/** One Domain. All of its row opens the Domain's page. */
function DomainRow({ domain }: { readonly domain: Domain }) {
  const { organizationId } = Route.useParams();
  const { id, instanceId, name, status, isPrimary, requiredRecords } = domain;
  const passing = requiredRecords.filter(({ check }) => check?.result === "passes").length;
  const records = `${passing} of ${requiredRecords.length}`;
  return (
    <LedgerRow className="relative">
      <LedgerCell className="whitespace-normal">
        <div className="flex min-w-0 items-center gap-2">
          {!isPrimary && (
            <Text variant="caption" render={<span aria-hidden />}>
              └
            </Text>
          )}
          <Text tone="foreground" size="sm" render={<span />} className="wrap-anywhere">
            <Link
              to="/$organizationId/$instanceId/domains/$domainId"
              params={{ organizationId, instanceId, domainId: id }}
              className="outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid"
            >
              {name}
            </Link>
          </Text>
          {isPrimary ? (
            <Badge variant="outline">Primary</Badge>
          ) : (
            <Text variant="caption" render={<span />}>
              Linked
            </Text>
          )}
        </div>
        <div className="ledger-narrow-only">
          <div className="flex flex-col gap-0.5 pt-1">
            <DomainStatus status={status} />
            <Text variant="caption" numeric>
              {records} records pass
            </Text>
          </div>
        </div>
      </LedgerCell>
      <LedgerCell className="ledger-wide-only">
        <DomainStatus status={status} />
      </LedgerCell>
      <LedgerCell className="ledger-wide-only">
        <Text size="xs" tone="muted" numeric render={<span />}>
          {records} pass
        </Text>
      </LedgerCell>
      <Text tone="muted" render={<span />}>
        <Glyph name="caret-right" />
      </Text>
    </LedgerRow>
  );
}
