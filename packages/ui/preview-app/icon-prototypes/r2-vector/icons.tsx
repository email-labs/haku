// PROTOTYPE (#210) round 2: the three ways the page draws an icon. All of them read what build.ts
// or source.ts holds; none has a drawing of its own. They draw in currentColor.
import { useId } from "react";
import { EDITED, LARGE_GRID, PIXEL_GRID } from "./generated";
import { ICONS, STROKE, isFilled, toD, type IconName, type Prim } from "./source";

function Shape({ p, ink }: { p: Prim; ink?: string }) {
  return (
    <path
      d={toD(p)}
      fill={isFilled(p) ? "currentColor" : "none"}
      {...(ink ? { stroke: ink } : {})}
    />
  );
}

/** The source drawing as SVG, at any size, with its stroke width in source units. */
export function SourceIcon({
  name,
  size,
  stroke = STROKE,
}: {
  name: IconName;
  size: number;
  stroke?: number;
}) {
  const def = ICONS[name];
  const id = useId();
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
      style={{ width: size, height: size }}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {def.cut && (
        <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="white" stroke="none" />
          <g stroke="black" strokeWidth={def.cut.width}>
            {def.cut.prims.map((p, i) => (
              <Shape key={i} p={p} />
            ))}
          </g>
        </mask>
      )}
      <g {...(def.cut ? { mask: `url(#${id})` } : {})}>
        {def.draw.map((p, i) => (
          <Shape key={i} p={p} />
        ))}
      </g>
      {def.over?.map((p, i) => (
        <Shape key={i} p={p} />
      ))}
    </svg>
  );
}

/** The 1-bit grid of an icon, one square per pixel, at exactly `scale` CSS pixels per icon pixel. */
export function PixelIcon({
  name,
  grid = 16,
  scale = 1,
  marks = false,
}: {
  name: IconName;
  grid?: 16 | 20;
  scale?: number;
  /** Outline the pixels a hand edit touched. */
  marks?: boolean;
}) {
  const rows = PIXEL_GRID[grid][name]!;
  let d = "";
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/#+/g))
      d += `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
  });
  const edited = marks ? (EDITED[grid][name] ?? []) : [];
  return (
    <svg
      viewBox={`0 0 ${grid} ${grid}`}
      aria-hidden="true"
      className="shrink-0"
      style={{ width: grid * scale, height: grid * scale }}
      shapeRendering="crispEdges"
    >
      <path d={d} fill="currentColor" />
      {edited.map(([x, y]) => (
        <rect
          key={`${x},${y}`}
          x={x + 0.1}
          y={y + 0.1}
          width={0.8}
          height={0.8}
          fill="none"
          stroke="var(--info)"
          strokeWidth={0.12}
        />
      ))}
    </svg>
  );
}

/** The characters of the landing page field, from empty to densest. */
const LEVELS = [" ", "·", ":", "-", "=", "+", "@"];
const CELL = { width: 7, height: 10 };
/** The cells that show: columns 1 to 18 and rows 1 to 12 of the 20 x 14 grid, as the AsciiIcon does. */
const VIEW = { col: 1, row: 1, cols: 18, rows: 12 };

const level = (v: number) => (v >= 0.5 ? 6 : v >= 0.28 ? 5 : v >= 0.14 ? 2 : 0);

/** A coverage grid as text in an SVG, with the ramp, font and cells of the ASCII icons. */
export function GridIcon({ rows, size }: { rows: readonly string[]; size: number }) {
  const width = VIEW.cols * CELL.width;
  const height = VIEW.rows * CELL.height;
  const lines: { y: number; text: string }[] = [];
  for (let r = 0; r < VIEW.rows; r += 1) {
    const row = rows[r + VIEW.row] ?? "";
    let text = "";
    for (let c = 0; c < VIEW.cols; c += 1)
      text += LEVELS[level(parseInt(row[c + VIEW.col] ?? "0", 36) / 35)];
    lines.push({ y: (r + 1) * CELL.height - 2, text });
  }
  // One text line per row: the font's advance is 0.6em, so letter-spacing widens it to one cell.
  const spacing = CELL.width - 0.6 * 8.4;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className="shrink-0"
      style={{ width: size, height: (size * height) / width }}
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

export const LargeIcon = ({ name, size }: { name: IconName; size: number }) => (
  <GridIcon rows={LARGE_GRID[name]!} size={size} />
);
