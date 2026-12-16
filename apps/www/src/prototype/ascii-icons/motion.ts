// The motion each ASCII icon plays, and how one frame of an icon is drawn on a canvas.
import { ICON_COVERAGE, ICON_COVERAGE_SMALL, type AsciiIconName } from "./coverage";

/** The characters of the landing page field, from empty to densest. */
const LEVELS = [" ", "·", ":", "-", "=", "+", "@"];
/** The motions are written on the full grid's 20 × 14 cells. */
export const GRID = { cols: 20, rows: 14 };
/** One cell in canvas units, at the landing page's 14 × 20 proportion. */
export const CELL = { width: 7, height: 10 };

/**
 * The two drawings of every icon. `full` is the detailed 20 × 14 grid, drawn inside rows 1–12 and
 * columns 1–18. `small` is a 12 × 8 grid with simpler shapes and only solid characters, for icons
 * too small for the full grid's characters to read. Both map their cells onto the 24-unit icon
 * square, so one motion drives either.
 */
export type Variant = "full" | "small";
const VARIANTS = {
  full: {
    cols: 20,
    rows: 14,
    view: { col: 1, row: 1, cols: 18, rows: 12 },
    origin: -1.5,
    span: 27,
    font: 8.4,
  },
  small: {
    cols: 12,
    rows: 8,
    view: { col: 0, row: 0, cols: 12, rows: 8 },
    origin: 1.5,
    span: 21,
    font: 9.6,
  },
} as const;
export const viewOf = (variant: Variant) => VARIANTS[variant].view;
export const gridOf = (variant: Variant) => VARIANTS[variant];

/** Cell coverage, 0 to 1, decoded once per icon and variant from its base-36 rows. */
const decoded = new Map<string, number[][]>();
function coverage(name: AsciiIconName, variant: Variant): number[][] {
  const key = `${variant}:${name}`;
  let grid = decoded.get(key);
  if (!grid) {
    const rows = variant === "full" ? ICON_COVERAGE[name] : ICON_COVERAGE_SMALL[name];
    grid = rows.map((row) => row.split("").map((ch) => parseInt(ch, 36) / 35));
    decoded.set(key, grid);
  }
  return grid;
}

/** Solid core, one edge character, or nothing; the small grid keeps only the two solid steps. */
const level = (v: number, variant: Variant) =>
  variant === "small"
    ? v >= 0.42
      ? 6
      : v >= 0.22
        ? 5
        : 0
    : v >= 0.5
      ? 6
      : v >= 0.28
        ? 5
        : v >= 0.14
          ? 2
          : 0;

/** A cell of `variant` to the full grid's cell coordinates, and back. */
const full = VARIANTS.full;
function toFull(variant: Variant, x: number, y: number): [number, number] {
  const g = VARIANTS[variant];
  const ux = g.origin + ((x + 0.5) * g.span) / g.cols;
  const uy = g.origin + ((y + 0.5) * g.span) / g.rows;
  return [
    ((ux - full.origin) * full.cols) / full.span - 0.5,
    ((uy - full.origin) * full.rows) / full.span - 0.5,
  ];
}
function fromFull(variant: Variant, x: number, y: number): [number, number] {
  const g = VARIANTS[variant];
  const ux = full.origin + ((x + 0.5) * full.span) / full.cols;
  const uy = full.origin + ((y + 0.5) * full.span) / full.rows;
  return [((ux - g.origin) * g.cols) / g.span - 0.5, ((uy - g.origin) * g.rows) / g.span - 0.5];
}

// ---- the motion vocabulary; `p` runs from 0 to 1 over one play ----
type Map2 = (x: number, y: number) => [number, number];
type Layer = { map: Map2; r0: number; r1: number; c0: number; c1: number; a: number };

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
const hump = (p: number) => Math.sin(Math.PI * clamp(p));
const swing = (p: number, n: number) => Math.sin(2 * Math.PI * n * p) * (1 - p);
const stagger = (p: number, i: number, step: number) => clamp((p - i * step) / (1 - 2 * step));
const still: Map2 = (x, y) => [x, y];
const shift =
  (dx: number, dy: number): Map2 =>
  (x, y) => [x - dx, y - dy];
