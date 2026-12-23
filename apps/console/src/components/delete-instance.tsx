/** The confirmation for deleting an Instance, which the console names by its Primary Domain. */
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
import { useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";

import {
  NameRefusedError,
  NotStartedError,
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
 * Domain, when that is what the User asked to delete.
 */
export function DeleteInstanceDialog({
  instance,
  onlyDomain,
  finalFocus,
  onClose,
}: {
  readonly instance: Instance;
  readonly onlyDomain?: Domain;
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const deletion = useDeleteInstance(instance, onlyDomain?.id);
  const waiting = useIsChangingInstance(instance.id);
  // The list that says which Domain is primary. A name that was refused is not asked for again:
  // the one to type is only known once that list has been read since.
  const instances = useQuery(instancesQuery(instance.organizationId));
  const domains = useQuery({ ...domainsQuery(instance.id), enabled: onlyDomain !== undefined });
  const { dataUpdatedAt, isError, fetchStatus, refetch } = onlyDomain ? domains : instances;
  const unnamed =
    deletion.error instanceof NameRefusedError && dataUpdatedAt === deletion.error.readAt;
  const { name } = onlyDomain ?? instance.primaryDomain;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !deletion.isPending && onClose()}>
      <AlertDialogContent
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
        <AlertDialogConfirmField readOnly={deletion.isPending} />
        <Deleting name={name} busy={deletion.isPending} />
        {deletion.isError && <Unfinished error={deletion.error} name={name} />}
        {unnamed && (
          // Without a connection the read waits for one, which is no answer either.
          <QueryState query={{ isError: isError || fetchStatus === "paused", refetch }} />
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deletion.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={waiting || unnamed}
            onClick={(event) => {
              // It would close the dialog before Haku has answered.
              event.preventBaseUIHandler();
              deletion.mutate(name);
            }}
          >
            Delete everything
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
  if (error instanceof NotStartedError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Haku did not start deleting</AlertTitle>
        <AlertDescription>
          It could not check that {name} is still the only domain. <WhatToTry />
        </AlertDescription>
      </Alert>
    );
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
