// PROTOTYPE (#210) round 2: the two renderers. Plain TypeScript, no dependencies, run by build.ts.
//   largeRows: the coverage-ASCII grid, 20 x 14 cells of base 36 (the format of ascii-icons/coverage.ts).
//   pixelRows: a 1-bit grid at a whole-pixel size, with the drawing hinted (snapped) first.
import { BOX, STROKE, type IconDef, type Prim, type Pt, type Seg } from "./source";

// ---- flattening: every primitive becomes polylines ----

type Item = { pts: Pt[]; closed: boolean; curve: boolean; fill: boolean };

const rad = (d: number) => (d * Math.PI) / 180;

function bezier(a: Pt, b: Pt, c: Pt, d: Pt, steps: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    out.push([
      u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
      u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1],
    ]);
  }
  return out;
}

/** `step` is the sample spacing in the primitive's own units. */
export function flatten(p: Prim, step: number): Item[] {
  switch (p.k) {
    case "poly":
      return [{ pts: [...p.pts], closed: p.closed === true, curve: false, fill: p.fill === true }];
    case "circle": {
      const steps = Math.max(24, Math.ceil((2 * Math.PI * p.r) / step));
      const pts: Pt[] = [];
      for (let i = 0; i < steps; i += 1) {
        const a = (i / steps) * 2 * Math.PI;
        pts.push([p.c[0] + p.r * Math.cos(a), p.c[1] + p.r * Math.sin(a)]);
      }
      return [{ pts, closed: true, curve: true, fill: p.fill === true }];
    }
    case "ellipse": {
      const steps = Math.max(24, Math.ceil((2 * Math.PI * Math.max(p.rx, p.ry)) / step));
      const pts: Pt[] = [];
      for (let i = 0; i < steps; i += 1) {
        const a = (i / steps) * 2 * Math.PI;
        pts.push([p.c[0] + p.rx * Math.cos(a), p.c[1] + p.ry * Math.sin(a)]);
      }
      return [{ pts, closed: true, curve: true, fill: false }];
    }
    case "arc": {
      const steps = Math.max(12, Math.ceil((p.r * rad(Math.abs(p.a1 - p.a0))) / step));
      const pts: Pt[] = [];
      for (let i = 0; i <= steps; i += 1) {
        const a = rad(p.a0 + ((p.a1 - p.a0) * i) / steps);
        pts.push([p.c[0] + p.r * Math.cos(a), p.c[1] + p.r * Math.sin(a)]);
      }
      return [{ pts, closed: false, curve: true, fill: false }];
    }
    case "path": {
      const items: Item[] = [];
      let cur: Pt = [0, 0];
      let start: Pt = [0, 0];
      for (const s of p.segs) {
        if (s[0] === "M") {
          cur = [s[1], s[2]];
          start = cur;
        } else if (s[0] === "L") {
          items.push({ pts: [cur, [s[1], s[2]]], closed: false, curve: false, fill: false });
          cur = [s[1], s[2]];
        } else if (s[0] === "C") {
          const end: Pt = [s[5], s[6]];
          const len = Math.hypot(end[0] - cur[0], end[1] - cur[1]) * 1.4;
          const pts = bezier(
            cur,
            [s[1], s[2]],
            [s[3], s[4]],
            end,
            Math.max(12, Math.ceil(len / step)),
          );
          items.push({ pts, closed: false, curve: true, fill: false });
          cur = end;
        } else {
          if (cur[0] !== start[0] || cur[1] !== start[1])
            items.push({ pts: [cur, start], closed: false, curve: false, fill: false });
          cur = start;
        }
      }
      return items;
    }
  }
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function itemDist(p: Pt, it: Item): number {
  let best = Infinity;
  const n = it.pts.length;
  for (let i = 0; i < n - 1; i += 1) best = Math.min(best, segDist(p, it.pts[i]!, it.pts[i + 1]!));
  if (it.closed && n > 2) best = Math.min(best, segDist(p, it.pts[n - 1]!, it.pts[0]!));
  return best;
}

function inside(p: Pt, it: Item): boolean {
  let hit = false;
  const n = it.pts.length;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const a = it.pts[i]!;
    const b = it.pts[j]!;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      hit = !hit;
  }
  return hit;
}

