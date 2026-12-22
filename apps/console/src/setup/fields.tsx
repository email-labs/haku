/** The field of setup's storage limits. It shows its mistake below it and is described by it. */
import { Field, FieldDescription, FieldError, FieldLabel } from "@haku/ui/components/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@haku/ui/components/input-group";
import { Label } from "@haku/ui/components/label";
import { Switch } from "@haku/ui/components/switch";
import { useId } from "react";

import type { FieldProps } from "../components/text-field";
import type { Limit } from "./answers";

/** A storage limit in gigabytes, or none. */
export function LimitField({
  label,
  description,
  error,
  value,
  onChange,
}: FieldProps<Limit> & { readonly description: string }) {
  const id = useId();
  const invalid = error !== undefined;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FieldLabel>
      <div className="flex items-center gap-4">
        <InputGroup className="flex-1" data-disabled={value.unlimited ? true : undefined}>
          <InputGroupInput
            id={id}
            inputMode="numeric"
            autoComplete="off"
            disabled={value.unlimited}
            value={value.unlimited ? "" : value.gigabytes}
            placeholder={value.unlimited ? "No limit" : "10"}
            aria-invalid={invalid}
            aria-describedby={`${id}-description${invalid ? ` ${id}-error` : ""}`}
            onChange={(event) => onChange({ ...value, gigabytes: event.target.value })}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>GB</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <Label>
          <span id={`${id}-unlimited`}>Unlimited</span>
          <Switch
            aria-labelledby={`${id}-unlimited ${id}-label`}
            checked={value.unlimited}
            onCheckedChange={(unlimited) => onChange({ ...value, unlimited })}
          />
        </Label>
      </div>
      <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}
