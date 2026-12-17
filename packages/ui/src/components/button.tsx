/** Buttons: the filled primary action, bracketed secondary and destructive actions, quiet icon buttons and text links. */
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Glyph } from "@haku/ui/components/glyph";
import { textVariants } from "@haku/ui/components/text";

/**
 * The classes for each button variant and size. On its own it styles only the outer element: the
 * outline and destructive brackets and label fill come from `Button`, so render a link that looks
 * like one of those through `<Button render={<a />} nativeButton={false}>`.
 */
const buttonVariants = cva(
  [
    textVariants({ size: "xs" }),
    "group/button inline-flex shrink-0 items-center justify-center border border-transparent bg-clip-padding font-medium whitespace-nowrap transition-all outline-none motion-reduce:transition-none select-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring active:not-aria-[haspopup]:translate-y-px motion-reduce:active:translate-y-0 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive svg-inert svg-icon-sm",
  ],
  {
    variants: {
      variant: {
        // Primary action: solid, with the one control glow the guidelines allow.
        default: cn(textVariants({ tone: "inverse" }), "bg-primary glow-hover hover:bg-primary/90"),
        // The secondary button: [ Label ], with the label filled on hover.
        outline: textVariants({ tone: "foreground" }),
        destructive: textVariants({ tone: "destructive" }),
        // A quiet button for tight spots such as an input group: muted, filled on hover.
        ghost: cn(
          textVariants({ tone: "muted" }),
          "hover:bg-muted hover:fg-foreground aria-expanded:bg-muted aria-expanded:fg-foreground",
        ),
        // A text link: a thin muted underline, and the text inverts on hover (the `link` utility).
        link: "link",
      },
      size: {
        default: "h-6 gap-2 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-4 gap-1 px-2 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5",
        sm: "h-5 gap-1 px-2 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5",
        lg: "h-8 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        icon: "h-6 min-w-6 px-0",
        "icon-xs": "h-4 min-w-4 px-0",
        "icon-sm": "h-5 min-w-5 px-0",
        "icon-lg": "h-8 min-w-8 px-0",
      },
    },
    compoundVariants: [
      {
        // The brackets sit at the edges; the label carries the padding and the hover fill.
        variant: ["outline", "destructive"],
        className:
          "items-stretch gap-1 px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0",
      },
      {
        variant: "link",
        className:
          "h-auto border-0 p-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/** The bracket colour and the label's fill on hover, focus and while open, per bracketed variant. */
const bracketed = {
  outline: {
    bracket: textVariants({ tone: "muted" }),
    label:
      "group-hover/button:bg-muted group-focus-visible/button:bg-muted group-aria-expanded/button:bg-muted",
  },
  destructive: {
    bracket: "fg-destructive/60",
    label:
      "group-hover/button:bg-destructive/15 group-focus-visible/button:bg-destructive/15 group-aria-expanded/button:bg-destructive/15",
  },
};

function bracketClass(colour: string) {
  return cn(textVariants({ size: "sm" }), "self-center leading-none", colour);
}

/**
 * A button. `outline` and `destructive` draw the label in brackets, `[ Label ]`, and fill it on
 * hover, focus and while open; `default` is the one primary action in a view.
 */
function Button({
  className,
  variant = "default",
  size = "default",
  children,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  const bracketClasses =
    variant === "outline" || variant === "destructive" ? bracketed[variant] : null;
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >
      {bracketClasses ? (
        <>
          <Glyph name="bracket-left" className={bracketClass(bracketClasses.bracket)} />
          <span
            data-slot="button-label"
            className={cn(
              // grow lets a full-width button push trailing content, such as a shortcut, to the end.
              "inline-flex grow items-center justify-center gap-1.5 px-1 transition-colors motion-reduce:transition-none",
              bracketClasses.label,
            )}
          >
            {children}
          </span>
          <Glyph name="bracket-right" className={bracketClass(bracketClasses.bracket)} />
        </>
      ) : (
        children
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
