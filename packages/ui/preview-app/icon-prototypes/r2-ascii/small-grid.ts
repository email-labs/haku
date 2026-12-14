// Algorithmic derivation of small character grids from the 14x20 coverage.ts drawings.
// No hand-drawn small art: every small charset samples the same 20x14 base-36 coverage field.

import { ICON_COVERAGE, type AsciiIconName } from "../../ascii-icons/coverage";
import { EXTRA_COVERAGE, type ExtraIconName } from "./extra-coverage";

export const PROTOTYPE_ICON_NAMES = [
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

export type PrototypeIconName = (typeof PROTOTYPE_ICON_NAMES)[number];
export type SmallIconName = PrototypeIconName | "check";

/** Icons already present in ascii-icons/coverage.ts (reused directly for AsciiIcon). */
export const EXISTING_ASCII_MAP: Partial<Record<SmallIconName, AsciiIconName>> = {
  search: "search",
  globe: "globe",
  delete: "trash",
  mail: "mail",
  inbox: "inbox",
  settings: "settings",
  check: "check",
};

export type SmallCharset = "quadrant" | "braille" | "ramp";

export type CharsetSpec = {
  label: string;
  shortLabel: string;
  cols: number;
  rows: number;
  subCols: number;
  subRows: number;
  sampleChars: string;
  note: string;
};

export const CHARSET_SPECS: Record<SmallCharset, CharsetSpec> = {
  quadrant: {
    label: "Quadrant blocks (U+2580–259F)",
    shortLabel: "Quadrant",
    cols: 8,
    rows: 5,
    subCols: 16,
    subRows: 10,
    sampleChars: "▖▗▘▝▀▄▌▐▛▜▙▟█",
    note: "2×2 sub-cells per CommitMono glyph (16×10 effective grid). Solid silhouette, zero gaps.",
  },
  braille: {
    label: "Braille dots (U+2800–28FF)",
    shortLabel: "Braille",
    cols: 6,
    rows: 3,
    subCols: 12,
    subRows: 12,
    sampleChars: "⠁⠃⠇⠋⠏⠟⠿⣿",
    note: "2×4 dots per CommitMono glyph (12×12 square dot grid). Matches Haku's braille Spinner and dithered fills.",
  },
  ramp: {
    label: "Reduced ASCII ramp (control)",
    shortLabel: "ASCII ramp",
    cols: 10,
    rows: 6,
    subCols: 10,
    subRows: 6,
    sampleChars: "·:+@",
    note: "The original coverage.ts ramp scaled down — control showing why plain glyphs smudge below 32px.",
  },
};

/** 16 Unicode block-element quadrants indexed by TL=1, TR=2, BL=4, BR=8. */
const QUAD_CHARS = " ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█";

/** Standard Unicode Braille dot bitmasks (row 0..3, col 0..1). */
const BRAILLE_BITS: readonly (readonly [number, number])[] = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

const RAMP_CHARS = [" ", "·", ":", "+", "@"] as const;

const decodedCache = new Map<SmallIconName, number[][]>();

/** Decode the 14x20 base-36 coverage matrix (0..1) for any of the 12 icons (+ check). */
export function getCoverageMatrix(name: SmallIconName): number[][] {
  const cached = decodedCache.get(name);
  if (cached) return cached;
  const existing = EXISTING_ASCII_MAP[name];
  const raw: readonly string[] = existing
    ? ICON_COVERAGE[existing]
    : EXTRA_COVERAGE[name as ExtraIconName];
  const grid = raw.map((row) => row.split("").map((ch) => parseInt(ch, 36) / 35));
  decodedCache.set(name, grid);
  return grid;
}

// Full coverage.ts grid maps 20x14 cells over [-1.5, 25.5] (span 27).
// The active drawing lives inside the tight 21x21 window [1.5, 22.5] (same as motion.ts `small`).
const FULL_ORIGIN = -1.5;
const FULL_SPAN = 27;
const SMALL_ORIGIN = 1.5;
const SMALL_SPAN = 21;

/** Exact box-filter area average over normalized icon coordinates [u0,u1] x [v0,v1]. */
export function sampleCoverageBox(
  grid: number[][],
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): number {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 20;
  const fx0 = ((SMALL_ORIGIN + u0 * SMALL_SPAN - FULL_ORIGIN) * cols) / FULL_SPAN;
  const fx1 = ((SMALL_ORIGIN + u1 * SMALL_SPAN - FULL_ORIGIN) * cols) / FULL_SPAN;
  const fy0 = ((SMALL_ORIGIN + v0 * SMALL_SPAN - FULL_ORIGIN) * rows) / FULL_SPAN;
  const fy1 = ((SMALL_ORIGIN + v1 * SMALL_SPAN - FULL_ORIGIN) * rows) / FULL_SPAN;

  const c0 = Math.max(0, Math.floor(fx0));
  const c1 = Math.min(cols - 1, Math.floor(fx1));
  const r0 = Math.max(0, Math.floor(fy0));
  const r1 = Math.min(rows - 1, Math.floor(fy1));

  let sum = 0;
  let area = 0;
  for (let r = r0; r <= r1; r += 1) {
    const oy = Math.max(0, Math.min(r + 1, fy1) - Math.max(r, fy0));
    if (oy <= 0) continue;
    for (let c = c0; c <= c1; c += 1) {
      const ox = Math.max(0, Math.min(c + 1, fx1) - Math.max(c, fx0));
      if (ox <= 0) continue;
      const a = ox * oy;
      sum += (grid[r]?.[c] ?? 0) * a;
      area += a;
    }
  }
  return area > 0 ? sum / area : 0;
}

export type DerivedGrid = {
  charset: SmallCharset;
  cols: number;
  rows: number;
  lines: string[];
  /** Mean coverage per character cell (0..1), used for subtle alpha shaping in ramp mode. */
  density: number[][];
};

const derivedCache = new Map<string, DerivedGrid>();

/** Threshold matching motion.ts's solid-core boundary (keeps interior holes open). */
const THRESHOLD: Record<SmallCharset, number> = {
  quadrant: 0.51,
  braille: 0.45,
  ramp: 0.2,
};

/** Derive a small character grid strictly from the icon's 14x20 coverage matrix. */
export function deriveSmallGrid(name: SmallIconName, charset: SmallCharset): DerivedGrid {
  const key = `${name}:${charset}`;
  const cached = derivedCache.get(key);
  if (cached) return cached;

  const cov = getCoverageMatrix(name);
  const spec = CHARSET_SPECS[charset];
  const { cols, rows } = spec;
  const thresh = THRESHOLD[charset];
  const lines: string[] = [];
  const density: number[][] = [];

  if (charset === "quadrant") {
    const sw = cols * 2;
    const sh = rows * 2;
    for (let r = 0; r < rows; r += 1) {
      let line = "";
      const dRow: number[] = [];
      for (let c = 0; c < cols; c += 1) {
        let mask = 0;
        let sum = 0;
        const subs: readonly [number, number, number][] = [
          [0, 0, 1],
          [1, 0, 2],
          [0, 1, 4],
          [1, 1, 8],
        ];
        for (const [dx, dy, bit] of subs) {
          const v = sampleCoverageBox(
            cov,
            (c * 2 + dx) / sw,
            (r * 2 + dy) / sh,
            (c * 2 + dx + 1) / sw,
            (r * 2 + dy + 1) / sh,
          );
          sum += v;
          if (v >= thresh) mask |= bit;
        }
        line += QUAD_CHARS[mask] ?? " ";
        dRow.push(sum / 4);
      }
      lines.push(line);
      density.push(dRow);
    }
  } else if (charset === "braille") {
    const sw = cols * 2;
    const sh = rows * 4;
    for (let r = 0; r < rows; r += 1) {
      let line = "";
      const dRow: number[] = [];
      for (let c = 0; c < cols; c += 1) {
        let mask = 0;
        let sum = 0;
        for (let dy = 0; dy < 4; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const v = sampleCoverageBox(
              cov,
              (c * 2 + dx) / sw,
              (r * 4 + dy) / sh,
              (c * 2 + dx + 1) / sw,
              (r * 4 + dy + 1) / sh,
            );
            sum += v;
            if (v >= thresh) mask |= BRAILLE_BITS[dy]![dx]!;
          }
        }
        // Empty braille cell stays blank space so screen/canvas never draws stray empty box.
        line += mask === 0 ? " " : String.fromCharCode(0x2800 | mask);
        dRow.push(sum / 8);
      }
      lines.push(line);
      density.push(dRow);
    }
  } else {
    for (let r = 0; r < rows; r += 1) {
      let line = "";
      const dRow: number[] = [];
      for (let c = 0; c < cols; c += 1) {
        const v = sampleCoverageBox(cov, c / cols, r / rows, (c + 1) / cols, (r + 1) / rows);
        const idx = v >= 0.52 ? 4 : v >= 0.34 ? 3 : v >= 0.2 ? 2 : v >= 0.12 ? 1 : 0;
        line += RAMP_CHARS[idx] ?? " ";
        dRow.push(v);
      }
      lines.push(line);
      density.push(dRow);
    }
  }

  const result: DerivedGrid = { charset, cols, rows, lines, density };
  derivedCache.set(key, result);
  return result;
}
