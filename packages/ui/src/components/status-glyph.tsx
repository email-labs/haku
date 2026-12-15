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
  loading: { tone: "warning", mark: "spinner" },
} as const;

/** The visual state shared by status presentations. */
export type StatusState = keyof typeof states;

/** Returns the text tone for a status state, including the colour of its mark. */
export function statusTone(state: StatusState) {
  return states[state].tone;
}

/** Draws a bracketed status mark, with a braille spinner for loading. */
export function StatusGlyph({
  state,
  className,
  ...props
}: React.ComponentProps<"span"> & { state: StatusState }) {
  const { tone, mark } = states[state];
  return (
    <span
      aria-hidden
      data-slot="status-glyph"
      data-state={state}
      className={cn(
        textVariants({ size: "xs", tone }),
        "inline-flex shrink-0 items-center font-mono leading-none whitespace-nowrap",
        className,
      )}
      {...props}
    >
      [{mark === "spinner" ? <Spinner aria-hidden aria-label={undefined} role={undefined} /> : mark}
      ]
    </span>
  );
}
