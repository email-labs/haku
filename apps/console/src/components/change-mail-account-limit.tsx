/** Changing the storage limit of one Mail Account, or returning it to its Instance's default. */
import { NotFoundError } from "@haku/sdk/errors";
import type { MailAccount } from "@haku/sdk/management";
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
import { type ComponentProps, type SubmitEvent, useEffect, useRef, useState } from "react";

import { type Limit, bytesOfLimit, limitMistake, limitOfBytes } from "../gigabytes";
import { OfflineError, isUnconfirmed, useChangeMailAccountLimit } from "../mail-accounts";
import { LimitField, useDefaultLimit } from "./limit-field";
import { MailAccountGone } from "./mail-account-gone";
import { WhatToTry } from "./what-to-try";

/**
 * Asks for the limit of `opened`. `listed` is the same Mail Account as the lists have it now, if they
 * do: a limit that was not edited follows it. The dialog stays open until the limit is changed or
 * the User closes it.
 */
export function ChangeMailAccountLimitDialog({
  opened,
  listed,
  finalFocus,
  onClose,
}: {
  readonly opened: MailAccount;
  readonly listed: MailAccount | undefined;
  readonly finalFocus: ComponentProps<typeof DialogContent>["finalFocus"];
  readonly onClose: () => void;
}) {
  // As last listed, for when it leaves the lists.
  const [mailAccount, setMailAccount] = useState(listed ?? opened);
  if (listed !== undefined && listed !== mailAccount) {
    setMailAccount(listed);
  }
  const [draft, setDraft] = useState<Limit>();
  const [checked, setChecked] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const {
    mutate,
    reset,
    isPending: busy,
    error,
    variables,
  } = useChangeMailAccountLimit(mailAccount);
  const theDefault = useDefaultLimit(mailAccount.instanceId);

  const stored = mailAccount.storageQuota.limitBytes;
  const value = draft ?? limitOfBytes(stored);
  const bytes = bytesOfLimit(value, stored);
  const changed = bytes !== stored;
  // One that says what is stored is no edit, or it would become one when others change the limit.
  if (draft && !changed) {
    setDraft(undefined);
  }

  // Nothing refused the limit, whose answer was lost, and the lists have it by now.
  const confirmed =
    (isUnconfirmed(error) || error instanceof OfflineError) &&
    variables === listed?.storageQuota.limitBytes;
  useEffect(() => {
    if (confirmed) {
      onClose();
    }
  }, [confirmed, onClose]);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || !changed) {
      return;
    }
    if (bytes === undefined) {
      setChecked(true);
      input.current?.focus();
      return;
    }
    mutate(bytes, { onSuccess: onClose });
  };
  const gone = error instanceof NotFoundError;
  return (
    <Dialog open disablePointerDismissal={busy} onOpenChange={() => !busy && onClose()}>
      <DialogContent showCloseButton={false} finalFocus={finalFocus} className="sm:max-w-md">
        <DialogHeader className="pr-0">
          <DialogTitle>Change storage limit</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            Mail that would take {mailAccount.address} over its limit is refused. Nothing is
            deleted.
          </DialogDescription>
        </DialogHeader>
        <form noValidate className="flex min-w-0 flex-col gap-4" onSubmit={submit}>
          {gone ? (
            <MailAccountGone />
          ) : (
            <LimitField
              {...theDefault}
              ref={input}
              label="Storage limit"
              readOnly={busy}
              error={
                checked && bytes === undefined
                  ? limitMistake(value, theDefault.switchLabel)
                  : undefined
              }
              value={value}
              onChange={(limit) => {
                setDraft(limit);
                setChecked(false);
                reset();
              }}
            />
          )}
          {error !== null && !gone && !confirmed && <Failure error={error} />}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {error === null ? "Cancel" : "Close"}
            </Button>
            {!gone && (
              <Button
                type="submit"
                className="aria-disabled:opacity-50"
                focusableWhenDisabled
                disabled={busy || !changed}
              >
                {busy ? "Saving limit" : "Save limit"}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Says what came of the limit that was sent, and what to do. */
function Failure({ error }: { readonly error: Error }) {
  if (error instanceof OfflineError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>The limit was not sent</AlertTitle>
        <AlertDescription>
          Nothing was sent, because your browser is offline. What you typed is still here. Try again
          once you are connected.
        </AlertDescription>
      </Alert>
    );
  }
  const unconfirmed = isUnconfirmed(error);
  return (
    <Alert variant="destructive">
      <AlertTitle>
        {unconfirmed ? "Haku did not confirm the new limit" : "Haku refused the new limit"}
      </AlertTitle>
      <AlertDescription>
        {unconfirmed && "It may already apply. "}
        What you typed is still here. <WhatToTry />
      </AlertDescription>
    </Alert>
  );
}