const rot = (deg: number, cx: number, cy: number): Map2 => {
  const a = (-deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return (x, y) => {
    const dx = (x - cx) * CELL.width;
    const dy = (y - cy) * CELL.height;
    return [cx + (dx * c - dy * s) / CELL.width, cy + (dx * s + dy * c) / CELL.height];
  };
};
const scale =
  (sx: number, sy: number, cx: number, cy: number): Map2 =>
  (x, y) => [cx + (x - cx) / sx, cy + (y - cy) / sy];
const chain =
  (...maps: Map2[]): Map2 =>
  (x, y) =>
    maps.reduce<[number, number]>(([a, b], m) => m(a, b), [x, y]);
/** One moving part of an icon: the source rows and columns it owns, and its brightness. */
const part = (map: Map2, own: Partial<Omit<Layer, "map">> = {}): Layer => ({
  map,
  r0: 0,
  r1: GRID.rows - 1,
  c0: 0,
  c1: GRID.cols - 1,
  a: 1,
  ...own,
});
const CX = 9.5;
const CY = 6.5;

const MOTION: Record<AsciiIconName, (p: number) => Layer[]> = {
  home: (p) => [part(shift(0, -1.3 * hump(p)))],
  mail: (p) => [part(shift(1.4 * swing(p, 2), 0))],
  search: (p) => [
    part(
      shift(1.3 * Math.sin(2 * Math.PI * p) * hump(p), -0.8 * Math.sin(4 * Math.PI * p) * hump(p)),
    ),
  ],
  user: (p) => [part(shift(0, 0.9 * hump(p * 2)))],
  settings: (p) => [part(rot(90 * ease(p), CX, CY))],
  heart: (p) => {
    const b = 1 + 0.2 * Math.max(0, Math.sin(4 * Math.PI * p)) * (1 - p * 0.5);
    return [part(scale(b, b, CX, CY))];
  },
  star: (p) => [
    part(
      chain(rot(20 * swing(p, 1.5), CX, CY), scale(1 + 0.14 * hump(p), 1 + 0.14 * hump(p), CX, CY)),
    ),
  ],
  lock: (p) => [part(shift(0, -1.4 * hump(p)), { r1: 4 }), part(still, { r0: 5 })],
  calendar: (p) => [part(rot(9 * swing(p, 2), CX, 2))],
  folder: (p) => [
    part(chain(shift(0, -1.1 * hump(p)), rot(-8 * hump(p), 3, 3.5)), { r1: 3 }),
    part(still, { r0: 4 }),
  ],
  trash: (p) => [
    part(chain(shift(0, -1.6 * hump(p)), rot(-10 * hump(p), 3, 3)), { r1: 4 }),
    part(still, { r0: 5 }),
  ],
  bell: (p) => [
    part(rot(24 * swing(p, 2.5), CX, 1.5), { r1: 10 }),
    part(rot(34 * swing(Math.max(0, p - 0.06), 2.5), CX, 1.5), { r0: 11 }),
  ],
  cloud: (p) => [part(shift(1.6 * Math.sin(2 * Math.PI * p), 0))],
  send: (p) => {
    if (p < 0.5) {
      const k = ease(p * 2);
      return [part(shift(9 * k, -7 * k))];
    }
    const k = 1 - ease((p - 0.5) * 2);
    return [part(shift(-9 * k, 7 * k))];
  },
  inbox: (p) => [part(shift(0, -1.2 * Math.abs(Math.sin(3 * Math.PI * p)) * (1 - p)))],
  attachment: (p) => [part(rot(16 * swing(p, 2), CX, CY))],
  download: (p) => [part(shift(0, 1.4 * hump(p)), { r1: 9 }), part(still, { r0: 10 })],
  upload: (p) => [part(shift(0, -1.4 * hump(p)), { r1: 9 }), part(still, { r0: 10 })],
  check: (p) => [part(still, { c1: Math.floor(ease(p) * (GRID.cols + 1)) - 1 })],
  close: (p) => [part(rot(90 * ease(p), CX, CY))],
  "arrow-right": (p) => [part(shift(2.2 * (hump(p * 2) + 0.6 * hump(p * 2 - 1)), 0))],
  menu: (p) =>
    [3, 6, 9].map((r, i) => part(shift(1.8 * hump(stagger(p, i, 0.15)), 0), { r0: r, r1: r + 1 })),
  more: (p) =>
    [
      [3, 6],
      [8, 11],
      [13, 16],
    ].map(([c0 = 0, c1 = 0], i) => part(shift(0, -1.3 * hump(stagger(p, i, 0.18))), { c0, c1 })),
  edit: (p) => [
    part(
      shift(0.9 * Math.sin(6 * Math.PI * p) * hump(p), -0.5 * Math.cos(6 * Math.PI * p) * hump(p)),
    ),
  ],
  globe: (p) => {
    const s = Math.cos(2 * Math.PI * ease(p));
    return [part(scale(Math.abs(s) < 0.06 ? 0.06 : s, 1, CX, CY))];
  },
  shield: (p) => [part(scale(1 + 0.16 * hump(p), 1 + 0.16 * hump(p), CX, CY))],
  key: (p) => [part(rot(-38 * hump(p), 7, 8.6))],
  server: (p) => {
    const on = Math.sin(6 * Math.PI * p) > 0;
    return [part(still, { r1: 5, a: on ? 1 : 0.45 }), part(still, { r0: 6, a: on ? 0.45 : 1 })];
  },
};

/** Bilinear coverage at a fractional cell, keeping only the taps `keep` allows. */
function bilinear(
  cov: number[][],
  sx: number,
  sy: number,
  keep: (cx: number, cy: number) => boolean,
) {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const taps: [number, number, number][] = [
    [x0, y0, (1 - fx) * (1 - fy)],
    [x0 + 1, y0, fx * (1 - fy)],
    [x0, y0 + 1, (1 - fx) * fy],
    [x0 + 1, y0 + 1, fx * fy],
  ];
  let v = 0;
  for (const [cx, cy, w] of taps) if (w > 0 && keep(cx, cy)) v += (cov[cy]?.[cx] ?? 0) * w;
  return v;
}
const owns = (layer: Layer, cx: number, cy: number) =>
  cy >= layer.r0 && cy <= layer.r1 && cx >= layer.c0 && cx <= layer.c1;

/** The still icon's coverage at an output cell, through one layer of its motion. */
function sample(cov: number[][], variant: Variant, layer: Layer, x: number, y: number) {
  if (variant === "full") {
    const [sx, sy] = layer.map(x, y);
    return bilinear(cov, sx, sy, (cx, cy) => owns(layer, cx, cy)) * layer.a;
  }
  // The motion runs on the full grid: carry the cell there, move it, and carry it back.
  const [fx, fy] = layer.map(...toFull(variant, x, y));
  if (!owns(layer, Math.round(fx), Math.round(fy))) return 0;
  const [sx, sy] = fromFull(variant, fx, fy);
  return bilinear(cov, sx, sy, () => true) * layer.a;
}

export type Frame = {
  /** Seconds since the icon began to assemble; scrambled while young. */
  age: number;
  /** Progress through the icon's motion, 0 to 1, or null when it is at rest. */
  play: number | null;
  /** Position of the shimmer band, or null for none. */
  shimmer: number | null;
  /** One random number per cell, fixed for the icon, so cells settle at different times. */
  jitter: number[][];
  /** Each view cell's recent coverage, kept between frames so a moving icon leaves a trail. */
  trail: Float32Array;
  /** The pointer in view cells, when it is near enough to light the icon, or null. */
  pointer: { x: number; y: number } | null;
  /** A ring spreading from a click: its centre in view cells and its age in seconds, or null. */
  ripple: { x: number; y: number; t: number } | null;
  /** Whether a stray cell now and then flickers through the ramp, to keep an icon alive. */
  sparkle: boolean;
};

/** How long assembling takes: the last cell settles by this many seconds. */
export const ASSEMBLE_SECONDS = 0.6;
/** How long a click's ring takes to spread and fade. */
export const RIPPLE_SECONDS = 0.9;
/** How much of a cell's coverage its trail keeps from one frame to the next. */
const TRAIL_KEEP = 0.72;

/**
 * Draws one frame of `name` into a canvas sized to the variant's view, in `color`. Returns whether
 * a trail is still fading, so the caller keeps drawing until it has gone.
 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  name: AsciiIconName,
  variant: Variant,
  frame: Frame,
  color: string,
  /** Draw each cell as a square dot sized by its density, for icons too small for glyphs. */
  dots = false,
  /** The canvas's own font family, so the glyphs match the page's monospace face. */
  family = '"Commit Mono", ui-monospace, monospace',
) {
  const g = VARIANTS[variant];
  const view = g.view;
  const cov = coverage(name, variant);
  const layers = frame.play === null ? [part(still)] : MOTION[name](frame.play);
  ctx.clearRect(0, 0, view.cols * CELL.width, view.rows * CELL.height);
  ctx.font = `700 ${g.font}px ${family}`;
  ctx.textAlign = "center";
  ctx.fillStyle = color;
  /** One mark: the ramp character, or a dot whose side grows with the ramp step. */
  const mark = (lvl: number, x: number, y: number) => {
    if (!dots) return ctx.fillText(LEVELS[lvl] ?? "@", x, y);
    const side = CELL.width * (lvl >= 6 ? 0.9 : lvl >= 5 ? 0.6 : 0.35);
    ctx.fillRect(x - side / 2, y - CELL.height / 2 + 2 - side / 2, side, side);
  };
  let fading = false;
  for (let r = 0; r < view.rows; r += 1) {
    for (let c = 0; c < view.cols; c += 1) {
      const row = r + view.row;
      const col = c + view.col;
      const x = c * CELL.width + CELL.width / 2;
      const y = (r + 1) * CELL.height - 2;
      const settle =
        (c / view.cols + r / view.rows) * 0.35 + (frame.jitter[row]?.[col] ?? 0) * 0.25;
      if (frame.age < settle) {
        if ((cov[row]?.[col] ?? 0) < 0.03 && Math.random() > 0.12) continue;
        ctx.globalAlpha = 0.35 + 0.4 * Math.random();
        mark(1 + Math.floor(Math.random() * 6), x, y);
        continue;
      }
      let v = 0;
      for (const layer of layers) v = Math.max(v, sample(cov, variant, layer, col, row));
      const i = r * view.cols + c;
      const ghost = Math.max(v, (frame.trail[i] ?? 0) * TRAIL_KEEP);
      frame.trail[i] = ghost;
      if (ghost - v > 0.04) fading = true;
      let lvl = level(v, variant);
      let lift = 0;
      if (frame.shimmer !== null) {
        lift = clamp(
          1 - Math.abs((c / view.cols) * 0.7 + (r / view.rows) * 0.3 - frame.shimmer) / 0.12,
        );
      }
      // The pointer lights the cells around it, wider across than down, like the cell itself.
      if (frame.pointer) {
        const d = Math.hypot((c - frame.pointer.x) * 0.7, r - frame.pointer.y);
        lift = Math.max(lift, clamp(1 - d / (variant === "full" ? 3.2 : 2.2)));
      }
      // A click's ring passes through the icon as one band of raised cells.
      let ring = 0;
      if (frame.ripple) {
        const d = Math.hypot((c - frame.ripple.x) * 0.7, r - frame.ripple.y);
        const radius = (frame.ripple.t / RIPPLE_SECONDS) * view.cols * 0.75;
        ring = clamp(1 - Math.abs(d - radius) / 1.3) * (1 - frame.ripple.t / RIPPLE_SECONDS);
        lift = Math.max(lift, ring);
      }
      // The full grid steps its edges up the ramp and lets dust show; the small one only brightens.
      if (lift > 0) {
        if (variant === "full") {
          if (lvl === 0 && v > 0.02 && lift > 0.4) lvl = 1;
          else if (lvl > 0 && lvl < 6) lvl = Math.min(6, lvl + Math.round(lift * 2));
        } else if (lvl === 5 && lift > 0.5) lvl = 6;
      }
      if (frame.sparkle && lvl >= 5 && Math.random() < 0.012)
        lvl = 1 + Math.floor(Math.random() * 5);
      if (lvl > 0) {
        ctx.globalAlpha = lvl === 6 ? 0.82 + 0.18 * lift : 0.7 + 0.3 * lift;
        mark(lvl, x, y);
      } else if (ring > 0.35) {
        // Empty cells on the ring show it as a faint wave.
        ctx.globalAlpha = 0.5 * ring;
        mark(ring > 0.7 ? 3 : 2, x, y);
      } else if (ghost - v > 0.14) {
        // A moving icon leaves a faint trail where it just was.
        ctx.globalAlpha = 0.25 + 0.35 * clamp((ghost - v) * 1.5);
        mark(ghost - v > 0.4 ? 2 : 1, x, y);
      }
    }
  }
  ctx.globalAlpha = 1;
  return fading;
}
