/** Inline status presentation for rows and running text. */
import { textVariants } from "@haku/ui/components/text";
import { cn } from "cn";
import {
  StatusGlyph,
  statusColorClasses,
  type StatusState,
} from "@haku/ui/components/status-glyph";

/** Shows a bracketed status mark with an optional label. */
export function StatusMark({
  state,
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & { state: StatusState }) {
  return (
    <span
      data-slot="status-mark"
      data-state={state}
      className={cn(
        textVariants({ size: "xs" }),
        statusColorClasses(state),
        "inline-flex items-center gap-2",
        className,
      )}
      {...props}
    >
      <StatusGlyph state={state} />
      {children}
    </span>
  );
}
