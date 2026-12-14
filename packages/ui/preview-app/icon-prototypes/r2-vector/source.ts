// PROTOTYPE (#210) round 2, "one vector, two renders": the ONE source of every icon.
// Each icon is a few stroked shapes on a 24-unit square. build.ts renders them to the large
// coverage-ASCII grid and to 1-bit 16px and 20px grids; the page draws them as SVG. Nothing is
// drawn twice.

export type Pt = readonly [number, number];
export type Seg =
  | readonly ["M", number, number]
  | readonly ["L", number, number]
  | readonly ["C", number, number, number, number, number, number]
  | readonly ["Z"];
export type Prim =
  | { k: "poly"; pts: readonly Pt[]; closed?: boolean; fill?: boolean }
  | { k: "circle"; c: Pt; r: number; fill?: boolean }
  | { k: "ellipse"; c: Pt; rx: number; ry: number }
  /** Degrees, clockwise from 3 o'clock (y points down), drawn from a0 to a1 clockwise. */
  | { k: "arc"; c: Pt; r: number; a0: number; a1: number }
  | { k: "path"; segs: readonly Seg[] };

export type IconDef = {
  draw: readonly Prim[];
  /** Knocked out of `draw`, this wide in units (a gap round a slash). */
  cut?: { prims: readonly Prim[]; width: number };
  /** Drawn after the cut, so it stays whole. */
  over?: readonly Prim[];
  /** Even sizes cannot centre a one-pixel line: draw the top half and mirror it, so the icon is symmetric. */
  mirror?: "y";
  /** A simpler drawing for one pixel size, where the main one holds too much detail. */
  at?: Partial<Record<16 | 20, Omit<IconDef, "at" | "mirror">>>;
};

export const ICON_NAMES = [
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
export type IconName = (typeof ICON_NAMES)[number];

/** Stroke width in units, on the 24-unit square. */
export const STROKE = 1.7;
export const BOX = 24;

const rad = (d: number) => (d * Math.PI) / 180;
const at = (c: Pt, r: number, deg: number): Pt => [
  c[0] + r * Math.cos(rad(deg)),
  c[1] + r * Math.sin(rad(deg)),
];

/** A chevron arrowhead: its tip, the direction it points (degrees) and the length of its barbs. */
function head(tip: Pt, deg: number, len: number): Prim {
  return { k: "poly", pts: [at(tip, len, deg + 150), tip, at(tip, len, deg - 150)] };
}

/** A toothed gear outline. */
function gear(c: Pt, rIn: number, rOut: number, teeth: number, top = 0.2, base = 0.36): Prim {
  const pts: Pt[] = [];
  const step = 360 / teeth;
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step - 90;
    pts.push(at(c, rIn, a - step * base), at(c, rOut, a - step * top));
    pts.push(at(c, rOut, a + step * top), at(c, rIn, a + step * base));
  }
  return { k: "poly", pts, closed: true };
}

const refreshC: Pt = [12, 12];
const refreshEnd = 250;

const lid: Prim = {
  k: "path",
  segs: [["M", 2, 12], ["C", 6, 5.5, 18, 5.5, 22, 12], ["C", 18, 18.5, 6, 18.5, 2, 12], ["Z"]],
};
const slash: Prim = {
  k: "poly",
  pts: [
    [4, 20],
    [20, 4],
  ],
};