/** Is the point on any of the strokes (within `half`) or inside a filled item. */
function covered(p: Pt, items: Item[], half: number): boolean {
  for (const it of items) {
    if (itemDist(p, it) <= half) return true;
    if (it.fill && inside(p, it)) return true;
  }
  return false;
}

// ---- large: coverage ASCII ----

/** The ascii-icons grid: 20 x 14 cells over the 24-unit square plus a 1.5-unit margin. */
export const LARGE = { cols: 20, rows: 14, origin: -1.5, span: 27 };
const SS = 8;

export function largeRows(def: IconDef): string[] {
  const draw = def.draw.flatMap((p) => flatten(p, 0.15));
  const cut = (def.cut?.prims ?? []).flatMap((p) => flatten(p, 0.15));
  const over = (def.over ?? []).flatMap((p) => flatten(p, 0.15));
  const half = STROKE / 2;
  const cw = LARGE.span / LARGE.cols;
  const ch = LARGE.span / LARGE.rows;
  const rows: string[] = [];
  for (let r = 0; r < LARGE.rows; r += 1) {
    let row = "";
    for (let c = 0; c < LARGE.cols; c += 1) {
      let hit = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const p: Pt = [
            LARGE.origin + c * cw + ((sx + 0.5) / SS) * cw,
            LARGE.origin + r * ch + ((sy + 0.5) / SS) * ch,
          ];
          const on =
            (covered(p, draw, half) &&
              !(cut.length > 0 && covered(p, cut, (def.cut?.width ?? 0) / 2))) ||
            covered(p, over, half);
          if (on) hit += 1;
        }
      }
      row += Math.round((hit / (SS * SS)) * 35).toString(36);
    }
    rows.push(row);
  }
  return rows;
}

// ---- small: hinted 1-bit ----

/** How close, in pixels, a pixel centre must be to a curve to light. */
const CURVE_REACH = 0.5;
/** The radius of the gap cut round a knocked-out stroke, in pixels. */
const CUT_RADIUS: Record<number, number> = { 16: 1, 20: 1 };

/** Snap to a pixel centre. A tie goes towards the middle of the icon so the margins stay equal. */
function snapCentre(v: number, size: number): number {
  const t = v - 0.5;
  const f = Math.floor(t);
  const frac = t - f;
  const k = Math.abs(frac - 0.5) < 1e-6 ? (v < size / 2 ? f + 1 : f) : Math.round(t);
  return k + 0.5;
}
const snapHalf = (v: number) => Math.round(v * 2 + 1e-6) / 2;

/** The drawing at `size` pixels with every point on the pixel grid. */
function hint(p: Prim, size: number): Prim {
  const s = size / BOX;
  const pt = (q: Pt): Pt => [snapCentre(q[0] * s, size), snapCentre(q[1] * s, size)];
  switch (p.k) {
    case "poly":
      return { ...p, pts: p.pts.map(pt) };
    case "circle":
      return {
        ...p,
        c: [snapHalf(p.c[0] * s), snapHalf(p.c[1] * s)],
        r: Math.max(1, snapHalf(p.r * s)),
      };
    case "ellipse":
      return {
        k: "ellipse",
        c: [snapHalf(p.c[0] * s), snapHalf(p.c[1] * s)],
        rx: Math.max(1, snapHalf(p.rx * s)),
        ry: Math.max(1, snapHalf(p.ry * s)),
      };
    case "arc":
      return {
        ...p,
        c: [snapHalf(p.c[0] * s), snapHalf(p.c[1] * s)],
        r: Math.max(1, snapHalf(p.r * s)),
      };
    case "path": {
      // An end point snaps to a pixel centre; its control point moves by the same amount.
      const segs: Seg[] = [];
      let from: Pt = [0, 0];
      let fromSnapped: Pt = [0, 0];
      for (const sg of p.segs) {
        if (sg[0] === "M" || sg[0] === "L") {
          const q = pt([sg[1], sg[2]]);
          segs.push([sg[0], q[0], q[1]]);
          from = [sg[1], sg[2]];
          fromSnapped = q;
        } else if (sg[0] === "C") {
          const end = pt([sg[5], sg[6]]);
          const d0: Pt = [fromSnapped[0] - from[0] * s, fromSnapped[1] - from[1] * s];
          const d1: Pt = [end[0] - sg[5] * s, end[1] - sg[6] * s];
          segs.push([
            "C",
            sg[1] * s + d0[0],
            sg[2] * s + d0[1],
            sg[3] * s + d1[0],
            sg[4] * s + d1[1],
            end[0],
            end[1],
          ]);
          from = [sg[5], sg[6]];
          fromSnapped = end;
        } else segs.push(sg);
      }
      return { k: "path", segs };
    }
  }
}

