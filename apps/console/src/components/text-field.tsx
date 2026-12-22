import { Field, FieldError, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import { type ComponentProps, useId } from "react";

/** What every field of a form is given: its value, and its mistake if it has one. */
export type FieldProps<Value> = {
  readonly label: string;
  readonly error: string | undefined;
  readonly value: Value;
  readonly onChange: (value: Value) => void;
};

/** One line of text. It shows its mistake below it and is described by it. */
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
