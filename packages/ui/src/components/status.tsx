/** Badge presentation for a resource's status. */
import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@haku/ui/components/badge";
import { Spinner } from "@haku/ui/components/spinner";
import { statusColorClasses, type StatusState } from "@haku/ui/components/status-glyph";
import { textVariants } from "@haku/ui/components/text";
import { cn } from "cn";

/** Props for a status badge with a caller-provided label. */
export type StatusProps = ComponentProps<typeof Badge> & {
  state: StatusState;
  children: ReactNode;
};

/** Shows a resource status label with a still dot or a loading spinner. */
export const Status = ({ className, state, children, ...props }: StatusProps) => (
  <Badge
    className={cn("inline-flex items-center gap-2 overflow-visible", className)}
    data-state={state}
    variant="outline"
    {...props}
  >
    <span
      aria-hidden="true"
      data-slot="status-indicator"
      className={cn(
        "inline-flex shrink-0",
        statusColorClasses(state),
        state !== "loading" && "size-2 bg-current",
        state !== "loading" && state !== "neutral" && "status-glow",
      )}
    >
      {state === "loading" && (
        <Spinner className="font-mono" aria-label={undefined} role={undefined} />
      )}
    </span>
    <span className={textVariants({ tone: "muted" })}>{children}</span>
  </Badge>
);
