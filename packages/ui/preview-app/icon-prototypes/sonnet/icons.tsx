// PROTOTYPE (#210), Sonnet's take: 1-bit pixel icons on a 16×16 grid, hand-drawn as text.
// `sil` is a filled silhouette (its 1px outline is derived), `ink` is hand-placed pixels,
// `fills` flood-fills an enclosed area with the ordered 4×4 dither (the second "layer").
import { useId } from "react";

export type SonnetIconName =
  | "copy"
  | "search"
  | "refresh"
  | "globe"
  | "delete"
  | "mail"
  | "inbox"
  | "settings"
  | "filter"
  | "eye"
  | "eye-off"
  | "sidebar"
  | "check";

type Def = {
  /** Silhouette: `S` is inside the shape; the 1px boundary becomes ink. */
  sil?: string[];
  /** Hand-placed ink: `#` is on. */
  ink?: string[];
  /** Dither fills: [x, y, level 0..1] flood-fills the off pixels around (x, y). */
  fills?: [number, number, number][];
  /** A diagonal slash with a 1px gap either side (eye-off). */
  slash?: boolean;
};

const DEFS: Record<SonnetIconName, Def> = {
  copy: {
    ink: [
      "................",
      ".#########......",
      ".#.......#......",
      ".#.......#......",
      ".#..............",
      ".#....#########.",
      ".#....#.......#.",
      ".#....#.......#.",
      ".#....#.......#.",
      ".#....#.......#.",
      ".#....#.......#.",
      ".####.#.......#.",
      "......#.......#.",
      "......#.......#.",
      "......#########.",
      "................",
    ],
    fills: [[10, 9, 0.25]],
  },
  search: {
    ink: [
      "................",
      "....####........",
      "...#....#.......",
      "..#......#......",
      ".#........#.....",
      ".#........#.....",
      ".#........#.....",
      ".#........#.....",
      "..#......#......",
      "...#....#.......",
      "....####.##.....",
      "..........##....",
      "...........##...",
      "............##..",
      ".............##.",
      "................",
    ],
    fills: [[5, 5, 0.25]],
  },
  refresh: {
    ink: [
      ".........#......",
      ".........##.....",
      ".....#######....",
      "....#....##.....",
      "...#.....#......",
      "..#..........#..",
      "..#..........#..",
      "..#..........#..",
      "..#..........#..",
      "..#..........#..",
      "..#..........#..",
      "...#........#...",
      "....#......#....",
      ".....######.....",
      "................",
      "................",
    ],
  },
  globe: {
    ink: [
      "................",
      ".....######.....",
      "...###....###...",
      "..#..#....#..#..",
      "..#.#......#.#..",
      ".#..#......#..#.",
      ".#..#......#..#.",
      ".##############.",
      ".#..#......#..#.",
      ".#..#......#..#.",
      ".#..#......#..#.",
      "..#.#......#.#..",
      "..#..#....#..#..",
      "...###....###...",
      ".....######.....",
      "................",
    ],
    fills: [
      [7, 4, 0.25],
      [7, 10, 0.25],
    ],
  },
  delete: {
    ink: [
      "................",
      ".....######.....",
      ".....#....#.....",
      "..############..",
      "...#........#...",
      "...#........#...",
      "...#..#..#..#...",
      "...#..#..#..#...",
      "...#..#..#..#...",
      "...#..#..#..#...",
      "...#..#..#..#...",
      "...#..#..#..#...",
      "...#........#...",
      "...#........#...",
      "....########....",
      "................",
    ],
  },
  mail: {
    ink: [
      "................",
      "................",
      "................",
      ".##############.",
      ".##..........##.",
      ".#.##......##.#.",
      ".#...##..##...#.",
      ".#.....##.....#.",
      ".#............#.",
      ".#............#.",
      ".#............#.",
      ".#............#.",
      ".##############.",
      "................",
      "................",
      "................",
    ],
    fills: [[7, 5, 0.25]],
  },
  inbox: {
    ink: [
      "................",
      "................",
      ".##############.",
      ".#............#.",
      ".#............#.",
      ".#............#.",
      ".#............#.",
      ".#............#.",
      ".####......####.",
      ".#..#......#..#.",
      ".#..########..#.",
      ".#............#.",
      ".#............#.",
      ".##############.",
      "................",
      "................",
    ],
    fills: [[7, 5, 0.25]],
  },
  settings: {
    sil: [
      "......SSSS......",
      "......SSSS......",
      "...SS.SSSS.SS...",
      "..SSSSSSSSSSSS..",
      "...SSSSSSSSSS...",
      "...SSSSSSSSSS...",
      "SSSSSS....SSSSSS",
      "SSSSSS....SSSSSS",
      "SSSSSS....SSSSSS",
      "SSSSSS....SSSSSS",
      "...SSSSSSSSSS...",
      "...SSSSSSSSSS...",
      "..SSSSSSSSSSSS..",
      "...SS.SSSS.SS...",
      "......SSSS......",
      "......SSSS......",
    ],
    fills: [[4, 4, 0.25]],
  },
  filter: {
    sil: [
      "................",
      "................",
      ".SSSSSSSSSSSSSS.",
      ".SSSSSSSSSSSSSS.",
      "..SSSSSSSSSSSS..",
      "...SSSSSSSSSS...",
      "....SSSSSSSS....",
      ".....SSSSSS.....",
      "......SSSS......",
      "......SSSS......",
      "......SSSS......",
      "......SSSS......",
      "......SSSS......",
      "......SSSS......",
      "................",
      "................",
    ],
    fills: [[8, 4, 0.25]],
  },
  eye: {
    sil: [
      "................",
      "................",
      "................",
      ".....SSSSSS.....",
      "...SSSSSSSSSS...",
      "..SSSSSSSSSSSS..",
      ".SSSSSSSSSSSSSS.",
      "SSSSSSSSSSSSSSSS",
      "SSSSSSSSSSSSSSSS",
      ".SSSSSSSSSSSSSS.",
      "..SSSSSSSSSSSS..",
      "...SSSSSSSSSS...",
      ".....SSSSSS.....",
      "................",
      "................",
      "................",
    ],
    ink: [
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      ".......##.......",
      "......####......",
      "......####......",
      ".......##.......",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
    ],
    fills: [[3, 7, 0.25]],
  },
  "eye-off": {
    sil: [
      "................",
      "................",
      "................",
      ".....SSSSSS.....",
      "...SSSSSSSSSS...",
      "..SSSSSSSSSSSS..",
      ".SSSSSSSSSSSSSS.",
      "SSSSSSSSSSSSSSSS",
      "SSSSSSSSSSSSSSSS",
      ".SSSSSSSSSSSSSS.",
      "..SSSSSSSSSSSS..",
      "...SSSSSSSSSS...",
      ".....SSSSSS.....",
      "................",
      "................",
      "................",
    ],
    ink: [
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      ".......##.......",
      "......####......",
      "......####......",
      ".......##.......",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
    ],
    slash: true,
  },
  sidebar: {
    ink: [
      "................",
      "................",
      ".##############.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".#...#........#.",
      ".##############.",
      "................",
      "................",
    ],
    fills: [[3, 6, 0.5]],
  },
  // Not one of the twelve: the state a copy button swaps to (CopyField, CodeBlock).
  check: {
    ink: [
      "................",
      "................",
      "................",
      "................",
      "............##..",
      "...........##...",
      "..........##....",
      ".........##.....",
      "..##....##......",
      "...##..##.......",
      "....####........",
      ".....##.........",
      "................",
      "................",
      "................",
      "................",
    ],
  },
};

