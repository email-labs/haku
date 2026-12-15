/** Shared status vocabulary and its bracketed presentation. */
import { textVariants } from "@haku/ui/components/text";
import { cn } from "cn";
import { Spinner } from "@haku/ui/components/spinner";

const states = {
  success: { tone: "success", mark: "✓" },
  error: { tone: "destructive", mark: "×" },
  warning: { tone: "warning", mark: "!" },
  info: { tone: "info", mark: "i" },
  neutral: { tone: "muted", mark: "·" },
  loading: { tone: "warning", mark: null },
} as const;

/** The visual state shared by status presentations. */
export type StatusState = keyof typeof states;

/** Returns the text colour classes for a status state. */
export function statusColorClasses(state: StatusState) {
  return textVariants({ tone: states[state].tone });
}

/** Draws a bracketed status mark, with a braille spinner for loading. */
export function StatusGlyph({
  state,
  className,
  ...props
}: React.ComponentProps<"span"> & { state: StatusState }) {
  const { mark } = states[state];
  return (
    <span
      aria-hidden
      data-slot="status-glyph"
      data-state={state}
      className={cn(
        textVariants({ size: "xs" }),
        statusColorClasses(state),
        "inline-flex shrink-0 items-center font-mono leading-none whitespace-nowrap",
        className,
      )}
      {...props}
    >
      [{mark === null ? <Spinner aria-hidden aria-label={undefined} role={undefined} /> : mark}]
    </span>
  );
}
