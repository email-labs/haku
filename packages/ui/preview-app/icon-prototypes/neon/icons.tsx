import type { CSSProperties, SVGProps } from "react";
import { cn } from "cn";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

export const NEON_ICON_NAMES = [
  "copy",
  "search",
  "refresh",
  "globe",
  "delete",
  "mail",
  "inbox",
  "settings",
  "filter",
  "eye",
  "eye-off",
  "sidebar",
] as const;

export type NeonIconName = (typeof NEON_ICON_NAMES)[number];

export const NEON_ICON_META: Record<
  NeonIconName,
  { label: string; category: "action" | "nav" | "visibility" | "shell" }
> = {
  copy: { label: "Copy value", category: "action" },
  search: { label: "Search records", category: "action" },
  refresh: { label: "Sync or reload", category: "action" },
  globe: { label: "Domains & DNS", category: "nav" },
  delete: { label: "Delete item", category: "action" },
  mail: { label: "Messages", category: "nav" },
  inbox: { label: "Inbox tray", category: "nav" },
  settings: { label: "Instance settings", category: "nav" },
  filter: { label: "Filter ledger", category: "action" },
  eye: { label: "Reveal secret", category: "visibility" },
  "eye-off": { label: "Mask secret", category: "visibility" },
  sidebar: { label: "Toggle sidebar", category: "shell" },
};

/**
 * Hand-drawn 16x16 pixel grids.
 *   '#' = 1-bit structural contour (100% currentColor)
 *   '=' = interior surface quantized through a 2x2 Bayer checkerboard (dither fill)
 *   ' ' = empty
 */