export const ICONS: Record<IconName, IconDef> = {
  copy: {
    draw: [
      {
        k: "poly",
        pts: [
          [9, 8],
          [21, 8],
          [21, 21],
          [9, 21],
        ],
        closed: true,
      },
      {
        k: "poly",
        pts: [
          [9, 16],
          [4, 16],
          [4, 3],
          [15, 3],
          [15, 8],
        ],
      },
    ],
  },
  search: {
    draw: [
      { k: "circle", c: [10.5, 10.5], r: 6.5 },
      {
        k: "poly",
        pts: [
          [15.3, 15.3],
          [21, 21],
        ],
      },
    ],
  },
  refresh: {
    draw: [
      { k: "arc", c: refreshC, r: 8, a0: -40, a1: refreshEnd },
      head(at(refreshC, 8, refreshEnd), refreshEnd + 90 - 10, 4.5),
    ],
  },
  globe: {
    draw: [
      { k: "circle", c: [12, 12], r: 9 },
      { k: "ellipse", c: [12, 12], rx: 4, ry: 9 },
      {
        k: "poly",
        pts: [
          [3, 12],
          [21, 12],
        ],
      },
    ],
  },
  delete: {
    draw: [
      {
        k: "poly",
        pts: [
          [4, 6],
          [20, 6],
        ],
      },
      {
        k: "poly",
        pts: [
          [9, 6],
          [9, 3],
          [15, 3],
          [15, 6],
        ],
      },
      {
        k: "poly",
        pts: [
          [6, 6],
          [7, 21],
          [17, 21],
          [18, 6],
        ],
      },
      {
        k: "poly",
        pts: [
          [10, 10],
          [10, 17],
        ],
      },
      {
        k: "poly",
        pts: [
          [14, 10],
          [14, 17],
        ],
      },
    ],
  },
  mail: {
    draw: [
      {
        k: "poly",
        pts: [
          [3, 5],
          [21, 5],
          [21, 19],
          [3, 19],
        ],
        closed: true,
      },
      {
        k: "poly",
        pts: [
          [3.6, 6],
          [12, 13],
          [20.4, 6],
        ],
      },
    ],
  },
  inbox: {
    draw: [
      {
        k: "poly",
        pts: [
          [3, 13],
          [6, 4],
          [18, 4],
          [21, 13],
          [21, 20],
          [3, 20],
        ],
        closed: true,
      },
      {
        k: "poly",
        pts: [
          [3, 13],
          [8, 13],
          [9, 16],
          [15, 16],
          [16, 13],
          [21, 13],
        ],
      },
    ],
  },
  settings: {
    draw: [gear([12, 12], 7.6, 10.4, 8), { k: "circle", c: [12, 12], r: 3 }],
    at: {
      20: {
        draw: [gear([12, 12], 7.4, 10.4, 8, 0.24, 0.32), { k: "circle", c: [12, 12], r: 3.2 }],
      },
    },
  },
  filter: {
    draw: [
      {
        k: "poly",
        pts: [
          [3, 4],
          [21, 4],
          [14, 12.5],
          [14, 20],
          [10, 20],
          [10, 12.5],
        ],
        closed: true,
      },
    ],
  },
  eye: {
    draw: [lid, { k: "circle", c: [12, 12], r: 3 }],
    mirror: "y",
  },
  "eye-off": {
    draw: [lid, { k: "circle", c: [12, 12], r: 3 }],
    cut: { prims: [slash], width: 4.6 },
    over: [slash],
    mirror: "y",
    at: { 16: { draw: [lid], cut: { prims: [slash], width: 4.6 }, over: [slash] } },
  },
  sidebar: {
    draw: [
      {
        k: "poly",
        pts: [
          [3, 4],
          [21, 4],
          [21, 20],
          [3, 20],
        ],
        closed: true,
      },
      {
        k: "poly",
        pts: [
          [9, 4],
          [9, 20],
        ],
      },
    ],
  },
};

// ---- SVG ----

const n = (v: number) => String(Math.round(v * 1000) / 1000);

/** The SVG path `d` of a primitive, in its own units. */
export function toD(p: Prim): string {
  switch (p.k) {
    case "poly":
      return (
        p.pts.map((q, i) => `${i === 0 ? "M" : "L"}${n(q[0])} ${n(q[1])}`).join(" ") +
        (p.closed ? " Z" : "")
      );
    case "circle":
      return `M${n(p.c[0] - p.r)} ${n(p.c[1])} a${n(p.r)} ${n(p.r)} 0 1 0 ${n(2 * p.r)} 0 a${n(p.r)} ${n(p.r)} 0 1 0 ${n(-2 * p.r)} 0`;
    case "ellipse":
      return `M${n(p.c[0] - p.rx)} ${n(p.c[1])} a${n(p.rx)} ${n(p.ry)} 0 1 0 ${n(2 * p.rx)} 0 a${n(p.rx)} ${n(p.ry)} 0 1 0 ${n(-2 * p.rx)} 0`;
    case "arc": {
      const a = at(p.c, p.r, p.a0);
      const b = at(p.c, p.r, p.a1);
      return `M${n(a[0])} ${n(a[1])} A${n(p.r)} ${n(p.r)} 0 ${Math.abs(p.a1 - p.a0) > 180 ? 1 : 0} ${p.a1 > p.a0 ? 1 : 0} ${n(b[0])} ${n(b[1])}`;
    }
    case "path":
      return p.segs
        .map(
          (s) =>
            s[0] +
            s
              .slice(1)
              .map((v) => n(v as number))
              .join(" "),
        )
        .join(" ");
  }
}

export const isFilled = (p: Prim) => (p.k === "poly" || p.k === "circle") && p.fill === true;
