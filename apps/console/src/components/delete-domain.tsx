/** Deleting one Domain, and what stands in the way of that. */
import {
  DomainHasMailAccountsError,
  DomainIsLastError,
  DomainIsPrimaryError,
} from "@haku/sdk/errors";
import type { Domain, Instance } from "@haku/sdk/management";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haku/ui/components/alert-dialog";
import { Button, buttonVariants } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type RefObject, useRef, useState } from "react";

import {
  domainsQuery,
  instancesQuery,
  useDeleteDomain,
  useIsChangingInstance,
  useMakePrimary,
} from "../queries";
import { DeleteInstanceDialog, DomainsChanged } from "./delete-instance";
import { Deleting } from "./deleting";
import { WhatToTry } from "./what-to-try";

/** Why a Domain cannot be deleted by itself. */
type Obstacle = "last" | "primary" | "mail accounts";

/** What the API's refusal says about the Domain, if it was one. */
function obstacleBehind(error: Error | null): Obstacle | undefined {
  if (error instanceof DomainIsLastError) {
    return "last";
  }
  if (error instanceof DomainIsPrimaryError) {
    return "primary";
  }
  return error instanceof DomainHasMailAccountsError ? "mail accounts" : undefined;
}

/** What the Instance's Domains say about one of them. */
function obstacleAmong(domains: readonly Domain[], id: Domain["id"]): Obstacle | undefined {
  if (domains.find((domain) => domain.id === id)?.isPrimary !== true) {
    return undefined;
  }
  return domains.length === 1 ? "last" : "primary";
}

/** The button that deletes a Domain, with the dialog that confirms it or says what to do first. */
export function DeleteDomain({
  domain,
  organizationId,
}: {
  readonly domain: Domain;
  readonly organizationId: Instance["organizationId"];
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // Read with the page, so that the dialog opens on what they say about this one.
  useQuery(domainsQuery(domain.instanceId));
  return (
    <>
      <Button ref={button} variant="destructive" onClick={() => setOpen(true)}>
        Delete domain
      </Button>
      {open && (
        <DeleteDomainDialog
          domain={domain}
          organizationId={organizationId}
          finalFocus={button}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function DeleteDomainDialog({
  domain,
  organizationId,
  finalFocus,
  onClose,
}: {
  readonly domain: Domain;
  readonly organizationId: Instance["organizationId"];
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const { data: instances } = useQuery(instancesQuery(organizationId));
  const domains = useQuery(domainsQuery(domain.instanceId));
  const deletion = useDeleteDomain(domain);
  const makePrimary = useMakePrimary(domain.instanceId);
  const instance = instances?.find(({ id }) => id === domain.instanceId);
  // Kept here, because the dialog that was refused gives way to the next step.
  const [refusedAsLast, setRefusedAsLast] = useState(false);
  const domainsChanged = refusedAsLast && !makePrimary.isSuccess;

  const refusal = obstacleBehind(deletion.error);
  // What the API refused holds until the Domains have been read again: then they say so themselves.
  const reread = domains.dataUpdatedAt > deletion.submittedAt;
  const obstacle =
    refusal === "mail accounts" || (refusal !== undefined && !reread)
      ? refusal
      : obstacleAmong(domains.data ?? [], domain.id);

  if (obstacle === "last" && instance) {
    return (
      <DeleteInstanceDialog
        instance={instance}
        onlyDomain={domain}
        finalFocus={finalFocus}
        onDomainsChanged={() => setRefusedAsLast(true)}
        onClose={onClose}
      />
    );
  }
  const busy = deletion.isPending || makePrimary.isPending;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent
        // Another step starts with the focus on its own first button.
        key={obstacle}
        finalFocus={finalFocus}
        className="max-h-svh overflow-y-auto wrap-anywhere sm:max-w-md"
      >
        {obstacle === "primary" ? (
          <PrimaryFirst
            domain={domain}
            others={(domains.data ?? []).filter(({ id }) => id !== domain.id)}
            makePrimary={makePrimary}
            domainsChanged={domainsChanged}
          />
        ) : obstacle === "mail accounts" ? (
          <MailAccountsFirst domain={domain} organizationId={organizationId} />
        ) : (
          <Confirm domain={domain} deletion={deletion} domainsChanged={domainsChanged} />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Confirm({
  domain: { name, instanceId },
  deletion,
  domainsChanged,
}: {
  readonly domain: Domain;
  readonly deletion: ReturnType<typeof useDeleteDomain>;
  readonly domainsChanged: boolean;
}) {
  const waiting = useIsChangingInstance(instanceId);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
        <AlertDialogDescription>
          It stops receiving mail. To use it again, you add it and verify it again.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {domainsChanged && <DomainsChanged />}
      <Deleting name={name} busy={deletion.isPending} />
      {deletion.isError && (
        <Alert variant="destructive">
          <AlertTitle>Haku did not confirm that {name} is deleted</AlertTitle>
          <AlertDescription>
            <WhatToTry />
          </AlertDescription>
        </Alert>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={deletion.isPending}>Cancel</AlertDialogCancel>
        <AlertDialogAction
          disabled={waiting}
          onClick={(event) => {
            // It would close the dialog before Haku has answered.
            event.preventBaseUIHandler();
            deletion.mutate();
          }}
        >
          Delete domain
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

function MailAccountsFirst({
  domain: { name, instanceId },
  organizationId,
}: {
  readonly domain: Domain;
  readonly organizationId: Instance["organizationId"];
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{name} has mail accounts</AlertDialogTitle>
        <AlertDialogDescription>
          Delete every mail account with an address at {name} first. Then you can delete the domain.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Close</AlertDialogCancel>
        <Link
          to="/$organizationId/$instanceId/mail-accounts"
          params={{ organizationId, instanceId }}
          className={buttonVariants()}
        >
          Open mail accounts
        </Link>
      </AlertDialogFooter>
    </>
  );
}

/** Offers the Domains that can take over as primary. Once one has, the deletion is confirmed. */
function PrimaryFirst({
  domain,
  others,
  makePrimary,
  domainsChanged,
}: {
  readonly domain: Domain;
  readonly others: readonly Domain[];
  readonly makePrimary: ReturnType<typeof useMakePrimary>;
  readonly domainsChanged: boolean;
}) {
  const waiting = useIsChangingInstance(domain.instanceId);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{domain.name} is the primary domain</AlertDialogTitle>
        <AlertDialogDescription>
          Make another one primary first. Then you can delete this one.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {domainsChanged && <DomainsChanged />}
      <ul className="flex max-h-64 flex-col gap-3 overflow-y-auto">
        {others.map(({ id, name }) => {
          const asked = makePrimary.variables === id;
          const action = asked && makePrimary.isPending ? "Making primary" : "Make primary";
          return (
            <li key={id} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-3">
                <Text tone="foreground" size="xs" render={<span />} className="min-w-0">
                  {name}
                </Text>
                <Button
                  variant="outline"
                  aria-label={`${action}: ${name}`}
                  className="aria-disabled:opacity-50"
                  focusableWhenDisabled
                  disabled={waiting}
                  onClick={() => makePrimary.mutate(id)}
                >
                  {action}
                </Button>
              </div>
              {asked && makePrimary.isError && (
                <FieldError>
                  Haku did not confirm that {name} is primary. Check your connection, then try
                  again.
                </FieldError>
              )}
            </li>
          );
        })}
      </ul>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={makePrimary.isPending}>Cancel</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  );
}
