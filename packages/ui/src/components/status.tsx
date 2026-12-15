/** Badge presentation for a resource's status. */
import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@haku/ui/components/badge";
import { statusTone, type StatusState } from "@haku/ui/components/status-glyph";
import { textVariants } from "@haku/ui/components/text";
import { cn } from "cn";

/** Props for a status badge with a caller-provided label. */
export type StatusProps = ComponentProps<typeof Badge> & {
  state: StatusState;
  children: ReactNode;
};

/** Shows a still, glowing dot and a label for a resource's status. */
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
        "inline-flex size-2 shrink-0 bg-current status-glow",
        textVariants({ tone: statusTone(state) }),
      )}
    />
    <span className={textVariants({ tone: "muted" })}>{children}</span>
  </Badge>
);
