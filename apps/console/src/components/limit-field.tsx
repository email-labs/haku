/** The field of a storage limit. It shows its mistake below it and is described by it. */
import type { InstanceId } from "@haku/id";
import { Field, FieldDescription, FieldError, FieldLabel } from "@haku/ui/components/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@haku/ui/components/input-group";
import { Label } from "@haku/ui/components/label";
import { Switch } from "@haku/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { type Ref, useId } from "react";

import { type Limit, gigabytesText, limitOfBytes } from "../gigabytes";
import { storageQuotaQuery } from "../queries";
import type { FieldProps } from "./text-field";

/** A storage limit in gigabytes, or none, which `switchLabel` gives a name. */
export function LimitField({
  ref,
  label,
  description,
  switchLabel,
  placeholder,
  readOnly,
  error,
  value,
  onChange,
}: FieldProps<Limit> & {
  readonly ref?: Ref<HTMLInputElement>;
  readonly description: string;
  readonly switchLabel: string;
  /** What the field shows while the switch is on. */
  readonly placeholder: string;
  readonly readOnly: boolean;
}) {
  const id = useId();
  const invalid = error !== undefined;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FieldLabel>
      <div className="flex items-center gap-4">
        <InputGroup className="flex-1" data-disabled={value.none ? true : undefined}>
          <InputGroupInput
            ref={ref}
            id={id}
            inputMode="numeric"
            autoComplete="off"
            disabled={value.none}
            readOnly={readOnly}
            value={value.none ? "" : value.gigabytes}
            placeholder={value.none ? placeholder : "10"}
            aria-invalid={invalid}
            aria-describedby={`${id}-description${invalid ? ` ${id}-error` : ""}`}
            onChange={(event) => onChange({ ...value, gigabytes: event.target.value })}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>GB</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <Label>
          <span id={`${id}-switch`}>{switchLabel}</span>
          <Switch
            aria-labelledby={`${id}-switch ${id}-label`}
            aria-describedby={`${id}-description`}
            readOnly={readOnly}
            checked={value.none}
            onCheckedChange={(none) => onChange({ ...value, none })}
          />
        </Label>
      </div>
      <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

/**
 * How the field of a Mail Account's limit describes its Instance's default, which the Mail Account
 * has while its own is off. The management API cannot except one from a limited default without
 * giving it a limit, so only an unlimited default is offered as unlimited. Others can change the
 * default, so it counts as known only once it was read after the form opened, and while no later
 * read fails or waits for a connection. The field works all the same without it.
 */
export function useDefaultLimit(instanceId: InstanceId) {
  const storageQuota = useQuery(storageQuotaQuery(instanceId));
  const unreadable =
    storageQuota.isError || storageQuota.failureCount > 0 || storageQuota.fetchStatus === "paused";
  if (unreadable || !storageQuota.isFetchedAfterMount || storageQuota.data === undefined) {
    return {
      switchLabel: "Default",
      placeholder: "",
      description: unreadable
        ? "The current default could not be read. It is the limit in Settings for each mail account."
        : "The default is the limit in Settings for each mail account.",
    };
  }
  const { mailAccountDefaultBytes: bytes } = storageQuota.data;
  return bytes === null
    ? {
        switchLabel: "Unlimited",
        placeholder: "No limit",
        description: "Unlimited is the default, which you can change in Settings.",
      }
    : {
        switchLabel: "Default",
        placeholder: limitOfBytes(bytes).gigabytes,
        description: `The default is ${gigabytesText(bytes)}. While it is limited, a mail account cannot be unlimited. You can change it in Settings.`,
      };
}
