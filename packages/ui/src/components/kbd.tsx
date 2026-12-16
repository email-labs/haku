import { textVariants } from "@haku/ui/components/text";
import { cn } from "cn";

// In a filled button the key is bare and dim, in the button's text colour; `button-filled` is scoped
// to Button's own group, so menu items that also set data-variant="default" never match.
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        textVariants({ size: "xs", tone: "muted" }),
        "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 border border-input px-1 normal-case tracking-normal select-none in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:fg-background dark:in-data-[slot=tooltip-content]:bg-background/10 button-filled:min-w-0 button-filled:border-0 button-filled:px-0 button-filled:fg-primary-foreground/60 svg-icon",
        className,
      )}
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  );
}

export { Kbd, KbdGroup };
