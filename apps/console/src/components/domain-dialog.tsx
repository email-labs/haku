/** The dialog that asks for a Domain's name, to add one or to link one. */
import { BadRequestError, ConflictError, InstanceIsDeletingError } from "@haku/sdk/errors";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import { StatusMark } from "@haku/ui/components/status-mark";
import { type UseMutationResult, useMutation } from "@tanstack/react-query";
import { type ReactNode, type SubmitEvent, useRef, useState } from "react";

import { domainInUse, domainNameMistake, isDomainName } from "../domain-name";
import { TextField } from "./text-field";
import { WhatToTry } from "./what-to-try";

/** What a refusal says about the name that was typed, if it is about that name. */
function mistakeBehind(error: Error | null) {
  if (error instanceof BadRequestError) {
    return domainNameMistake;
  }
  if (error instanceof ConflictError && !(error instanceof InstanceIsDeletingError)) {
    // The API names the Domain only when the same Instance already has it.
    return error.existingId === undefined
      ? domainInUse
      : "This domain is already on the Domains page. Enter another one.";
  }
  return undefined;
}

/** Says why the Domain was not added, when its name is not the reason. */
function NotAdded({ error }: { readonly error: Error }) {
  if (error instanceof InstanceIsDeletingError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>The domains here are being deleted</AlertTitle>
        <AlertDescription>
          No other domain can be linked to them. Finish deleting them in Settings, or add this
          domain by itself.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>Haku did not answer</AlertTitle>
      <AlertDescription>
        <WhatToTry />
      </AlertDescription>
    </Alert>
  );
}

/**
 * Asks for a name and gives it to `mutation`, which adds the Domain. A refused name is marked
 * beside its field. The dialog cannot be closed while the Domain is being added, and closes once
 * `showAdded` has opened the new Domain's page. If that fails, only opening the page is tried again.
 */
export function DomainDialog<Added>({
  open,
  onOpenChange,
  title,
  description,
  mutation,
  showAdded,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: ReactNode;
  readonly mutation: UseMutationResult<Added, Error, string>;
  readonly showAdded: (added: Added) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [malformed, setMalformed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { error, reset } = mutation;
  const opening = useMutation({
    mutationFn: showAdded,
    onSuccess: () => {
      change("");
      onOpenChange(false);
    },
  });
  const added = mutation.isSuccess;
  const busy = mutation.isPending || (added && !opening.isError);
  const mistake = malformed ? domainNameMistake : mistakeBehind(error);

  const change = (next: string) => {
    setName(next);
    setMalformed(false);
    reset();
    opening.reset();
  };
  const changeOpen = (next: boolean) => {
    if (!busy) {
      change("");
      onOpenChange(next);
    }
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (added) {
      opening.mutate(mutation.data);
      return;
    }
    input.current?.focus();
    const typed = name.trim();
    if (!isDomainName(typed)) {
      setMalformed(true);
      return;
    }
    mutation.mutate(typed, { onSuccess: (result) => opening.mutate(result) });
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent showCloseButton={false} initialFocus={input} className="sm:max-w-md">
        <form noValidate className="flex min-w-0 flex-col gap-6" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
          </DialogHeader>
          <TextField
            ref={input}
            label="Domain"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="example.com"
            readOnly={busy || added}
            value={name}
            error={mistake}
            onChange={change}
          />
          <output className="empty:hidden">
            {busy && (
              <StatusMark state="loading">
                <span className="min-w-0 wrap-anywhere">Looking up {name.trim()}</span>
              </StatusMark>
            )}
          </output>
          {error !== null && mistake === undefined && <NotAdded error={error} />}
          {opening.isError && (
            <Alert variant="warning">
              <AlertTitle className="wrap-anywhere">{name.trim()} was added</AlertTitle>
              <AlertDescription>
                Its page did not open. Try again, or find it in the console later.
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => changeOpen(false)}>
              {added ? "Close" : "Cancel"}
            </Button>
            <Button type="submit" disabled={busy}>
              {opening.isError ? "Open its page" : title}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
