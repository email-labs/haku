/** Decorative marks shared by the design system. */
import type { ReactNode } from "react";
import { cn } from "cn";
import { BookOpenSharp } from "pixelarticons/react/BookOpenSharp.js";
import { ChevronDown } from "pixelarticons/react/ChevronDown.js";
import { ChevronUp } from "pixelarticons/react/ChevronUp.js";
import { ChevronsVertical } from "pixelarticons/react/ChevronsVertical.js";
import { CopySharp } from "pixelarticons/react/CopySharp.js";
import { Eye } from "pixelarticons/react/Eye.js";
import { EyeOff } from "pixelarticons/react/EyeOff.js";
import { Filter } from "pixelarticons/react/Filter.js";
import { Globe } from "pixelarticons/react/Globe.js";
import { Grid2x22Sharp } from "pixelarticons/react/Grid2x22Sharp.js";
import { HomeSharp } from "pixelarticons/react/HomeSharp.js";
import { InboxSharp } from "pixelarticons/react/InboxSharp.js";
import { LayoutSharp } from "pixelarticons/react/LayoutSharp.js";
import { MailSharp } from "pixelarticons/react/MailSharp.js";
import { MoreVerticalSharp } from "pixelarticons/react/MoreVerticalSharp.js";
import { Moon } from "pixelarticons/react/Moon.js";
import { RefreshSharp } from "pixelarticons/react/RefreshSharp.js";
import { Search } from "pixelarticons/react/Search.js";
import { SettingsCog } from "pixelarticons/react/SettingsCog.js";
import { Sun } from "pixelarticons/react/Sun.js";
import { TrashSharp } from "pixelarticons/react/TrashSharp.js";

const marks = {
  "book-open": BookOpenSharp,
  "chevron-down": ChevronDown,
  "chevron-up": ChevronUp,
  "chevrons-vertical": ChevronsVertical,
  copy: CopySharp,
  eye: Eye,
  "eye-off": EyeOff,
  filter: Filter,
  globe: Globe,
  grid: Grid2x22Sharp,
  home: HomeSharp,
  tray: InboxSharp,
  layout: LayoutSharp,
  mail: MailSharp,
  "more-vertical": MoreVerticalSharp,
  moon: Moon,
  refresh: RefreshSharp,
  search: Search,
  settings: SettingsCog,
  sun: Sun,
  trash: TrashSharp,
  "caret-left": "‹",
  "caret-right": "›",
  check: "✓",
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

// Keep the minimum in CSS pixels so root font scaling cannot shrink the pixel grid.
const pixelSize = 20;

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
      style={{ minWidth: pixelSize, minHeight: pixelSize }}
      className={cn("size-icon pointer-events-none shrink-0", className)}
      {...props}
    />
  );
}