const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;

const N = 16;
type Grid = boolean[][];
const blank = (): Grid => Array.from({ length: N }, () => Array<boolean>(N).fill(false));

function build(def: Def): { ink: Grid; dither: Grid } {
  const ink = blank();
  const dither = blank();

  if (def.sil) {
    const s = def.sil.map((r) => [...r].map((c) => c === "S"));
    const at = (x: number, y: number) => s[y]?.[x] === true;
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++)
        if (at(x, y) && !(at(x - 1, y) && at(x + 1, y) && at(x, y - 1) && at(x, y + 1)))
          ink[y]![x] = true;
  }
  def.ink?.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === "#") ink[y]![x] = true;
    }),
  );
  if (def.slash) {
    for (let x = 2; x <= 13; x++) {
      const y = 15 - x;
      for (const dx of [-1, 1]) if (ink[y]?.[x + dx] !== undefined) ink[y]![x + dx] = false;
    }
    for (let x = 2; x <= 13; x++) ink[15 - x]![x] = true;
  }
  for (const [sx, sy, level] of def.fills ?? []) {
    const seen = blank();
    const stack: [number, number][] = [[sx, sy]];
    while (stack.length > 0) {
      const [x, y] = stack.pop()!;
      if (x < 0 || y < 0 || x >= N || y >= N || ink[y]![x] || seen[y]![x]) continue;
      seen[y]![x] = true;
      if (BAYER[y % 4]![x % 4]! < level * 16) dither[y]![x] = true;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }
  return { ink, dither };
}

