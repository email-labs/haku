/** Creating a Mail Account: the form that asks for its address and its limit. */
import { mailAccountAddress } from "@haku/contract/mail-accounts";
import type { InstanceId } from "@haku/id";
import { BadRequestError, ConflictError, InstanceIsDeletingError } from "@haku/sdk/errors";
import type { Domain, MailAccount } from "@haku/sdk/management";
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
import { Field, FieldError, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { Schema } from "effect";
import { type ComponentProps, type SubmitEvent, useId, useRef, useState } from "react";

import { type Limit, bytesOfLimit, limitMistake } from "../gigabytes";
import {
  type NewMailAccount,
  type NewPassword,
  OfflineError,
  UnconfirmedCreationError,
  addressOf,
  hasAddress,
  mailAccountsQuery,
  useCreateMailAccount,
} from "../mail-accounts";
import { LimitField, useDefaultLimit } from "./limit-field";
import { WhatToTry } from "./what-to-try";

/** What the form asks for: the address in its two parts, and the limit as typed. */
type Answers = Pick<NewMailAccount, "localPart" | "domain"> & { readonly limit: Limit };

/** A mistake in the address, or in the limit, whose advice follows the default as it is now. */
type Mistake =
  | { readonly field: "localPart" | "domain"; readonly text: string }
  | { readonly field: "limit" };

const isAddress = Schema.is(mailAccountAddress);

const invalid: Mistake = {
  field: "localPart",
  text: "Enter only the part before the @, such as alex. Letters, digits, dots, hyphens and underscores work, without spaces.",
};

/** Another request may have created it meanwhile, so this does not say whose it is. */
const existsUnconfirmed = (address: string): Mistake => ({
  field: "localPart",
  text: `${address} exists, but the answer to this request was lost, so someone else may have created it. Its password cannot be shown. To get a new one, find it in the table and reset its password.`,
});

/**
 * The mistake that a failure is about, if it is about one. `unconfirmed` has the addresses that an
 * earlier request may have created.
 */
function mistakeBehind(
  error: Error,
  answers: Answers,
  unconfirmed: ReadonlySet<string>,
): Mistake | undefined {
  const address = addressOf(answers);
  if (error instanceof UnconfirmedCreationError) {
    return error.exists === true ? existsUnconfirmed(address) : undefined;
  }
  if (error instanceof BadRequestError) {
    return invalid;
  }
  if (!(error instanceof ConflictError) || error instanceof InstanceIsDeletingError) {
    return undefined;
  }
  // Only a taken address names what already has it. The other conflict is about the Domain.
  if (error.existingId === undefined) {
    return {
      field: "domain",
      text: `${answers.domain.name} is not verified any more. Check its records on the Domains page.`,
    };
  }
  return unconfirmed.has(address)
    ? existsUnconfirmed(address)
    : { field: "localPart", text: `${address} already exists. Enter another one.` };
}

/**
 * Asks for the address of a new Mail Account on one of `domains`, starting with `initialDomain`.
 * It stays open until the Mail Account is created or the User cancels.
 */
export function CreateMailAccountDialog({
  instanceId,
  domains,
  initialDomain,
  finalFocus,
  onCancel,
  onCreated,
}: {
  readonly instanceId: InstanceId;
  readonly domains: readonly Domain[];
  readonly initialDomain: Domain;
  readonly finalFocus: ComponentProps<typeof DialogContent>["finalFocus"];
  readonly onCancel: () => void;
  readonly onCreated: (password: NewPassword, created: MailAccount) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const limitInput = useRef<HTMLInputElement>(null);
  const addressField = useRef<HTMLDivElement>(null);
  const [answers, setAnswers] = useState<Answers>({
    localPart: "",
    domain: initialDomain,
    limit: { none: true, gigabytes: "" },
  });
  const [pointedOut, setPointedOut] = useState<Mistake>();
  const unconfirmed = useRef(new Set<string>());
  const create = useCreateMailAccount(instanceId, onCreated);
  const { isPending: busy, error } = create;
  const address = addressOf(answers);
  const theDefault = useDefaultLimit(instanceId);
  // Read again after a lost answer, because it can still confirm the Mail Account.
  const { data: found } = useQuery({
    ...mailAccountsQuery(instanceId, { prefix: address, cursor: undefined }),
    enabled: error instanceof UnconfirmedCreationError,
  });
  const appeared =
    error instanceof UnconfirmedCreationError && found !== undefined && hasAddress(found, address);
  const mistake = pointedOut ?? (appeared ? existsUnconfirmed(address) : undefined);
  // The password arrives with the answer, so leaving before it would lose it.
  useBlocker({ shouldBlockFn: () => true, disabled: !busy });

  const change = (answer: Partial<Answers>) => {
    setAnswers({ ...answers, ...answer });
    setPointedOut(undefined);
    create.reset();
  };
  const pointOut = (next: Mistake | undefined) => {
    setPointedOut(next);
    if (next?.field === "localPart") {
      input.current?.focus();
    }
    if (next?.field === "limit") {
      limitInput.current?.focus();
    }
  };
  const submit = () => {
    if (busy) {
      return;
    }
    if (!isAddress(address)) {
      create.reset();
      pointOut(invalid);
      return;
    }
    const storageLimitBytes = bytesOfLimit(answers.limit, null);
    if (storageLimitBytes === undefined) {
      create.reset();
      pointOut({ field: "limit" });
      return;
    }
    setPointedOut(undefined);
    const { localPart, domain } = answers;
    create.mutate(
      { localPart, domain, storageLimitBytes },
      {
        onError: (failure) => {
          if (failure instanceof UnconfirmedCreationError) {
            unconfirmed.current.add(address);
          }
          pointOut(mistakeBehind(failure, answers, unconfirmed.current));
        },
      },
    );
  };

  const errorId = `${id}-error`;
  const marks = (field: Mistake["field"]) => ({
    "aria-invalid": mistake?.field === field,
    "aria-describedby": mistake?.field === field ? errorId : undefined,
  });
  return (
    <Dialog open disablePointerDismissal={busy} onOpenChange={() => !busy && onCancel()}>
      <DialogContent showCloseButton={false} finalFocus={finalFocus} className="sm:max-w-md">
        <DialogHeader className="pr-0">
          <DialogTitle>Create mail account</DialogTitle>
          <DialogDescription>Haku generates its password and shows it once.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            submit();
          }}
        >
          <div ref={addressField}>
            <Field data-invalid={mistake !== undefined && mistake.field !== "limit"}>
              <FieldLabel htmlFor={id}>Address</FieldLabel>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  {...marks("localPart")}
                  ref={input}
                  id={id}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="alex"
                  readOnly={busy}
                  value={answers.localPart}
                  className="min-w-0 flex-1"
                  onChange={(event) => change({ localPart: event.target.value })}
                />
                <Select
                  value={answers.domain}
                  readOnly={busy}
                  isItemEqualToValue={(one, other) => one.id === other.id}
                  onValueChange={(domain) => domain !== null && change({ domain })}
                >
                  <SelectTrigger
                    {...marks("domain")}
                    aria-label="Domain"
                    className="w-full min-w-0 sm:w-1/2"
                  >
                    <SelectValue className="min-w-0">
                      {({ name }: Domain) => <span className="truncate">@{name}</span>}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent container={addressField}>
                    {domains.map((domain) => (
                      <SelectItem key={domain.id} value={domain}>
                        {domain.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <FieldError id={errorId}>
                {mistake?.field === "limit" ? undefined : mistake?.text}
              </FieldError>
            </Field>
          </div>
          <LimitField
            {...theDefault}
            ref={limitInput}
            label="Storage limit"
            readOnly={busy}
            error={
              mistake?.field === "limit"
                ? limitMistake(answers.limit, theDefault.switchLabel)
                : undefined
            }
            value={answers.limit}
            onChange={(limit) => change({ limit })}
          />
          {error !== null && mistake === undefined && <Failure error={error} address={address} />}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" focusableWhenDisabled disabled={busy}>
              Create mail account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Says why there is no Mail Account to show when neither field is to blame, and what to do. */
function Failure({ error, address }: { readonly error: Error; readonly address: string }) {
  if (error instanceof OfflineError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>The mail account could not be created</AlertTitle>
        <AlertDescription>
          Nothing was sent, because your browser is offline. What you typed is still here. Try again
          once you are connected.
        </AlertDescription>
      </Alert>
    );
  }
  if (error instanceof InstanceIsDeletingError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>The domains here are being deleted</AlertTitle>
        <AlertDescription>
          No mail account can be created on them. Finish deleting them in Settings.
        </AlertDescription>
      </Alert>
    );
  }
  const unconfirmed = error instanceof UnconfirmedCreationError;
  return (
    <Alert variant="destructive">
      <AlertTitle>
        {unconfirmed
          ? "Haku did not confirm the mail account"
          : "The mail account could not be created"}
      </AlertTitle>
      <AlertDescription>
        {unconfirmed &&
          (error.exists === undefined
            ? `${address} may exist by now. `
            : `${address} does not exist so far. `)}
        What you typed is still here. <WhatToTry />
      </AlertDescription>
    </Alert>
  );
}
