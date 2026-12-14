// One-off generator (run with `bun packages/ui/preview-app/icon-prototypes/r2-ascii/generate-coverage.ts`).
// Rasterizes the 6 icons missing from ascii-icons/coverage.ts into the exact same 14x20 base-36
// coverage format (24x24 icon space mapped through origin=-1.5, span=27, stroke ~2.1u).

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const COLS = 20;
const ROWS = 14;
const ORIGIN = -1.5;
const SPAN = 27;
const SUB = 16; // 16x16 supersampling per cell

type DistFn = (x: number, y: number) => number;

function distSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function distPolyline(pts: readonly [number, number][], closed = false): DistFn {
  return (x, y) => {
    let best = Infinity;
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i += 1) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const d = distSegment(x, y, a[0], a[1], b[0], b[1]);
      if (d < best) best = d;
    }
    return best;
  };
}

function distRect(x0: number, y0: number, x1: number, y1: number): DistFn {
  return distPolyline(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    true,
  );
}

function distCircle(cx: number, cy: number, r: number): DistFn {
  return (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r);
}

function distDisc(cx: number, cy: number, r: number): DistFn {
  return (x, y) => Math.max(0, Math.hypot(x - cx, y - cy) - r);
}

/** Distance to a circular arc from startDeg to endDeg (clockwise in screen coords, 0 = +x, 90 = +y). */
function distArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): DistFn {
  const s = (startDeg * Math.PI) / 180;
  const e = (endDeg * Math.PI) / 180;
  const sx = cx + Math.cos(s) * r;
  const sy = cy + Math.sin(s) * r;
  const ex = cx + Math.cos(e) * r;
  const ey = cy + Math.sin(e) * r;
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const sn = norm(s);
  const sweep = norm(e - s);
  return (x, y) => {
    const a = norm(Math.atan2(y - cy, x - cx));
    const rel = norm(a - sn);
    if (rel <= sweep) return Math.abs(Math.hypot(x - cx, y - cy) - r);
    return Math.min(Math.hypot(x - sx, y - sy), Math.hypot(x - ex, y - ey));
  };
}

/** Sample a quadratic Bezier as a dense polyline. */
function quadPoints(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  steps = 24,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    out.push([
      mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
      mt * mt * y0 + 2 * mt * t * cy + t * t * y1,
    ]);
  }
  return out;
}

function union(...fns: DistFn[]): DistFn {
  return (x, y) => {
    let best = Infinity;
    for (const fn of fns) {
      const d = fn(x, y);
      if (d < best) best = d;
    }
    return best;
  };
}

type InsideFn = (x: number, y: number) => boolean;

function stroke(fn: DistFn, width = 2.15): InsideFn {
  const half = width / 2;
  return (x, y) => fn(x, y) <= half;
}

const eyeOutline = union(
  distPolyline(quadPoints(2.5, 12, 12, 0.5, 21.5, 12)),
  distPolyline(quadPoints(2.5, 12, 12, 23.5, 21.5, 12)),
);

const ICONS: Record<string, InsideFn> = {
  // Two overlapping sheets: back top-left L-frame, front bottom-right square.
  copy: stroke(
    union(
      distPolyline([
        [15.0, 4.2],
        [4.2, 4.2],
        [4.2, 15.0],
      ]),
      distRect(9.2, 9.2, 19.8, 19.8),
    ),
    2.25,
  ),

  // Circular clockwise arrow with a bold top-right head.
  refresh: stroke(
    union(
      distArc(12, 12, 7.6, 36, 336),
      distPolyline([
        [19.5, 4.0],
        [19.5, 9.3],
        [14.2, 9.3],
      ]),
    ),
    2.25,
  ),

  // Classic funnel: wide top rim tapering to an angled spout.
  filter: stroke(
    distPolyline(
      [
        [3.2, 4.5],
        [20.8, 4.5],
        [14.4, 12.6],
        [14.4, 18.2],
        [9.6, 20.2],
        [9.6, 12.6],
      ],
      true,
    ),
    2.1,
  ),

  // Almond eye outline with a centered circular pupil.
  eye: (x, y) => eyeOutline(x, y) <= 1.05 || distDisc(12, 12, 2.75)(x, y) <= 0,

  // Same eye, cut by a diagonal slash with a crisp clearance gap.
  "eye-off": (x, y) => {
    const slash = distSegment(x, y, 3.4, 3.4, 20.6, 20.6);
    if (slash <= 1.25) return true;
    // Clear a narrow band beside the slash so it separates cleanly from the eye strokes.
    if (slash <= 2.45) return false;
    return eyeOutline(x, y) <= 1.05 || distDisc(12, 12, 2.75)(x, y) <= 0;
  },

  // Panel frame with a left sidebar column divider.
  sidebar: stroke(
    union(
      distRect(3.0, 4.0, 21.0, 20.0),
      distPolyline([
        [9.0, 4.0],
        [9.0, 20.0],
      ]),
    ),
    2.2,
  ),
};

function rasterize(inside: InsideFn): string[] {
  const cellW = SPAN / COLS;
  const cellH = SPAN / ROWS;
  const rows: string[] = [];
  for (let r = 0; r < ROWS; r += 1) {
    let line = "";
    for (let c = 0; c < COLS; c += 1) {
      let hits = 0;
      for (let sy = 0; sy < SUB; sy += 1) {
        const y = ORIGIN + (r + (sy + 0.5) / SUB) * cellH;
        for (let sx = 0; sx < SUB; sx += 1) {
          const x = ORIGIN + (c + (sx + 0.5) / SUB) * cellW;
          if (inside(x, y)) hits += 1;
        }
      }
      const v = hits / (SUB * SUB);
      line += Math.min(35, Math.round(v * 35)).toString(36);
    }
    rows.push(line);
  }
  return rows;
}

const out: Record<string, string[]> = {};
for (const [name, fn] of Object.entries(ICONS)) {
  out[name] = rasterize(fn);
}

const lines = [
  "// Generated by generate-coverage.ts from 24x24 geometric strokes in the exact same",
  "// 14x20 base-36 coverage format as ascii-icons/coverage.ts (origin -1.5, span 27).",
  "export const EXTRA_COVERAGE = {",
];
for (const [name, rows] of Object.entries(out)) {
  const key = /^[a-z]+$/.test(name) ? name : JSON.stringify(name);
  lines.push(`  ${key}: [`);
  for (const row of rows) lines.push(`    ${JSON.stringify(row)},`);
  lines.push("  ],");
}
lines.push("} as const;");
lines.push("");
lines.push("export type ExtraIconName = keyof typeof EXTRA_COVERAGE;");
lines.push("");

const dest = join(dirname(fileURLToPath(import.meta.url)), "extra-coverage.ts");
writeFileSync(dest, lines.join("\n"));
console.log(`Wrote ${dest}`);
