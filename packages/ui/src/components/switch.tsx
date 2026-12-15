"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "cn";
import { Glyph } from "./glyph";
import { textVariants } from "./text";

/**
 * ASCII switch: [OFF] or [ ON], the state written out. The on state is filled inside the
 * brackets. The accessible name comes from the label or `aria-label`, not the text.
 */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        textVariants({ size: "xs" }),
        "group/switch inline-flex select-none h-7 shrink-0 items-center uppercase outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:fg-destructive data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <Glyph
        name="bracket-left"
        className="fg-muted-foreground/60 group-hover/switch:fg-foreground group-data-checked/switch:fg-foreground"
      />
      <span
        aria-hidden
        className={cn(
          textVariants({ tone: "muted" }),
          "inline-block w-ch-3 bg-transparent px-1 box-content text-center group-data-checked/switch:bg-primary group-data-checked/switch:fg-primary-foreground",
        )}
      >
        <span className="group-data-checked/switch:hidden">Off</span>
        <span className="hidden group-data-checked/switch:inline">On</span>
      </span>
      <Glyph
        name="bracket-right"
        className="fg-muted-foreground/60 group-hover/switch:fg-foreground group-data-checked/switch:fg-foreground"
      />
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className="hidden" />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