export const NEON_ICON_GRIDS: Record<NeonIconName, readonly string[]> = {
  copy: [
    "                ",
    "  #########     ",
    "  #       #     ",
    "  #       #     ",
    "  #       #     ",
    "  #  #########  ",
    "  #  #=======#  ",
    "  #  #=======#  ",
    "  #  #=======#  ",
    "  #  #=======#  ",
    "  ####=======#  ",
    "     #=======#  ",
    "     #=======#  ",
    "     #=======#  ",
    "     #########  ",
    "                ",
  ],
  search: [
    "                ",
    "   #####        ",
    "  #=====#       ",
    " #=======#      ",
    " #=======#      ",
    " #=======#      ",
    " #=======#      ",
    " #=======#      ",
    "  #=====#       ",
    "   ##### #      ",
    "         ##     ",
    "          ##    ",
    "           ##   ",
    "            ##  ",
    "             #  ",
    "                ",
  ],
  refresh: [
    "                ",
    "                ",
    "     #####   #  ",
    "   ##     #  #  ",
    "  #   ==== # #  ",
    "  #  =====####  ",
    "  #  ======     ",
    "  #  ======     ",
    "  #  ======     ",
    "  #  ======  #  ",
    "  #   ====   #  ",
    "   #        #   ",
    "    ##    ##    ",
    "     ######     ",
    "                ",
    "                ",
  ],
  globe: [
    "                ",
    "     #####      ",
    "   ##=#=#=##    ",
    "  #==#===#==#   ",
    "  #==#===#==#   ",
    " #==#=====#==#  ",
    " #==#=====#==#  ",
    " #############  ",
    " #==#=====#==#  ",
    " #==#=====#==#  ",
    "  #==#===#==#   ",
    "  #==#===#==#   ",
    "   ##=#=#=##    ",
    "     #####      ",
    "                ",
    "                ",
  ],
  delete: [
    "                ",
    "      ####      ",
    "      #  #      ",
    "  ############  ",
    "   #========#   ",
    "   #========#   ",
    "   #==#==#==#   ",
    "   #==#==#==#   ",
    "   #==#==#==#   ",
    "   #==#==#==#   ",
    "   #==#==#==#   ",
    "   #==#==#==#   ",
    "   #==#==#==#   ",
    "   #========#   ",
    "   ##########   ",
    "                ",
  ],
  mail: [
    "                ",
    "                ",
    "                ",
    " ############## ",
    " ##          ## ",
    " #=#        #=# ",
    " #==#      #==# ",
    " #===#    #===# ",
    " #====#  #====# ",
    " #=====##=====# ",
    " #============# ",
    " #============# ",
    " ############## ",
    "                ",
    "                ",
    "                ",
  ],
  inbox: [
    "                ",
    "                ",
    "   ##########   ",
    "  #          #  ",
    "  #          #  ",
    " #            # ",
    " #            # ",
    " #            # ",
    " #####    ##### ",
    " #===#    #===# ",
    " #===######===# ",
    " #============# ",
    " #============# ",
    " ############## ",
    "                ",
    "                ",
  ],
  settings: [
    "                ",
    "      ####      ",
    "      #==#      ",
    "  ##  #==#  ##  ",
    "  #####==#####  ",
    "   #========#   ",
    " ###==####==### ",
    " #====#  #====# ",
    " #====#  #====# ",
    " ###==####==### ",
    "   #========#   ",
    "  #####==#####  ",
    "  ##  #==#  ##  ",
    "      #==#      ",
    "      ####      ",
    "                ",
  ],
  filter: [
    "                ",
    "                ",
    "  ############  ",
    "  #==========#  ",
    "   #========#   ",
    "    #======#    ",
    "     #====#     ",
    "      #==#      ",
    "      #==#      ",
    "      #==#      ",
    "      #==#      ",
    "      #==#      ",
    "       #=#      ",
    "        ##      ",
    "                ",
    "                ",
  ],
  eye: [
    "                ",
    "                ",
    "                ",
    "     ######     ",
    "   ##      ##   ",
    "  #   ####   #  ",
    " #   #====#   # ",
    " #  #==##==#  # ",
    " #  #==##==#  # ",
    " #   #====#   # ",
    "  #   ####   #  ",
    "   ##      ##   ",
    "     ######     ",
    "                ",
    "                ",
    "                ",
  ],
  "eye-off": [
    "                ",
    "                ",
    "  #             ",
    "   #  #####     ",
    "    #      ##   ",
    "  #  #  ##   #  ",
    " #    #===#   # ",
    " #  #= # ==#  # ",
    " #  #== # =#  # ",
    " #   #===#    # ",
    "  #   ##  #  #  ",
    "   ##      #    ",
    "     #####  #   ",
    "             #  ",
    "                ",
    "                ",
  ],
  sidebar: [
    "                ",
    "                ",
    " ############## ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " #===#        # ",
    " ############## ",
    "                ",
    "                ",
  ],
};

interface CompiledIcon {
  solid: string;
  ditherA: string;
  ditherB: string;
  solidCount: number;
  ditherCount: number;
}

/** Merge horizontal runs of matching cells into compact SVG path data. */
function compileGrid(rows: readonly string[]): CompiledIcon {
  const solidParts: string[] = [];
  const ditherAParts: string[] = [];
  const ditherBParts: string[] = [];
  let solidCount = 0;
  let ditherCount = 0;

  for (let y = 0; y < 16; y++) {
    const row = rows[y] ?? "";
    let x = 0;
    while (x < 16) {
      if (row[x] === "#") {
        let end = x + 1;
        while (end < 16 && row[end] === "#") end++;
        const len = end - x;
        solidParts.push(`M${x} ${y}h${len}v1h-${len}z`);
        solidCount += len;
        x = end;
        continue;
      }
      if (row[x] === "=") {
        if ((x + y) % 2 === 0) {
          ditherAParts.push(`M${x} ${y}h1v1h-1z`);
          ditherCount++;
        } else {
          ditherBParts.push(`M${x} ${y}h1v1h-1z`);
        }
      }
      x++;
    }
  }

  return {
    solid: solidParts.join(""),
    ditherA: ditherAParts.join(""),
    ditherB: ditherBParts.join(""),
    solidCount,
    ditherCount,
  };
}

