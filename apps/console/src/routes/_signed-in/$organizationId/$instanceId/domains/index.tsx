/** The Domains page. */
import type { InstanceId } from "@haku/id";
import type { Domain } from "@haku/sdk/management";
import { Badge } from "@haku/ui/components/badge";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { DomainDialog } from "../../../../../components/domain-dialog";
import { DomainStatus } from "../../../../../components/domain-status";
import { PageHeading } from "../../../../../components/page-heading";
import { QueryState } from "../../../../../components/query-state";
import {
  domainsQuery,
  useIsChangingInstance,
  useLinkDomain,
  useMakePrimary,
} from "../../../../../queries";
import { useAddDomainDialog } from "../../../../../shell/add-domain";
import { usePageAction } from "../../../../../shell/page-actions";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/domains/")({
  head: () => ({ meta: [{ title: "Domains | Haku console" }] }),
  component: function DomainsPage() {
    const { instanceId } = Route.useParams();
    // Another Instance starts without the dialog and the change of this one.
    return <Domains key={instanceId} />;
  },
});

/** The chosen Instance's Domains, with the linked ones beneath the Primary Domain. */
function Domains() {
  const { instanceId } = Route.useParams();
  const domains = useQuery(domainsQuery(instanceId));
  const addDomain = useAddDomainDialog();
  const primary = domains.data?.find(({ isPrimary }) => isPrimary);
  const [linking, setLinking] = useState(false);
  usePageAction("Link domain", {
    start: primary && (() => setLinking(true)),
    loading: domains.fetchStatus === "fetching",
  });
  return (
    <>
      <PageHeading
        icon="globe"
        title="Domains"
        detail={<Text variant="caption">Each with the DNS records it needs.</Text>}
        actions={
          <>
            {primary && <LinkDomain primary={primary} open={linking} onOpenChange={setLinking} />}
            <Button onClick={addDomain.open}>
              <Glyph name="plus" data-icon="inline-start" />
              Add a domain
            </Button>
          </>
        }
      />
      {domains.data === undefined ? (
        <QueryState query={domains} />
      ) : (
        <DomainList instanceId={instanceId} domains={domains.data} />
      )}
    </>
  );
}

/** Lists an Instance's Domains, of which one at a time can be made primary. */
function DomainList({
  instanceId,
  domains,
}: {
  readonly instanceId: InstanceId;
  readonly domains: readonly Domain[];
}) {
  const makePrimary = useMakePrimary(instanceId);
  const { isError, reset, variables } = makePrimary;
  const confirmed = domains.some(({ id, isPrimary }) => isPrimary && id === variables);
  // The answer was lost, but the list confirms it. Forgotten, so it cannot show again later.
  useEffect(() => {
    if (isError && confirmed) {
      reset();
    }
  }, [isError, confirmed, reset]);
  return (
    <Ledger aria-label="Domains" columns="1fr 10rem 6rem 1ch" narrowColumns="1fr 1ch">
      <LedgerHeader>
        <span>Domain</span>
        <span>Status</span>
        <span>Records</span>
        <span />
      </LedgerHeader>
      {[...domains]
        .sort((one, other) => Number(other.isPrimary) - Number(one.isPrimary))
        .map((domain) => (
          <DomainRow key={domain.id} domain={domain} makePrimary={makePrimary} />
        ))}
    </Ledger>
  );
}

/** Links another Domain to the chosen Instance, which the console names by its Primary Domain. */
function LinkDomain({
  primary,
  open,
  onOpenChange,
}: {
  readonly primary: Domain;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { organizationId } = Route.useParams();
  const navigate = Route.useNavigate();
  const mutation = useLinkDomain(primary.instanceId);
  return (
    <>
      <Button variant="outline" onClick={() => onOpenChange(true)}>
        Link domain
      </Button>
      <DomainDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Link domain"
        description={`It will share storage with ${primary.name}, and the mail accounts of both are managed together. To create a separate environment, add a domain instead.`}
        mutation={mutation}
        showAdded={({ id, instanceId }) =>
          navigate({
            to: "/$organizationId/$instanceId/domains/$domainId",
            params: { organizationId, instanceId, domainId: id },
          })
        }
      />
    </>
  );
}

/** One Domain. All of its row but the button opens the Domain's page. */
function DomainRow({
  domain,
  makePrimary,
}: {
  readonly domain: Domain;
  /** Shared by the rows, so that it is about the Domain in its `variables`. */
  readonly makePrimary: ReturnType<typeof useMakePrimary>;
}) {
  const { organizationId } = Route.useParams();
  const { id, instanceId, name, status, isPrimary, requiredRecords } = domain;
  const passing = requiredRecords.filter(({ check }) => check?.result === "passes").length;
  const records = `${passing} of ${requiredRecords.length}`;
  const asked = makePrimary.variables === id;
  const action = asked && makePrimary.isPending ? "Making primary" : "Make primary";
  const waiting = useIsChangingInstance(instanceId);
  const link = useRef<HTMLAnchorElement>(null);
  // The button goes once the Domain is primary, and would take the focus with it.
  const keepFocus = useCallback(
    (button: HTMLElement | null) => () => {
      if (button !== null && document.activeElement === button) {
        link.current?.focus();
      }
    },
    [],
  );
  return (
    <LedgerRow className="relative">
      <LedgerCell className="whitespace-normal">
        <div className="flex min-w-0 items-baseline gap-2">
          {!isPrimary && (
            <Text variant="caption" render={<span aria-hidden />}>
              └
            </Text>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Text tone="foreground" size="sm" render={<span />} className="wrap-anywhere">
              <Link
                ref={link}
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
              <>
                <Text variant="caption" render={<span />}>
                  Linked
                </Text>
                <Button
                  ref={keepFocus}
                  variant="outline"
                  aria-label={`${action}: ${name}`}
                  // Above the link, which covers the row.
                  className="relative z-1 aria-disabled:opacity-50"
                  focusableWhenDisabled
                  disabled={waiting}
                  onClick={() => makePrimary.mutate(id)}
                >
                  {action}
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="ledger-narrow-only">
          <div className="flex flex-col gap-0.5 pt-1">
            <DomainStatus status={status} />
            <Text variant="caption" numeric>
              {records} records pass
            </Text>
          </div>
        </div>
        {asked && makePrimary.isError && !isPrimary && (
          <FieldError>
            Haku did not confirm that {name} is primary. Check your connection, then try again.
          </FieldError>
        )}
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