/** One path of merged horizontal runs, so a whole icon is two <path>s. */
function toPath(g: Grid): string {
  let d = "";
  for (let y = 0; y < N; y++) {
    let x = 0;
    while (x < N) {
      if (!g[y]![x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < N && g[y]![x]) x++;
      d += `M${start} ${y}h${x - start}v1h-${x - start}z`;
    }
  }
  return d;
}

const CACHE = new Map<SonnetIconName, { ink: string; dither: string }>();
function paths(name: SonnetIconName) {
  let hit = CACHE.get(name);
  if (!hit) {
    const { ink, dither } = build(DEFS[name]);
    hit = { ink: toPath(ink), dither: toPath(dither) };
    CACHE.set(name, hit);
  }
  return hit;
}

export const ICON_NAMES: SonnetIconName[] = [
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
];

export const ICON_CSS = `
@media (prefers-reduced-motion: no-preference) {
  .hk-draw { animation: hk-draw 320ms steps(8, end) both; }
  .hk-turn { animation: hk-turn 800ms steps(4, end) infinite; }
}
@keyframes hk-draw { from { clip-path: inset(0 0 100% 0); } to { clip-path: inset(0 0 0 0); } }
@keyframes hk-turn { to { transform: rotate(360deg); } }
`;

/**
 * Pixel size should be a whole multiple of 16 (16, 32) so every cell lands on whole device pixels.
 * `dither` is the second layer: it reads as texture from about 24px up, and as noise below that.
 */
export function SonnetIcon({
  name,
  size = 16,
  dither,
  motion,
  title,
}: {
  name: SonnetIconName;
  size?: number;
  dither?: boolean;
  /** `draw`: the icon scans in row by row once; `turn`: quarter turns while busy. */
  motion?: "draw" | "turn" | undefined;
  title?: string;
}) {
  const id = useId();
  const p = paths(name);
  const showDither = dither ?? size >= 24;
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="currentColor"
      shapeRendering="crispEdges"
      aria-labelledby={title ? id : undefined}
      aria-hidden={title ? undefined : true}
      className={motion ? (motion === "draw" ? "hk-draw" : "hk-turn") : undefined}
      // Inline size beats the `[&_svg]:size-4` rule of sidebar rows: a pixel icon needs whole pixels.
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      {title && <title id={id}>{title}</title>}
      <path d={p.ink} />
      {showDither && p.dither && <path d={p.dither} />}
    </svg>
  );
}
