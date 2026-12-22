/** The fields of setup's steps. Each shows its mistake below it and is described by it. */
import { Field, FieldDescription, FieldError, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@haku/ui/components/input-group";
import { Label } from "@haku/ui/components/label";
import { Switch } from "@haku/ui/components/switch";
import { type ComponentProps, useId } from "react";

import type { Limit } from "./answers";

type FieldProps<Value> = {
  readonly label: string;
  readonly error: string | undefined;
  readonly value: Value;
  readonly onChange: (value: Value) => void;
};

/** One line of text. */
export function TextField({
  label,
  error,
  value,
  onChange,
  ...props
}: FieldProps<string> & Omit<ComponentProps<"input">, keyof FieldProps<string>>) {
  const id = useId();
  return (
    <Field data-invalid={error !== undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        {...props}
        id={id}
        value={value}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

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
