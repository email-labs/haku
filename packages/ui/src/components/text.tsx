import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

/**
 * The one place text styles are defined. `variant` is the role of the text, `size` a step on the
 * fixed scale and `tone` its colour. Each variant has a default size, so `<Text variant="muted">`
 * is enough in most places; pass `size` only to step away from it.
 */
const textVariants = cva("", {
  variants: {
    /** Declared first: a size class must precede the variant's `leading-*`, or `cn` drops the leading. */
    size: {
      xs: "text-xs",
      sm: "text-sm",
      md: "text-base",
      lg: "text-lg",
      xl: "text-2xl",
    },
    variant: {
      /** Running text. */
      body: "leading-relaxed text-foreground/70",
      /** Secondary running text, such as a description. */
      muted: "leading-relaxed text-muted-foreground",
      /** The name of something inside a component: a tab, an alert title, a step, an item. */
      title: "leading-snug font-medium text-foreground",
      /** The name of a field, a column or a value. */
      label: "leading-snug font-medium text-muted-foreground",
      /** A heading of any level: uppercase and letter-spaced, the only uppercase text besides the switch and menu group labels. */
      heading: "kicker font-heading leading-snug text-foreground",
      /** Inline code, a key or a record value. */
      code: "bg-muted px-1.5 py-0.5 text-foreground",
      /** Small print under or beside something else. */
      caption: "leading-snug text-muted-foreground",
      /** A large figure, as on a stat card. */
      stat: "leading-none text-foreground tabular-nums",
    },
    tone: {
      default: "",
      foreground: "text-foreground",
      muted: "text-muted-foreground",
      /** Text on a solid primary fill. */
      inverse: "text-primary-foreground",
      success: "text-success",
      warning: "text-warning",
      destructive: "text-destructive",
      info: "text-info",
    },
    /** Figures that line up in a column or change in place: a count, a size, a time. */
    numeric: { true: "tabular-nums" },
    /** Set by `Text` for the headings below the page title, which are set thinner. */
    light: { true: "font-light" },
  },
  defaultVariants: { tone: "default" },
});

type TextVariant = NonNullable<VariantProps<typeof textVariants>["variant"]>;
type TextSize = NonNullable<VariantProps<typeof textVariants>["size"]>;

const defaultSize: Record<TextVariant, TextSize> = {
  body: "sm",
  muted: "sm",
  title: "sm",
  label: "xs",
  heading: "sm",
  code: "xs",
  caption: "xs",
  stat: "xl",
};

/** The level of the document outline a heading sits at: 1 renders `<h1>`, 6 renders `<h6>`. */
type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** A heading steps down with its level: the page title is the largest, then the sections. */
const headingSize: Record<HeadingLevel, TextSize> = {
  1: "xl",
  2: "lg",
  3: "sm",
  4: "sm",
  5: "sm",
  6: "sm",
};

type TextVariantProps = Omit<VariantProps<typeof textVariants>, "variant" | "light">;
type SpanProps = useRender.ComponentProps<"span">;

/**
 * `heading` is a heading, so it requires the `level` of the document outline and renders
 * `<h{level}>`. Every other variant rejects `level`.
 */
type TextProps = SpanProps &
  TextVariantProps &
  (
    | { variant: "heading"; level: HeadingLevel }
    | { variant?: Exclude<TextVariant, "heading">; level?: never }
  );

function defaultTag(variant: TextVariant, level: HeadingLevel | undefined) {
  if (level !== undefined) return `h${level}` as const;
  if (variant === "body" || variant === "muted") return "p";
  if (variant === "code") return "code";
  return "span";
}

/**
 * Every visible string. `variant` is the role (it picks the default element), `size` and `tone`
 * adjust it, `numeric` aligns figures, and `render` replaces the element. `heading` requires a
 * `level`, and its size follows it unless `size` says otherwise.
 */
function Text({ variant, level, size, tone, numeric, className, render, ...props }: TextProps) {
  const role = variant ?? "body";
  return useRender({
    defaultTagName: defaultTag(role, level),
    props: mergeProps<"span">(
      {
        className: cn(
          textVariants({
            variant: role,
            size: size ?? (level ? headingSize[level] : defaultSize[role]),
            tone,
            numeric,
            light: level !== undefined && level > 1,
          }),
          className,
        ),
      },
      props,
    ),
    render,
    state: { slot: "text", variant: role },
  });
}

export { Text, textVariants };
export type { HeadingLevel, TextProps };
