/** Decorative marks shared by the design system. */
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
  "bracket-left": "[",
  "bracket-right": "]",
};

/** A decorative mark supported by Glyph. */
export type GlyphName = keyof typeof marks;

interface GlyphProps {
  name: GlyphName;
  className?: string;
  "data-icon"?: "inline-start" | "inline-end";
}

const pixelSize = 20;

/** Draws an aria-hidden mark using the surrounding text colour. */
export function Glyph({ name, className, ...props }: GlyphProps) {
  const Mark = marks[name];
  if (typeof Mark === "string") {
    // cmdk derives item values from textContent, so the selection caret uses generated content.
    const caret = name === "caret-right";
    return (
      <span
        aria-hidden
        data-glyph-character={caret ? Mark : undefined}
        className={cn(
          "inline-block w-ch shrink-0 text-center font-mono",
          caret && "glyph-character",
          className,
        )}
        {...props}
      >
        {caret ? null : Mark}
      </span>
    );
  }
  return (
    <Mark
      aria-hidden
      width={pixelSize}
      height={pixelSize}
      className={cn("pointer-events-none shrink-0", className)}
      {...props}
    />
  );
}
