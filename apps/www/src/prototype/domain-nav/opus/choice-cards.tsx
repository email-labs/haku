// PROTOTYPE (#273): one choice out of a few that each need a sentence. Throwaway; never merge to main.
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@haku/ui/components/field";
import { RadioGroup, RadioGroupItem } from "@haku/ui/components/radio-group";
import { useId } from "react";

export function ChoiceCards<Value extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: readonly { value: Value; title: string; description: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  const id = useId();
  return (
    <FieldSet className="gap-0">
      <FieldLegend variant="label" className="mb-2">
        {legend}
      </FieldLegend>
      <RadioGroup
        aria-label={legend}
        value={value}
        onValueChange={(next) => {
          const option = options.find((each) => each.value === next);
          if (option) onChange(option.value);
        }}
      >
        {options.map((option) => (
          <FieldLabel key={option.value} htmlFor={`${id}-${option.value}`}>
            <Field orientation="horizontal">
              <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
              <FieldContent>
                <FieldTitle>{option.title}</FieldTitle>
                <FieldDescription>{option.description}</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}
