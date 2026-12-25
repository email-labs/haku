/** The confirmation for deleting an Instance, which the console names by its Primary Domain. */
import { InstanceDomainsChangedError } from "@haku/sdk/errors";
import type { Domain, Instance } from "@haku/sdk/management";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogConfirmField,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haku/ui/components/alert-dialog";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { useState, type RefObject } from "react";

import {
  NameRefusedError,
  domainsQuery,
  instancesQuery,
  useDeleteInstance,
  useIsChangingInstance,
} from "../queries";
import { Deleting } from "./deleting";
import { QueryState } from "./query-state";
import { WhatToTry } from "./what-to-try";

/**
 * Asks for the Primary Domain's name, then deletes the Instance. It stays open until Haku confirms
 * that, and the Organization's pages leave the Instance by themselves. `onlyDomain` is the last
 * Domain, when that is what the User asked to delete. `onDomainsChanged` hears that the Domains
 * were no longer the ones shown here, before they are read again.
 */
export function DeleteInstanceDialog({
  instance,
  onlyDomain,
  finalFocus,
  onDomainsChanged,
  onClose,
}: {
  readonly instance: Instance;
  readonly onlyDomain?: Domain;
  readonly onDomainsChanged?: () => void;
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const deletion = useDeleteInstance(instance);
  const [refusals, setRefusals] = useState(0);
  const waiting = useIsChangingInstance(instance.id);
  // The list that says which Domain is primary. A name that was refused is not asked for again:
  // the one to type is only known once that list has been read since.
  const instances = useQuery(instancesQuery(instance.organizationId));
  const unnamed =
    deletion.error instanceof NameRefusedError && instances.dataUpdatedAt === deletion.error.readAt;
  const domains = useQuery(domainsQuery(instance.id));
  // Domains that were refused are not shown again either, until they have been read since.
  const outdated =
    deletion.error instanceof InstanceDomainsChangedError &&
    domains.dataUpdatedAt <= deletion.submittedAt;
  const shown = outdated ? undefined : onlyDomain ? [onlyDomain] : domains.data;
  const unread = unnamed ? instances : shown === undefined ? domains : undefined;
  const { name } = onlyDomain ?? instance.primaryDomain;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !deletion.isPending && onClose()}>
      <AlertDialogContent
        // The typed name confirmed the Domains that were refused, so it starts empty for the new ones.
        key={refusals}
        {...(!unnamed && { confirmText: name })}
        finalFocus={finalFocus}
        className="max-h-svh overflow-y-auto wrap-anywhere sm:max-w-md"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {unnamed ? "Delete everything?" : `Delete ${name} and everything in it?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {onlyDomain &&
              !unnamed &&
              "It has no other domain beside it, so everything goes with it. "}
            This deletes its domains, its mail accounts and all of their mail. It cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!onlyDomain && shown && (
          <ul aria-label="Domains to delete" className="flex flex-col gap-1">
            {shown.map((domain) => (
              <Text key={domain.id} tone="foreground" size="xs" render={<li />}>
                {domain.name}
              </Text>
            ))}
          </ul>
        )}
        <AlertDialogConfirmField readOnly={deletion.isPending} />
        <Deleting name={name} busy={deletion.isPending} />
        {deletion.isError && <Unfinished error={deletion.error} name={name} />}
        {unread && (
          <QueryState
            query={{
              // Without a connection the read waits for one, which is no answer either.
              isError: unread.isError || unread.fetchStatus === "paused",
              refetch: unread.refetch,
            }}
          />
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deletion.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={waiting || unread !== undefined}
            onClick={(event) => {
              // It would close the dialog before Haku has answered.
              event.preventBaseUIHandler();
              if (shown === undefined) {
                return;
              }
              deletion.mutate(
                { name, domains: shown },
                {
                  onError: (error) => {
                    if (error instanceof InstanceDomainsChangedError) {
                      setRefusals((count) => count + 1);
                      onDomainsChanged?.();
                    }
                  },
                },
              );
            }}
          >
            Delete everything
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Says that a deletion was refused, because the Domains were not the ones that the User was shown. */
export function DomainsChanged() {
  return (
    <Alert variant="destructive">
      <AlertTitle>The domains have changed</AlertTitle>
      <AlertDescription>
        Haku refused this attempt, and it deleted nothing. Check the domains as they are now, then
        confirm again.
      </AlertDescription>
    </Alert>
  );
}

/** Says what became of an attempt that did not succeed. An earlier one can have deleted a part. */
function Unfinished({ error, name }: { readonly error: Error; readonly name: string }) {
  if (error instanceof NameRefusedError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Haku refused this attempt</AlertTitle>
        <AlertDescription>
          Another domain has become the primary one. Confirm with the name of that one.
        </AlertDescription>
      </Alert>
    );
  }
  if (error instanceof InstanceDomainsChangedError) {
    return <DomainsChanged />;
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>Haku did not confirm that {name} is deleted</AlertTitle>
      <AlertDescription>
        Part of it may be gone already. Delete it again to finish. <WhatToTry />
      </AlertDescription>
    </Alert>
  );
}