export const COMPILED_NEON_ICONS: Record<NeonIconName, CompiledIcon> = Object.fromEntries(
  NEON_ICON_NAMES.map((name) => [name, compileGrid(NEON_ICON_GRIDS[name])]),
) as Record<NeonIconName, CompiledIcon>;

export interface NeonIconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: NeonIconName;
  /** Explicit CSS pixel size (16, 20, 32). Omit inside @haku/ui controls to inherit `svg-*`. */
  size?: number;
  /** Render the ordered Bayer dither interior fill (default true). */
  dither?: boolean;
  /** Active or hovered emphasis: intensifies dither and flips checkerboard parity when motion is allowed. */
  active?: boolean;
  /** Quantized 90-degree step (0-3) for pixel-aligned action cues like refresh. */
  quarterTurns?: number;
  /** Override reduced-motion detection (useful in prototypes alongside OS prefers-reduced-motion). */
  reducedMotion?: boolean;
}

/**
 * A 16x16 pixel icon drawn in `currentColor`: solid 1-cell contour with an ordered Bayer
 * checkerboard fill that echoes Haku's dithered charts and dividers.
 */
export function NeonIcon({
  name,
  size,
  dither = true,
  active = false,
  quarterTurns = 0,
  reducedMotion,
  className,
  style,
  ...props
}: NeonIconProps) {
  const osReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? osReduced;
  const compiled = COMPILED_NEON_ICONS[name];
  const shifted = active && !reduced;
  const degrees = reduced ? 0 : (quarterTurns % 4) * 90;

  const mergedStyle: CSSProperties | undefined =
    size !== undefined || degrees !== 0 || style
      ? {
          ...(size !== undefined ? { width: size, height: size } : null),
          ...(degrees !== 0 ? { transform: `rotate(${degrees}deg)` } : null),
          ...style,
        }
      : undefined;

  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="currentColor"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={cn("inline-block shrink-0", className)}
      style={mergedStyle}
      {...props}
    >
      {dither && compiled.ditherA && (
        <path
          d={compiled.ditherA}
          fillOpacity={shifted ? 0 : active ? 0.62 : 0.44}
        />
      )}
      {dither && compiled.ditherB && shifted && (
        <path d={compiled.ditherB} fillOpacity={0.62} />
      )}
      <path d={compiled.solid} />
    </svg>
  );
}

/** Zoomed 16x16 lattice breakdown for inspecting contour vs Bayer dither cells. */
export function NeonPixelGrid({
  name,
  dither = true,
  active = false,
  reducedMotion = false,
}: {
  name: NeonIconName;
  dither?: boolean;
  active?: boolean;
  reducedMotion?: boolean;
}) {
  const compiled = COMPILED_NEON_ICONS[name];
  const shifted = active && !reducedMotion;

  return (
    <svg
      viewBox="0 0 16 16"
      width={160}
      height={160}
      shapeRendering="crispEdges"
      aria-hidden="true"
      className="block shrink-0 border border-border bg-background"
    >
      <defs>
        <pattern id="neon-grid-cells" width="1" height="1" patternUnits="userSpaceOnUse">
          <path
            d="M 1 0 L 0 0 0 1"
            fill="none"
            stroke="var(--border)"
            strokeWidth="0.06"
          />
        </pattern>
      </defs>
      <rect width="16" height="16" fill="url(#neon-grid-cells)" />
      {dither && compiled.ditherA && (
        <path
          d={compiled.ditherA}
          fill="currentColor"
          fillOpacity={shifted ? 0 : active ? 0.62 : 0.44}
        />
      )}
      {dither && compiled.ditherB && shifted && (
        <path d={compiled.ditherB} fill="currentColor" fillOpacity={0.62} />
      )}
      <path d={compiled.solid} fill="currentColor" />
    </svg>
  );
}
