// PROTOTYPE (#273): shared mock control. Throwaway; never merge to main.
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";

/** A `Select` over plain strings, each its own label. */
export function OptionSelect({
  id,
  label,
  value,
  options,
  change,
}: {
  id?: string;
  label: string;
  value: string;
  options: readonly string[];
  change: (v: string) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        if (v) change(v);
      }}
    >
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
