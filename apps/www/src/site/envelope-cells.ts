/**
 * An envelope turning in space, as characters on a grid. Each cell casts a ray at a thin box: the
 * front carries the flap, the folds and the Haku mark as its seal, the back an address and a stamp.
 */

/** One character to draw, centred on `x`, `y` in CSS pixels. */
export interface Cell {
  x: number;
  y: number;
  char: string;
  alpha: number;
}

/** How the envelope is turned, in radians. At zero it faces the viewer. */
export interface Pose {
  yaw: number;
  pitch: number;
}

/** The size of one character cell in CSS pixels. */
export const cellSize = { width: 5, height: 7 };

/** Half the width, height and thickness of the envelope, and the distance to the viewer. */
const half = { u: 1.5, v: 0.95, n: 0.09 };
const camera = 6;
/** The width and height the canvas shows, in the same units: room for every pose. */
const view = { width: 3.4, height: 2.75 };

type Vector = [number, number, number];

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The distance from a point to the line segment from `a` to `b`. */
function toSegment(u: number, v: number, a: [number, number], b: [number, number]) {
  const du = b[0] - a[0];
  const dv = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((u - a[0]) * du + (v - a[1]) * dv) / (du * du + dv * dv)));
  return Math.hypot(u - a[0] - t * du, v - a[1] - t * dv);
}

/** Where the seal sits on the front, and half its height. */
const seal = { v: 0.14, size: 0.46 };

/**
 * Whether a point is inside the Haku mark, in the coordinates of its 65 by 65 `viewBox`: the
 * outline with cut top corners, less the slot and the notch in its foot.
 */
function inMark(x: number, y: number) {
  const outline = x >= 6 && x <= 59 && y >= 5 && y <= 60;
  const cutCorner = Math.min(x - 6, 59 - x) + (y - 5) < 3;
  const slot = x > 14 && x < 51 && y > 21 && y < 28;
  const notch = x > 28 && x < 37 && y > 52;
  return outline && !cutCorner && !slot && !notch;
}

/** What is printed at a point of a face: solid ink, the seal, bare space or plain paper. */
type Mark = "ink" | "seal" | "gap" | "paper";

function frontMark(u: number, v: number): Mark {
  const scale = 55 / (2 * seal.size);
  const x = 32.5 + u * scale;
  const y = 32.5 + (v - seal.v) * scale;
  if (inMark(x, y)) return "seal";
  // A clear margin, and the open slot and notch, keep the mark's shape apart from the folds.
  if (Math.abs(u) < seal.size + 0.1 && Math.abs(v - seal.v) < seal.size + 0.1) return "gap";
  const flap = Math.min(
    toSegment(u, v, [-half.u, -half.v], [0, seal.v]),
    toSegment(u, v, [half.u, -half.v], [0, seal.v]),
  );
  const folds = Math.min(
    toSegment(u, v, [-half.u, half.v], [-0.45, 0.2]),
    toSegment(u, v, [half.u, half.v], [0.45, 0.2]),
  );
  return flap < 0.05 || folds < 0.04 ? "ink" : "paper";
}

/** The address lines on the back, as their height and right end. */
const address = [
  { v: 0.04, end: 0.7 },
  { v: 0.28, end: 0.45 },
  { v: 0.52, end: 0.55 },
];

function backMark(u: number, v: number): Mark {
  const stamp = u > 0.75 && u < 1.25 && v > -0.72 && v < -0.28;
  const line = address.some((l) => Math.abs(v - l.v) < 0.05 && u > -0.5 && u < l.end);
  return stamp || line ? "ink" : "paper";
}

/** The point and side of the box a ray enters, in the envelope's own coordinates. */
function enter(origin: Vector, direction: Vector) {
  const limits = [half.u, half.v, half.n];
  let near = -Infinity;
  let far = Infinity;
  let side = 0;
  for (const axis of [0, 1, 2] as const) {
    const limit = limits[axis] ?? 0;
    const a = (-limit - origin[axis]) / direction[axis];
    const b = (limit - origin[axis]) / direction[axis];
    if (Math.min(a, b) > near) {
      near = Math.min(a, b);
      side = axis;
    }
    far = Math.min(far, Math.max(a, b));
  }
  if (near > far) return undefined;
  const at = (axis: 0 | 1 | 2) => origin[axis] + near * direction[axis];
  return { u: at(0), v: at(1), n: at(2), side };
}

/** The character for a hit, and its strength before lighting. Nothing for bare space. */
function shade(hit: { u: number; v: number; n: number; side: number }, light: number) {
  // The thin sides stay dense, so the envelope keeps a solid outline when seen edge on.
  if (hit.side !== 2) return { char: "=", alpha: 0.9 };
  const rim = Math.abs(hit.u) > half.u - 0.07 || Math.abs(hit.v) > half.v - 0.08;
  if (rim) return { char: "#", alpha: 1 };
  const mark = hit.n > 0 ? frontMark(hit.u, hit.v) : backMark(-hit.u, hit.v);
  switch (mark) {
    case "seal":
      return { char: "@", alpha: 1.3 };
    case "ink":
      return { char: "#", alpha: 0.9 };
    case "gap":
      return undefined;
    case "paper":
      return { char: light > 0.8 ? ":" : "·", alpha: 0.4 };
  }
}

/** The characters that draw the envelope in `pose` on an area of `width` by `height` pixels. */
export function envelopeCells(width: number, height: number, { yaw, pitch }: Pose): Cell[] {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // The envelope's right, down and facing directions, as seen by the viewer.
  const right: Vector = [cy, 0, -sy];
  const down: Vector = [sy * sp, cp, cy * sp];
  const facing: Vector = [sy * cp, -sp, cy * cp];
  const local = (a: Vector): Vector => [dot(a, right), dot(a, down), dot(a, facing)];
  const origin = local([0, 0, camera]);
  const scale = Math.min(width / view.width, height / view.height);
  const light = Math.abs(dot(facing, [0.35, -0.45, 0.82]));

  const cells: Cell[] = [];
  for (let y = cellSize.height / 2; y < height; y += cellSize.height) {
    for (let x = cellSize.width / 2; x < width; x += cellSize.width) {
      const ray = local([(x - width / 2) / scale / camera, (y - height / 2) / scale / camera, -1]);
      const hit = enter(origin, ray);
      const drawn = hit && shade(hit, light);
      if (drawn) {
        const alpha = Math.min(1, drawn.alpha * (0.6 + 0.4 * light));
        cells.push({ x, y, char: drawn.char, alpha });
      }
    }
  }
  return cells;
}

/** The seconds a full turn takes. */
export const turnSeconds = 16;

/**
 * The pose after `seconds`. The turn is uneven: it lingers facing the viewer and hurries past the
 * moments when the envelope is edge on. At zero it shows its front, turned a little to one side.
 */
export function poseAt(seconds: number): Pose {
  const phase = (seconds / turnSeconds) * 2 * Math.PI - 0.95;
  return {
    yaw: phase - 0.35 * Math.sin(phase) - 0.22 * Math.sin(2 * phase),
    pitch: 0.14 + 0.1 * Math.sin((seconds / turnSeconds) * 4 * Math.PI),
  };
}
