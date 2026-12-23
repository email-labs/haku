/** The confirmations before a Mail Account's password is replaced or the Mail Account is deleted. */
import { NotFoundError } from "@haku/sdk/errors";
import type { MailAccount } from "@haku/sdk/management";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haku/ui/components/alert-dialog";
import { Button } from "@haku/ui/components/button";
import { StatusMark } from "@haku/ui/components/status-mark";
import type { UseMutationResult } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useState } from "react";

import {
  OfflineError,
  isUnconfirmed,
  useDeleteMailAccount,
  useResetPassword,
} from "../mail-accounts";
import { WhatToTry } from "./what-to-try";

type FinalFocus = ComponentProps<typeof AlertDialogContent>["finalFocus"];

/** Asks before replacing a password, then hands the new one to `onReset`. */
export function ResetPasswordDialog({
  mailAccount,
  finalFocus,
  onClose,
  onReset,
}: {
  readonly mailAccount: MailAccount;
  readonly finalFocus: FinalFocus;
  readonly onClose: () => void;
  readonly onReset: (password: string) => void;
}) {
  return (
    <Confirmation
      title="Reset this password?"
      description={
        <>
          {mailAccount.address} gets a new password, which is shown once. The old one stops working
          at once, in every mail app that uses it.
        </>
      }
      action="Reset password"
      running="Resetting the password"
      mutation={useResetPassword(mailAccount, onReset)}
      unconfirmed={{
        title: "Haku did not confirm the new password",
        text: "The old password may already have stopped working. Reset it again to get one that works.",
      }}
      unchanged={{ title: "The password was not reset", text: "The old password still works." }}
      finalFocus={finalFocus}
      onClose={onClose}
    />
  );
}

/** Asks before deleting a Mail Account with its mail, then calls `onDeleted`. */
export function DeleteMailAccountDialog({
  mailAccount,
  finalFocus,
  onClose,
  onDeleted,
}: {
  readonly mailAccount: MailAccount;
  readonly finalFocus: FinalFocus;
  readonly onClose: () => void;
  readonly onDeleted: () => void;
}) {
  return (
    <Confirmation
      title="Delete this mail account?"
      description={
        <>
          {mailAccount.address} is deleted with all its mail, and stops receiving. This cannot be
          undone.
        </>
      }
      action="Delete mail account"
      running="Deleting the mail account"
      mutation={useDeleteMailAccount(mailAccount)}
      unconfirmed={{
        title: "Haku did not confirm the deletion",
        text: "The mail may already be gone. Delete the mail account again to finish: until then, its address can stay taken.",
      }}
      unchanged={{
        title: "The mail account was not deleted",
        text: "It still has its mail and receives more.",
      }}
      finalFocus={finalFocus}
      onClose={onClose}
      onDone={onDeleted}
    />
  );
}

type Outcome = { readonly title: string; readonly text: string };

/**
 * Asks before `mutation` runs. A failure is shown here, where the change can be repeated. It cannot
 * be closed while the change runs.
 */
function Confirmation<Output>({
  title,
  description,
  action,
  running,
  mutation,
  unconfirmed,
  unchanged,
  finalFocus,
  onClose,
  onDone,
}: {
  readonly title: string;
  readonly description: ReactNode;
  /** The label of the button that makes the change. */
  readonly action: string;
  readonly running: string;
  readonly mutation: Pick<UseMutationResult<Output, Error, void>, "mutate" | "isPending" | "error">;
  /** What to say when the change may have been made. */
  readonly unconfirmed: Outcome;
  /** What to say when it was not. */
  readonly unchanged: Outcome;
  readonly finalFocus: FinalFocus;
  readonly onClose: () => void;
  readonly onDone?: () => void;
}) {
  const { mutate, isPending: busy, error } = mutation;
  // Of any attempt: a later one that is refused says nothing about an earlier one.
  const [mayBeChanged, setMayBeChanged] = useState(false);
  // Leaving would lose the outcome, and with a reset the only sight of the password.
  useBlocker({ shouldBlockFn: () => true, disabled: !busy });
  const gone = error instanceof NotFoundError;
  const confirm = () =>
    mutate(undefined, {
      onError: (failure) => setMayBeChanged(mayBeChanged || isUnconfirmed(failure)),
      ...(onDone && { onSuccess: onDone }),
    });
  return (
    <AlertDialog open onOpenChange={() => !busy && onClose()}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <output className="empty:hidden">
          {busy && <StatusMark state="loading">{running}</StatusMark>}
        </output>
        {gone ? (
          <Alert variant="destructive">
            <AlertTitle>This mail account no longer exists</AlertTitle>
            <AlertDescription>It was deleted, or its deletion has not finished.</AlertDescription>
          </Alert>
        ) : (
          error !== null && (
            <Alert variant="destructive">
              <AlertTitle>{(isUnconfirmed(error) ? unconfirmed : unchanged).title}</AlertTitle>
              <AlertDescription>
                {error instanceof OfflineError &&
                  "Nothing was sent, because your browser is offline. "}
                {(mayBeChanged ? unconfirmed : unchanged).text}{" "}
                {error instanceof OfflineError ? (
                  "Try again once you are connected."
                ) : (
                  <WhatToTry />
                )}
              </AlertDescription>
            </Alert>
          )
        )}
        <AlertDialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {gone || mayBeChanged ? "Close" : "Cancel"}
          </Button>
          {!gone && (
            <Button variant="destructive" focusableWhenDisabled disabled={busy} onClick={confirm}>
              {action}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
