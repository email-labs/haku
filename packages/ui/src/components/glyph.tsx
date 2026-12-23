/** Decorative marks shared by the design system. */
import type { ReactNode } from "react";
import { cn } from "cn";
import {
  Archive,
  Book,
  Checkmark,
  ChevronDown,
  ChevronSort,
  ChevronUp,
  Copy,
  Earth,
  Email,
  Filter,
  Grid,
  Home,
  Menu,
  Moon,
  OverflowMenuVertical,
  Renew,
  Search,
  Settings,
  Sun,
  TrashCan,
  View,
  ViewOff,
  Workspace,
} from "@carbon/icons-react";

const marks = {
  "book-open": Book,
  check: Checkmark,
  "chevron-down": ChevronDown,
  "chevron-up": ChevronUp,
  "chevrons-vertical": ChevronSort,
  copy: Copy,
  eye: View,
  "eye-off": ViewOff,
  filter: Filter,
  globe: Earth,
  grid: Grid,
  home: Home,
  tray: Archive,
  layout: Workspace,
  mail: Email,
  menu: Menu,
  "more-vertical": OverflowMenuVertical,
  moon: Moon,
  refresh: Renew,
  search: Search,
  settings: Settings,
  sun: Sun,
  trash: TrashCan,
  "caret-left": "‹",
  "caret-right": "›",
  close: "×",
  ellipsis: "…",
  plus: "+",
  minus: "-",
  "bracket-left": "[",
  "bracket-right": "]",
};

/** A decorative mark supported by Glyph. */
export type GlyphName = keyof typeof marks;

interface GlyphProps {
  name: GlyphName;
  className?: string;
  /** Overrides the presentation of a character while retaining the decorative wrapper. */
  renderCharacter?: (character: string) => ReactNode;
  "data-icon"?: "inline-start" | "inline-end";
}

/** Draws an aria-hidden mark using the surrounding text colour. */
export function Glyph({ name, className, renderCharacter, ...props }: GlyphProps) {
  const Mark = marks[name];
  if (typeof Mark === "string") {
    return (
      <span
        aria-hidden
        className={cn("inline-block w-ch shrink-0 text-center font-mono", className)}
        {...props}
      >
        {renderCharacter ? renderCharacter(Mark) : Mark}
      </span>
    );
  }
  return (
    <Mark
      aria-hidden
      fill="currentColor"
      className={cn("size-icon pointer-events-none shrink-0", className)}
      {...props}
    />
  );
}
