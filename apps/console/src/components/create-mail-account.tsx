/** Creating a Mail Account: the form that asks for its address. */
import { mailAccountAddress } from "@haku/contract/mail-accounts";
import type { InstanceId } from "@haku/id";
import { BadRequestError, ConflictError, ServerError, UnavailableError } from "@haku/sdk/errors";
import type { Domain } from "@haku/sdk/management";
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
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { Schema } from "effect";
import { type RefObject, type SubmitEvent, useId, useRef, useState } from "react";

import { management } from "../api";
import { mailHostnameOf } from "../mail-hostname";
import { mailAccountsQuery, useChange } from "../queries";
import type { NewPassword } from "./password-dialog";
import { WhatToTry } from "./what-to-try";

/** What the form asks for: the part before the @, and the Domain after it. */
type Answers = { readonly localPart: string; readonly domain: Domain };

/** A mistake in one of the two fields. */
type Mistake = { readonly field: "localPart" | "domain"; readonly text: string };

const isAddress = Schema.is(mailAccountAddress);

const addressOf = ({ localPart, domain }: Answers) => `${localPart.trim()}@${domain.name}`;

const invalid: Mistake = {
  field: "localPart",
  text: "Enter only the part before the @, such as alex. Letters, digits, dots, hyphens and underscores work, without spaces.",
};

/** No usable answer came, so the API may or may not have created the Mail Account. */
class UnconfirmedError extends Error {
  override readonly name = "UnconfirmedError";
  /** Whether the address exists now, or undefined when that could not be read either. */
  readonly exists: boolean | undefined;
  constructor(exists: boolean | undefined, cause: Error) {
    super("The creation of the Mail Account was not confirmed", { cause });
    this.exists = exists;
  }
}

/** Reads whether an Instance has a Mail Account with this address, if Haku answers. */
async function readExists(instanceId: InstanceId, address: string): Promise<boolean | undefined> {
  try {
    const { data } = await management().mailAccounts.list({
      params: { instanceId },
      query: { prefix: address },
    });
    return data.some((mailAccount) => mailAccount.address === address);
  } catch (error) {
    if (error instanceof UnavailableError || error instanceof ServerError) {
      return undefined;
    }
    throw error;
  }
}

/** Another request may have created it meanwhile, so this does not say whose it is. */
const existsUnconfirmed = (address: string): Mistake => ({
  field: "localPart",
  text: `${address} exists, but the answer to this request was lost, so someone else may have created it. Its password cannot be shown. To get a new one, reset it with the management API: the console cannot do that yet.`,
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
  if (error instanceof UnconfirmedError) {
    return error.exists === true ? existsUnconfirmed(address) : undefined;
  }
  if (error instanceof BadRequestError) {
    return invalid;
  }
  if (!(error instanceof ConflictError)) {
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

/** The browser had no connection, so the request was never sent. */
class OfflineError extends Error {
  override readonly name = "OfflineError";
}

/** Compares addresses in the order that the API lists them, which skips over punctuation. */
const { compare } = new Intl.Collator("en", { ignorePunctuation: true });

/** Creates a Mail Account and hands its password to `onCreated`. */
function useCreateMailAccount(instanceId: InstanceId, onCreated: (created: NewPassword) => void) {
  const queryClient = useQueryClient();
  const mutationKey = ["create-mail-account", instanceId];
  const { queryKey } = mailAccountsQuery(instanceId);
  const create = useChange({
    mutationKey,
    change: async (answers: Answers) => {
      // Not even tried, as the console's reads are not: a failure could not tell whether it was sent.
      if (!onlineManager.isOnline()) {
        throw new OfflineError("The browser is offline");
      }
      const asked = addressOf(answers);
      const { password, ...mailAccount } = await management()
        .mailAccounts.create({ params: { instanceId }, payload: { address: asked } })
        .catch(async (error: unknown) => {
          if (error instanceof UnavailableError || error instanceof ServerError) {
            throw new UnconfirmedError(await readExists(instanceId, asked), error);
          }
          throw error;
        });
      const hostname = mailHostnameOf(answers.domain);
      onCreated({ address: mailAccount.address, password, hostname });
      // Without the password: the caches keep what is returned.
      return mailAccount;
    },
    show: (cache, created) => {
      cache.setQueryData(
        queryKey,
        (list) =>
          list &&
          [...list.filter(({ id }) => id !== created.id), created].sort((one, other) =>
            compare(one.address, other.address),
          ),
      );
    },
    // The Instances too: when this one is gone, their list says so.
    refresh: [queryKey, ["instances"]],
  });
  const mutate: typeof create.mutate = (...asked) => {
    // Asked of the cache, because the form hears of a running creation only a moment later.
    if (queryClient.isMutating({ mutationKey }) === 0) {
      create.mutate(...asked);
    }
  };
  return { ...create, mutate };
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
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly onCancel: () => void;
  readonly onCreated: (created: NewPassword) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const addressField = useRef<HTMLDivElement>(null);
  const [answers, setAnswers] = useState<Answers>({ localPart: "", domain: initialDomain });
  const [found, setFound] = useState<Mistake>();
  const unconfirmed = useRef(new Set<string>());
  const create = useCreateMailAccount(instanceId, onCreated);
  const { isPending: busy, error } = create;
  const { data: mailAccounts } = useQuery(mailAccountsQuery(instanceId));
  // The lists are read again after a lost answer, and can still confirm the Mail Account.
  const appeared =
    error instanceof UnconfirmedError &&
    mailAccounts?.some(({ address }) => address === addressOf(answers));
  const mistake = found ?? (appeared ? existsUnconfirmed(addressOf(answers)) : undefined);
  // The password arrives with the answer, so leaving before it would lose it.
  useBlocker({ shouldBlockFn: () => true, disabled: !busy });

  const change = (answer: Partial<Answers>) => {
    setAnswers({ ...answers, ...answer });
    setFound(undefined);
    create.reset();
  };
  const pointOut = (next: Mistake | undefined) => {
    setFound(next);
    if (next?.field === "localPart") {
      input.current?.focus();
    }
  };
  const submit = () => {
    if (busy) {
      return;
    }
    if (!isAddress(addressOf(answers))) {
      create.reset();
      pointOut(invalid);
      return;
    }
    setFound(undefined);
    create.mutate(answers, {
      onError: (failure) => {
        if (failure instanceof UnconfirmedError) {
          unconfirmed.current.add(addressOf(answers));
        }
        pointOut(mistakeBehind(failure, answers, unconfirmed.current));
      },
    });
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
          className="flex flex-col gap-4"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            submit();
          }}
        >
          <div ref={addressField}>
            <Field data-invalid={mistake !== undefined}>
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
              <FieldError id={errorId}>{mistake?.text}</FieldError>
            </Field>
          </div>
          {error !== null && mistake === undefined && (
            <Failure error={error} address={addressOf(answers)} />
          )}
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
  const unconfirmed = error instanceof UnconfirmedError;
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