type Grid = boolean[][];
const blank = (size: number): Grid =>
  Array.from({ length: size }, () => Array<boolean>(size).fill(false));

/** A one-pixel line between two pixel centres: one pixel per step along the longer axis. */
function line(g: Grid, a: Pt, b: Pt) {
  let x0 = Math.floor(a[0]);
  let y0 = Math.floor(a[1]);
  const x1 = Math.floor(b[0]);
  const y1 = Math.floor(b[1]);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    if (g[y0]?.[x0] !== undefined) g[y0]![x0] = true;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

/** Drop the corner pixel of an L-shaped step: its two neighbours already touch diagonally. */
function thin(g: Grid, size: number) {
  const on = (x: number, y: number) => g[y]?.[x] === true;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!on(x, y)) continue;
      const n = on(x, y - 1);
      const s = on(x, y + 1);
      const w = on(x - 1, y);
      const e = on(x + 1, y);
      if (Number(n) + Number(s) + Number(w) + Number(e) === 2 && (n || s) && (w || e))
        g[y]![x] = false;
    }
  }
}

function strokePixels(prims: readonly Prim[], size: number, fillToo = true): Grid {
  const straight = blank(size);
  const curved = blank(size);
  const items = prims.flatMap((p) => flatten(hint(p, size), 0.1));
  for (const it of items) {
    if (!it.curve) {
      for (let i = 0; i < it.pts.length - 1; i += 1) line(straight, it.pts[i]!, it.pts[i + 1]!);
      if (it.closed) line(straight, it.pts[it.pts.length - 1]!, it.pts[0]!);
    } else {
      for (let y = 0; y < size; y += 1)
        for (let x = 0; x < size; x += 1)
          if (itemDist([x + 0.5, y + 0.5], it) <= CURVE_REACH) curved[y]![x] = true;
    }
  }
  thin(curved, size);
  const out = blank(size);
  for (let y = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1) {
      out[y]![x] = straight[y]![x]! || curved[y]![x]!;
      if (fillToo)
        for (const it of items) if (it.fill && inside([x + 0.5, y + 0.5], it)) out[y]![x] = true;
    }
  return out;
}

export type Edit = {
  add?: readonly (readonly [number, number])[];
  del?: readonly (readonly [number, number])[];
};

/** The 1-bit grid of an icon at `size` px, with a hand edit applied last. Rows of `#` and `.`. */
export function pixelRows(main: IconDef, size: number, edit?: Edit): string[] {
  const def = main.at?.[size as 16 | 20] ?? main;
  const g = strokePixels(def.draw, size);
  if (main.mirror === "y") for (let y = 0; y < size / 2; y += 1) g[size - 1 - y] = [...g[y]!];
  if (def.cut) {
    const cut = def.cut.prims.flatMap((p) => flatten(hint(p, size), 0.1));
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1)
        if (covered([x + 0.5, y + 0.5], cut, CUT_RADIUS[size] ?? 1)) g[y]![x] = false;
  }
  if (def.over) {
    const o = strokePixels(def.over, size);
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1) if (o[y]![x]) g[y]![x] = true;
  }
  for (const [x, y] of edit?.del ?? []) g[y]![x] = false;
  for (const [x, y] of edit?.add ?? []) g[y]![x] = true;
  return g.map((row) => row.map((v) => (v ? "#" : ".")).join(""));
}
