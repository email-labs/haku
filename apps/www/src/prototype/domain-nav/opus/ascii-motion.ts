// PROTOTYPE (#273): the motion each page icon plays, and how one frame of it is drawn. Throwaway; never merge to main.
// From the ASCII icon prototype on feat/ascii-icons-prototype (#210).
import { SHAPES, type PageKey, type ShapeName } from "./ascii-icons";

/** The characters of the landing page field, from empty to densest. */
const LEVELS = [" ", "·", ":", "-", "=", "+", "@"];
/** The motions are written on the full grid's 20 × 14 cells. */
export const GRID = { cols: 20, rows: 14 };
/** One cell in canvas units, at the landing page's 14 × 20 proportion. */
export const CELL = { width: 7, height: 10 };

/** What is drawn of the grid: every icon leaves its outermost cells empty. */
export const VIEW = { col: 1, row: 1, cols: 18, rows: 12 };
const FONT = 8.4;

/** Cell coverage, 0 to 1, decoded once per shape from its base-36 rows. */
const decoded = new Map<ShapeName, number[][]>();
function coverage(name: ShapeName): number[][] {
  let grid = decoded.get(name);
  if (!grid) {
    grid = SHAPES[name].map((row) => row.split("").map((ch) => parseInt(ch, 36) / 35));
    decoded.set(name, grid);
  }
  return grid;
}

/** Solid core, one edge character, or nothing. */
const level = (v: number) => (v >= 0.5 ? 6 : v >= 0.28 ? 5 : v >= 0.14 ? 2 : 0);

// ---- the motion vocabulary; `p` runs from 0 to 1 over one play ----
type Map2 = (x: number, y: number) => [number, number];
type Layer = {
  map: Map2;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
  a: number;
  from?: ShapeName;
};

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

const MOTION: Record<PageKey, (p: number) => Layer[]> = {
  accounts: (p) => [part(shift(1.4 * swing(p, 2), 0))],
  domains: (p) => {
    const s = Math.cos(2 * Math.PI * ease(p));
    return [part(scale(Math.abs(s) < 0.06 ? 0.06 : s, 1, CX, CY))];
  },
  sending: (p) => {
    if (p < 0.5) {
      const k = ease(p * 2);
      return [part(shift(9 * k, -7 * k))];
    }
    const k = 1 - ease((p - 0.5) * 2);
    return [part(shift(-9 * k, 7 * k))];
  },
  // The bars drop and grow back to their readings, one after another.
  metrics: (p) => [
    part(still, { r0: 11 }),
    ...[3, 8, 13].map((c0, i) => {
      const height = Math.max(0.04, 1 - hump(stagger(p, i, 0.15)));
      return part(scale(1, height, CX, 10.5), { r1: 10, c0, c1: c0 + 3 });
    }),
  ],
  // The cursor blinks.
  logs: (p) => [
    part(still, { r1: 6 }),
    part(still, { r0: 7, c1: 9 }),
    part(still, { r0: 7, c0: 14 }),
    part(still, { r0: 8, c0: 10, c1: 13 }),
    part(still, { r0: 7, r1: 7, c0: 10, c1: 13, a: Math.cos(6 * Math.PI * p) >= 0 ? 1 : 0 }),
  ],
  "api-keys": (p) => [part(rot(-38 * hump(p), 7, 8.6))],
  // Each knob slides away along its line and back.
  settings: (p) => [
    part(still),
    ...[6, -7, 5].map((reach, i) =>
      part(shift(reach * hump(stagger(p, i, 0.12)), 0), {
        r0: 1 + i * 4,
        r1: 3 + i * 4,
        from: "settings-knobs",
      }),
    ),
  ],
  "deployment-settings": (p) => {
    // The two machines take turns, and both are lit at rest.
    const beat = p === 0 || p >= 1 ? 0 : Math.sin(6 * Math.PI * p);
    return [
      part(still, { r1: 6, a: beat < 0 ? 0.45 : 1 }),
      part(still, { r0: 7, a: beat > 0 ? 0.45 : 1 }),
    ];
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
function sample(name: PageKey, layer: Layer, x: number, y: number) {
  const [sx, sy] = layer.map(x, y);
  return bilinear(coverage(layer.from ?? name), sx, sy, (cx, cy) => owns(layer, cx, cy)) * layer.a;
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
 * Draws one frame of `name` into a canvas sized to `VIEW`, in `color` and the given font family.
 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  name: PageKey,
  frame: Frame,
  color: string,
  family: string,
) {
  const view = VIEW;
  const cov = coverage(name);
  const layers = MOTION[name](frame.play ?? 0);
  ctx.clearRect(0, 0, view.cols * CELL.width, view.rows * CELL.height);
  ctx.font = `700 ${FONT}px ${family}`;
  ctx.textAlign = "center";
  ctx.fillStyle = color;
  const mark = (lvl: number, x: number, y: number) => ctx.fillText(LEVELS[lvl] ?? "@", x, y);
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
      for (const layer of layers) v = Math.max(v, sample(name, layer, col, row));
      const i = r * view.cols + c;
      const ghost = Math.max(v, (frame.trail[i] ?? 0) * TRAIL_KEEP);
      frame.trail[i] = ghost;
      let lvl = level(v);
      let lift = 0;
      if (frame.shimmer !== null) {
        lift = clamp(
          1 - Math.abs((c / view.cols) * 0.7 + (r / view.rows) * 0.3 - frame.shimmer) / 0.12,
        );
      }
      // The pointer lights the cells around it, wider across than down, like the cell itself.
      if (frame.pointer) {
        const d = Math.hypot((c - frame.pointer.x) * 0.7, r - frame.pointer.y);
        lift = Math.max(lift, clamp(1 - d / 3.2));
      }
      // A click's ring passes through the icon as one band of raised cells.
      let ring = 0;
      if (frame.ripple) {
        const d = Math.hypot((c - frame.ripple.x) * 0.7, r - frame.ripple.y);
        const radius = (frame.ripple.t / RIPPLE_SECONDS) * view.cols * 0.75;
        ring = clamp(1 - Math.abs(d - radius) / 1.3) * (1 - frame.ripple.t / RIPPLE_SECONDS);
        lift = Math.max(lift, ring);
      }
      // Light steps the edges up the ramp and lets dust show.
      if (lift > 0) {
        if (lvl === 0 && v > 0.02 && lift > 0.4) lvl = 1;
        else if (lvl > 0 && lvl < 6) lvl = Math.min(6, lvl + Math.round(lift * 2));
      }
      if (frame.sparkle && lvl >= 5 && Math.random() < 0.012)
        lvl = 1 + Math.floor(Math.random() * 5);
      if (lvl > 0) {
        ctx.globalAlpha = lvl === 6 ? 0.9 + 0.1 * lift : 0.6 + 0.4 * lift;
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
}
