/** The limits of an Instance: for all of its mail, and the default for each Mail Account. */
import type { InstanceId } from "@haku/id";
import { BillingManagedError, ServerError, UnavailableError } from "@haku/sdk/errors";
import type { InstanceStorageQuota, InstanceStorageQuotaSettings } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { Text } from "@haku/ui/components/text";
import { type SubmitEvent, useEffect, useRef, useState } from "react";

import { type Limit, bytesOfLimit, gigabytesText, limitMistake, limitOfBytes } from "../gigabytes";
import { useUpdateStorageQuota } from "../storage-quotas";
import { LimitField } from "./limit-field";

/** The limits that have been edited. The others follow what the management API has. */
type Drafts = {
  readonly instance?: Limit | undefined;
  readonly mailAccounts?: Limit | undefined;
};

/** A limit as its field shows it, and in bytes, which are `undefined` when Haku takes no such limit. */
function edit(draft: Limit | undefined, stored: string | null) {
  const value = draft ?? limitOfBytes(stored);
  const bytes = bytesOfLimit(value, stored);
  return { value, bytes, changed: bytes !== stored };
}

/** Whether an Instance has all the limits that a change asked for. */
const hasLimits = (storageQuota: InstanceStorageQuota, asked: InstanceStorageQuotaSettings) =>
  (asked.limitBytes === undefined || asked.limitBytes === storageQuota.limitBytes) &&
  (asked.mailAccountDefaultBytes === undefined ||
    asked.mailAccountDefaultBytes === storageQuota.mailAccountDefaultBytes);

/** Changes both limits. Only one that was edited is sent, so the other keeps every byte. */
export function StorageLimitsForm({
  instanceId,
  storageQuota,
}: {
  readonly instanceId: InstanceId;
  readonly storageQuota: InstanceStorageQuota;
}) {
  const [drafts, setDrafts] = useState<Drafts>({});
  const [checked, setChecked] = useState(false);
  const instanceField = useRef<HTMLInputElement>(null);
  const mailAccountsField = useRef<HTMLInputElement>(null);
  const { mutate, reset, isPending, isError, error, variables } = useUpdateStorageQuota(instanceId);

  const { billingManaged, limitBytes, mailAccountDefaultBytes } = storageQuota;
  // While a billing plan sets the limit, one that was typed before is not asked for.
  const instance = edit(billingManaged ? undefined : drafts.instance, limitBytes);
  const mailAccounts = edit(drafts.mailAccounts, mailAccountDefaultBytes);
  // One that says what is stored is no edit, or it would become one when others change the limit.
  if (drafts.instance && !instance.changed) {
    setDrafts({ ...drafts, instance: undefined });
  } else if (drafts.mailAccounts && !mailAccounts.changed) {
    setDrafts({ ...drafts, mailAccounts: undefined });
  }
  const nothingToSave = !instance.changed && !mailAccounts.changed;

  const confirmed = isError && variables !== undefined && hasLimits(storageQuota, variables);
  // The answer was lost, but the limits are there. Forgotten, so that it cannot show later.
  useEffect(() => {
    if (confirmed) {
      reset();
    }
  }, [confirmed, reset]);

  const change = (draft: Drafts) => {
    setDrafts({ ...drafts, ...draft });
    setChecked(false);
    reset();
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isPending || nothingToSave) {
      return;
    }
    if (instance.bytes === undefined || mailAccounts.bytes === undefined) {
      setChecked(true);
      (instance.bytes === undefined ? instanceField : mailAccountsField).current?.focus();
      return;
    }
    mutate(
      {
        ...(instance.changed && { limitBytes: instance.bytes }),
        ...(mailAccounts.changed && { mailAccountDefaultBytes: mailAccounts.bytes }),
      },
      { onSuccess: () => setDrafts({}) },
    );
  };
  const field = ({ value, bytes }: ReturnType<typeof edit>) => ({
    value,
    error: checked && bytes === undefined ? limitMistake(value, "Unlimited") : undefined,
    switchLabel: "Unlimited",
    placeholder: "No limit",
    readOnly: isPending,
  });
  return (
    <form noValidate className="flex flex-col gap-6" onSubmit={submit}>
      {billingManaged ? (
        <div className="flex flex-col gap-1">
          <Text variant="label">All mail together</Text>
          <Text size="xs" numeric className="wrap-anywhere">
            {limitBytes === null ? "Unlimited" : gigabytesText(limitBytes)}
          </Text>
          <Text variant="muted" size="xs">
            Your billing plan sets this limit, so it cannot be changed here.
          </Text>
        </div>
      ) : (
        <LimitField
          {...field(instance)}
          ref={instanceField}
          label="All mail together"
          description="Mail that would go over a limit is refused. Nothing is deleted."
          onChange={(limit) => change({ instance: limit })}
        />
      )}
      <LimitField
        {...field(mailAccounts)}
        ref={mailAccountsField}
        label="Each mail account"
        description="The default, for mail accounts without a limit of their own."
        onChange={(limit) => change({ mailAccounts: limit })}
      />
      {isError && !confirmed && <FieldError>{failureText(error)}</FieldError>}
      <Button
        type="submit"
        variant="outline"
        className="self-start aria-disabled:opacity-50"
        focusableWhenDisabled
        disabled={isPending || nothingToSave}
      >
        {isPending ? "Saving limits" : "Save limits"}
      </Button>
    </form>
  );
}

/** Says what came of the limits that were sent, and what to do. */
function failureText(error: Error) {
  if (error instanceof BillingManagedError) {
    return "Your billing plan now sets the limit of all mail together, so nothing was saved. You can still save another default for each mail account.";
  }
  return error instanceof UnavailableError || error instanceof ServerError
    ? "Haku did not confirm the new limits. Check your connection, then try again."
    : "Haku refused the new limits, so nothing was saved. Reload the page, then try again.";
}
