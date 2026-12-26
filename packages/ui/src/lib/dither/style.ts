// Derived from dithercn (MIT). See THIRD_PARTY_NOTICES.md.
import type { CSSProperties } from "react";

import { BAYER_4 } from "@haku/ui/lib/dither/matrices";
import { ditherMask } from "@haku/ui/lib/dither/pattern";
import { cssColor } from "@haku/ui/lib/dither/tokens";
import type { DitherColor, DitherColorName } from "@haku/ui/lib/dither/tokens";

/**
 * The style kit: fill variants and the default series palette.
 * Everything here is pure and server-safe.
 */

/**
 * How a shape is filled.
 * `gradient`: dense at the leading edge, thinning through dither levels.
 * `dotted`: a sparse staggered lattice of single cells.
 * `hatched`: diagonal lines one cell wide.
 * `solid`: flat colour.
 */
export type FillVariant = "gradient" | "dotted" | "hatched" | "solid";

/** The side of a shape where a gradient fill is densest. */
type FillEdge = "top" | "bottom" | "left" | "right";

/**
 * Series colours in order: distinct hues, so two or more series never
 * rely on texture alone.
 */
export const SERIES_COLORS = [
  "ink",
  "orange",
  "green",
  "pink",
  "purple",
  "blue",
  "red",
  "grey",
] as const satisfies readonly [DitherColorName, ...DitherColorName[]];

/** The colour of series `index`: its own, or the next palette colour. */
export const seriesColor = (color: DitherColor | undefined, index: number) =>
  color ?? SERIES_COLORS[index % SERIES_COLORS.length] ?? "ink";

/** Write one SVG path covering the inked cells of a grid, in cell units. */
const cellsPath = (width: number, height: number, inked: (x: number, y: number) => boolean) => {
  let path = "";
  for (let y = 0; y < height; y += 1) {
    let start = -1;
    for (let x = 0; x <= width; x += 1) {
      const on = x < width && inked(x, y);
      if (on && start === -1) {
        start = x;
      } else if (!on && start !== -1) {
        path += `M${start} ${y}h${x - start}v1h${start - x}z`;
        start = -1;
      }
    }
  }
  return path;
};

/** One tile of a texture: its side in cells and the inked cells as a path. */
interface FillTile {
  size: number;
  path: string;
}

// Dots on a staggered lattice: every other cell, rows offset by one.
const DOTTED: FillTile = {
  path: cellsPath(4, 4, (x, y) => y % 2 === 0 && (x + y / 2) % 2 === 0),
  size: 4,
};

// Rising diagonals, one cell wide, four cells apart.
const HATCHED: FillTile = {
  path: cellsPath(4, 4, (x, y) => (x + y) % 4 === 3),
  size: 4,
};

/** The repeating tile of a textured variant. */
const fillTile = (variant: "dotted" | "hatched"): FillTile =>
  variant === "dotted" ? DOTTED : HATCHED;

interface RampOptions {
  /** Side where the ramp is densest. */
  edge: FillEdge;
  /** Length of the fade in cells. */
  length: number;
  /** Coverage at the edge, 0 to 1. */
  from: number;
  /** Coverage at the far end of the fade, 0 to 1. */
  to: number;
}

interface RampTile {
  /** Tile width in cells. */
  width: number;
  /** Tile height in cells. */
  height: number;
  path: string;
}

const rampCache = new Map<string, RampTile>();

/**
 * A dithered ramp: coverage falls linearly from `from` at `edge` to `to`
 * over `length` cells, then holds. The tile is one matrix wide across the
 * ramp, and its length is rounded up to whole matrices so it lines up with
 * a plain dither.
 */
const ditherRamp = ({ edge, length, from, to }: RampOptions): RampTile => {
  const key = `${edge}:${length}:${from}:${to}`;
  const cached = rampCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const { size, thresholds } = BAYER_4;
  const fade = Math.max(1, Math.round(length));
  const along = Math.ceil(Math.max(fade, length) / size) * size;
  const vertical = edge === "top" || edge === "bottom";
  const width = vertical ? size : along;
  const height = vertical ? along : size;
  const levelAt = (index: number) => {
    const step = edge === "top" || edge === "left" ? index : along - 1 - index;
    return step >= fade ? to : from + (to - from) * ((step + 0.5) / fade);
  };
  const tile: RampTile = {
    height,
    path: cellsPath(
      width,
      height,
      (x, y) => levelAt(vertical ? y : x) > (thresholds[(y % size) * size + (x % size)] ?? 1),
    ),
    width,
  };
  rampCache.set(key, tile);
  return tile;
};

const svgUrl = (width: number, height: number, path: string) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><path d="${path}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};

const EDGE_POSITION = {
  bottom: "left bottom",
  left: "left top",
  right: "right top",
  top: "left top",
} as const satisfies Record<FillEdge, string>;

interface FillStyleOptions {
  /** Colour, a palette name or any CSS colour. Default `ink`. */
  color?: DitherColor;
  /** Cell size: CSS pixels or any CSS length. Default `var(--dither-cell)`. */
  cell?: number | string;
  /** Gradient only: the dense side. Default `bottom`. */
  edge?: FillEdge;
  /** Gradient only: length of the fade in cells. Default 24. */
  length?: number;
  /** Gradient only: coverage at the edge. Default 1. */
  from?: number;
  /** Gradient only: coverage past the fade. Default 0.0625 (one cell in 16). */
  to?: number;
}

const times = (cell: number | string, count: number) =>
  typeof cell === "number" ? `${cell * count}px` : `calc(${cell} * ${count})`;

/**
 * Inline styles that paint an element with a fill variant: a background
 * colour and, for every variant but `solid`, a tiled CSS mask. The element
 * needs a size; children are masked too, so put content in a sibling.
 *
 * ```tsx
 * <div className="absolute inset-0" style={fillStyle("gradient", { color: "green", edge: "left" })} />
 * ```
 */
export const fillStyle = (
  variant: FillVariant,
  {
    color = "ink",
    cell = "var(--dither-cell)",
    edge = "bottom",
    length = 24,
    from = 1,
    to = 0.0625,
  }: FillStyleOptions = {},
): CSSProperties => {
  const backgroundColor = cssColor(color);
  if (variant === "solid") {
    return { backgroundColor };
  }
  if (variant === "dotted" || variant === "hatched") {
    const { size, path } = fillTile(variant);
    const image = svgUrl(size, size, path);
    const tile = times(cell, size);
    return {
      WebkitMaskImage: image,
      WebkitMaskSize: tile,
      backgroundColor,
      maskImage: image,
      maskSize: tile,
    };
  }
  // A ramp along the edge, unioned with the plain floor level. Bayer sets
  // nest, so the union is exact where both are anchored to the same edge.
  const ramp = ditherRamp({ edge, from, length, to });
  const { size } = BAYER_4;
  const image = `${svgUrl(ramp.width, ramp.height, ramp.path)}, ${ditherMask(to)}`;
  const size2 = `${times(cell, ramp.width)} ${times(cell, ramp.height)}, ${times(cell, size)}`;
  const repeat = `${edge === "top" || edge === "bottom" ? "repeat-x" : "repeat-y"}, repeat`;
  const position = `${EDGE_POSITION[edge]}, ${EDGE_POSITION[edge]}`;
  return {
    WebkitMaskImage: image,
    WebkitMaskPosition: position,
    WebkitMaskRepeat: repeat,
    WebkitMaskSize: size2,
    backgroundColor,
    maskImage: image,
    maskPosition: position,
    maskRepeat: repeat,
    maskSize: size2,
  };
};
