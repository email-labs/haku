// PROTOTYPE (#210) round 2 (r2-font-neon): font glyph renderer + coverage-ASCII large icon wrapper.
import { AsciiIcon } from "../../ascii-icons/ascii-icon";
import type { AsciiIconName } from "../../ascii-icons/coverage";
import { FALLBACK_COVERAGE, GLYPHS, type IconName } from "./glyphs";

/** Icons that already have hand-tuned animated grids in preview-app/ascii-icons/coverage.ts. */
export const ASCII_EXISTING: Partial<Record<IconName, AsciiIconName>> = {
  search: "search",
  globe: "globe",
  delete: "trash",
  mail: "mail",
  inbox: "inbox",
  settings: "settings",
};

/**
 * Small icon rendered as a text glyph from Haku Icons Neon (WOFF2).
 * Uses exact px sizing so the 16px (default) and 20px (OpenType ss01) optical masters lock to pixels,
 * sits on CommitMono's text baseline, and inherits currentColor.
 */
export function FontIcon({
  name,
  size = 16,
  optical,
  className,
}: {
  name: IconName;
  size?: number;
  /** Force a specific optical master (16 = default, 20 = OpenType ss01). Defaults to 20 when size >= 20. */
  optical?: 16 | 20;
  className?: string;
}) {
  const master = optical ?? (size >= 20 ? 20 : 16);
  return (
    <span
      aria-hidden="true"
      className={`r2fn-glyph${master === 20 ? " r2fn-glyph-20" : ""}${className ? ` ${className}` : ""}`}
      style={{ fontSize: `${size}px` }}
    >
      {GLYPHS[name]}
    </span>
  );
}

// Same ramp, cell geometry and CommitMono 700 rendering as preview-app/ascii-icons/motion.ts.
const LEVELS = [" ", "·", ":", "-", "=", "+", "@"] as const;
const CELL = { width: 7, height: 10 };
const VIEW = { col: 1, row: 1, cols: 18, rows: 12 };
const levelOf = (v: number) => (v >= 0.5 ? 6 : v >= 0.28 ? 5 : v >= 0.14 ? 2 : 0);

function CoverageSvg({ rows, size }: { rows: readonly string[]; size: number }) {
  const width = VIEW.cols * CELL.width;
  const height = VIEW.rows * CELL.height;
  const lines: { y: number; text: string }[] = [];
  for (let r = 0; r < VIEW.rows; r += 1) {
    const row = rows[r + VIEW.row] ?? "";
    let text = "";
    for (let c = 0; c < VIEW.cols; c += 1) {
      text += LEVELS[levelOf(parseInt(row[c + VIEW.col] ?? "0", 36) / 35)];
    }
    lines.push({ y: (r + 1) * CELL.height - 2, text });
  }
  const spacing = CELL.width - 0.6 * 8.4;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className="block shrink-0"
      style={{ width: `${size}px`, height: `${(size * height) / width}px` }}
      fill="currentColor"
      fontSize={8.4}
      fontWeight={700}
      fontFamily='"Commit Mono", ui-monospace, monospace'
      letterSpacing={spacing}
      fillOpacity={0.85}
    >
      {lines.map((l) => (
        <text key={l.y} x={CELL.width / 2 - 0.3 * 8.4} y={l.y} style={{ whiteSpace: "pre" }}>
          {l.text}
        </text>
      ))}
    </svg>
  );
}

/** Large coverage-ASCII form: reuses AsciiIcon where it exists, falls back to generated 20x14 grid. */
export function LargeCoverageIcon({
  name,
  size = 56,
  active = false,
}: {
  name: IconName;
  size?: number;
  active?: boolean;
}) {
  const existing = ASCII_EXISTING[name];
  if (existing) {
    return <AsciiIcon name={existing} size={size} active={active} />;
  }
  const rows = FALLBACK_COVERAGE[name];
  if (!rows) return null;
  return <CoverageSvg rows={rows} size={size} />;
}
