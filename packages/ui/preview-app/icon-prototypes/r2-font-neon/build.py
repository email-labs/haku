"""Build Haku R2 Neon icon font (CFF WOFF2 + OpenType ss01 optical master) and fallback ASCII grids.

Run from packages/ui:
  uv run --no-project --with fonttools --with brotli --with skia-pathops \
    python3 preview-app/icon-prototypes/r2-font-neon/build.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pathops
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.qu2cuPen import Qu2CuPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent
COMMIT_MONO = (
    HERE.parents[2]
    / "node_modules/@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff2"
)

# Read CommitMono's exact vertical & horizontal metrics and scale cleanly to UPM = 1600
# so 1 CSS px at 16px = 100 font units and 1 CSS px at 20px = 80 font units.
src = TTFont(COMMIT_MONO)
SRC_UPM = src["head"].unitsPerEm  # 1000
UPM = 1600
SCALE = UPM / SRC_UPM  # 1.6

SRC_ADV = src["hmtx"][src.getBestCmap()[ord("H")]][0]  # 600 (0.6em = 1ch)
ADVANCE_1CH = round(SRC_ADV * SCALE)  # 960
ADVANCE = ADVANCE_1CH * 2  # 1920 = exact 2ch double-width monospace cell

ASCENT = round(src["hhea"].ascent * SCALE)  # 1440
DESCENT = round(src["hhea"].descent * SCALE)  # -320
LINE_GAP = round(src["hhea"].lineGap * SCALE)  # 0
CAP_HEIGHT = round(src["OS/2"].sCapHeight * SCALE)  # 1120 (center = 560)
X_HEIGHT = round(src["OS/2"].sxHeight * SCALE)  # 864

K = 0.5522847498307936  # cubic Bezier circle kappa

ICON_ORDER = [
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
]

# Icons not already present in preview-app/ascii-icons/coverage.ts
FALLBACK_ASCII = {"copy", "refresh", "filter", "eye", "eye-off", "sidebar"}


# ---- Exact geometric path primitives (y-down drawing coordinates) ----

def p_rect(x0: float, y0: float, x1: float, y1: float) -> pathops.Path:
    """Filled rectangle from (x0, y0) to (x1, y1)."""
    p = pathops.Path()
    p.moveTo(x0, y0)
    p.lineTo(x1, y0)
    p.lineTo(x1, y1)
    p.lineTo(x0, y1)
    p.close()
    return p


def p_rect_frame(x0: float, y0: float, x1: float, y1: float, w: float) -> pathops.Path:
    """Crisp hollow rectangle with outer bounds [x0..x1] x [y0..y1] and exact wall thickness w."""
    outer = p_rect(x0, y0, x1, y1)
    inner = p_rect(x0 + w, y0 + w, x1 - w, y1 - w)
    return pathops.op(outer, inner, pathops.PathOp.DIFFERENCE)


def p_ellipse(cx: float, cy: float, rx: float, ry: float) -> pathops.Path:
    """Filled 4-segment cubic Bezier ellipse (same construction as CommitMono's O and circle)."""
    kx, ky = rx * K, ry * K
    p = pathops.Path()
    p.moveTo(cx + rx, cy)
    p.cubicTo(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry)
    p.cubicTo(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy)
    p.cubicTo(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry)
    p.cubicTo(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy)
    p.close()
    return p


def p_ring(cx: float, cy: float, rx_out: float, ry_out: float, w: float) -> pathops.Path:
    """Hollow ellipse/circle with exact outer radii and wall thickness w."""
    outer = p_ellipse(cx, cy, rx_out, ry_out)
    inner = p_ellipse(cx, cy, rx_out - w, ry_out - w)
    return pathops.op(outer, inner, pathops.PathOp.DIFFERENCE)


def p_polyline(
    pts: list[tuple[float, float]],
    w: float,
    closed: bool = False,
    cap: pathops.LineCap = pathops.LineCap.BUTT_CAP,
    join: pathops.LineJoin = pathops.LineJoin.MITER_JOIN,
) -> pathops.Path:
    """Stroke an open or closed polyline using Skia's exact path stroker."""
    p = pathops.Path()
    p.moveTo(*pts[0])
    for x, y in pts[1:]:
        p.lineTo(x, y)
    if closed:
        p.close()
    p.stroke(w, cap, join, 4.0)
    return p


def p_arc(
    cx: float,
    cy: float,
    r: float,
    a0_deg: float,
    a1_deg: float,
    w: float,
    cap: pathops.LineCap = pathops.LineCap.BUTT_CAP,
) -> pathops.Path:
    """Stroke a circular arc from a0_deg to a1_deg (clockwise in y-down, 0 deg = 3 o'clock)."""
    sweep = a1_deg - a0_deg
    steps = max(1, math.ceil(abs(sweep) / 45.0))
    step_rad = math.radians(sweep / steps)
    a = math.radians(a0_deg)

    p = pathops.Path()
    p.moveTo(cx + r * math.cos(a), cy + r * math.sin(a))
    for _ in range(steps):
        a_next = a + step_rad
        alpha = (4.0 / 3.0) * math.tan(step_rad / 4.0)
        x0, y0 = cx + r * math.cos(a), cy + r * math.sin(a)
        x3, y3 = cx + r * math.cos(a_next), cy + r * math.sin(a_next)
        x1 = x0 - alpha * r * math.sin(a)
        y1 = y0 + alpha * r * math.cos(a)
        x2 = x3 + alpha * r * math.sin(a_next)
        y2 = y3 - alpha * r * math.cos(a_next)
        p.cubicTo(x1, y1, x2, y2, x3, y3)
        a = a_next
    p.stroke(w, cap, pathops.LineJoin.MITER_JOIN, 4.0)
    return p


def p_eye_almond(cx: float, cy: float, half_w: float, half_h: float, w: float) -> pathops.Path:
    """Symmetric geometric CommitMono eye almond outline."""
    x_l, x_r = cx - half_w, cx + half_w
    # Cubic control points create a clean open almond with crisp corners and generous interior.
    ctrl_dx = half_w * 0.48
    ctrl_dy = half_h * 1.15
    p = pathops.Path()
    p.moveTo(x_l, cy)
    p.cubicTo(cx - ctrl_dx, cy - ctrl_dy, cx + ctrl_dx, cy - ctrl_dy, x_r, cy)
    p.cubicTo(cx + ctrl_dx, cy + ctrl_dy, cx - ctrl_dx, cy + ctrl_dy, x_l, cy)
    p.close()
    p.stroke(w, pathops.LineCap.BUTT_CAP, pathops.LineJoin.BEVEL_JOIN, 2.0)
    return p


def p_gear(
    cx: float,
    cy: float,
    r_root: float,
    r_tip: float,
    teeth: int,
    tooth_half_deg: float,
    base_half_deg: float,
    r_bore_out: float,
    w: float,
    start_deg: float = -90.0,
) -> pathops.Path:
    """Geometric gear with flat-topped teeth + centered circular bore ring."""
    pts: list[tuple[float, float]] = []
    step = 360.0 / teeth
    for i in range(teeth):
        a = start_deg + i * step
        for da, r in [
            (-base_half_deg, r_root),
            (-tooth_half_deg, r_tip),
            (tooth_half_deg, r_tip),
            (base_half_deg, r_root),
        ]:
            rad = math.radians(a + da)
            pts.append((cx + r * math.cos(rad), cy + r * math.sin(rad)))
    outer = p_polyline(pts, w, closed=True, join=pathops.LineJoin.MITER_JOIN)
    bore = p_ring(cx, cy, r_bore_out, r_bore_out, w)
    return union_all([outer, bore])


def union_all(parts: list[pathops.Path]) -> pathops.Path:
    res = pathops.Path()
    for part in parts:
        res = pathops.op(res, part, pathops.PathOp.UNION)
    return res


# ---- 16px Optical Master (15x15 odd integer pixel grid, w = 1.0 = exact 1.00px at 16px) ----

def build_16() -> dict[str, pathops.Path]:
    w = 1.0
    icons: dict[str, pathops.Path] = {}

    # copy: front 9x9 box [5..14]x[5..14], back L-sheet [1..10]x[1..10] cleanly clipped behind it
    front = p_rect_frame(5, 5, 14, 14, w)
    back_raw = p_rect_frame(1, 1, 10, 10, w)
    back = pathops.op(back_raw, p_rect(5, 5, 14, 14), pathops.PathOp.DIFFERENCE)
    icons["copy"] = union_all([front, back])

    # search: crisp 10px circle centered at (6, 6) + 45 deg handle to (14, 14)
    lens = p_ring(6.0, 6.0, 5.0, 5.0, w)
    handle = p_polyline([(9.2, 9.2), (13.8, 13.8)], w, cap=pathops.LineCap.SQUARE_CAP)
    icons["search"] = union_all([lens, handle])

    # refresh: 295 deg circular arc centered at (7.5, 7.5), r=5.5; endpoint at 328 deg lands
    # dead-center inside the integer-pixel orthogonal arrowhead vertex [12..13]x[4..5].
    arc = p_arc(7.5, 7.5, 5.5, 32.0, 328.0, w)
    ah_v = p_rect(12, 1, 13, 5)
    ah_h = p_rect(8, 4, 13, 5)
    icons["refresh"] = union_all([arc, ah_v, ah_h])

    # globe: 14px diameter outer circle (r=7), dead-center 1px equator y=[7..8], generous ellipse meridian rx=3.3
    outer_circle = p_ring(7.5, 7.5, 7.0, 7.0, w)
    meridian = p_ring(7.5, 7.5, 3.3, 6.8, w)
    # Clip meridian strictly inside outer circle outer boundary so poles never poke past rim
    meridian = pathops.op(meridian, p_ellipse(7.5, 7.5, 7.0, 7.0), pathops.PathOp.INTERSECTION)
    equator = p_rect(1.0, 7.0, 14.0, 8.0)
    icons["globe"] = union_all([outer_circle, meridian, equator])

    # delete: crisp symmetric bin on exact integer pixels
    handle_top = p_rect(5, 1, 10, 2)
    handle_l = p_rect(5, 1, 6, 3)
    handle_r = p_rect(9, 1, 10, 3)
    lid = p_rect(1, 3, 14, 4)
    bin_box = p_rect_frame(2, 3, 13, 14, w)
    flute_l = p_rect(5, 6, 6, 12)
    flute_r = p_rect(9, 6, 10, 12)
    icons["delete"] = union_all([handle_top, handle_l, handle_r, lid, bin_box, flute_l, flute_r])

    # mail: crisp 13x11 sharp envelope [1..14]x[2..13] + V flap to dead-center (7.5, 8.2)
    env_box = p_rect_frame(1, 2, 14, 13, w)
    flap = p_polyline([(1.5, 2.8), (7.5, 8.2), (13.5, 2.8)], w, join=pathops.LineJoin.MITER_JOIN)
    flap = pathops.op(flap, p_rect(1, 2, 14, 13), pathops.PathOp.INTERSECTION)
    icons["mail"] = union_all([env_box, flap])

    # inbox: sharp geometric tray with crisp centered notch
    # Top edge y=[2..3] x=[3..12], slanted walls down to y=8, lower box [1..14]x[8..13]
    tray_outline = p_polyline(
        [(3.2, 2.5), (11.8, 2.5), (13.5, 8.5), (13.5, 12.5), (1.5, 12.5), (1.5, 8.5)],
        w,
        closed=True,
        join=pathops.LineJoin.MITER_JOIN,
    )
    # Snap flat top/bottom/side bars tightly so edges are razor-clean
    lip = p_polyline(
        [(1.5, 8.5), (5.0, 8.5), (6.0, 10.3), (9.0, 10.3), (10.0, 8.5), (13.5, 8.5)],
        w,
        join=pathops.LineJoin.MITER_JOIN,
    )
    icons["inbox"] = union_all([tray_outline, lip])

    # settings: crisp 6-tooth gear (top & bottom teeth flat horizontal at -90 & +90 deg) + open center bore
    icons["settings"] = p_gear(
        cx=7.5,
        cy=7.5,
        r_root=4.7,
        r_tip=6.8,
        teeth=6,
        tooth_half_deg=11.0,
        base_half_deg=16.0,
        r_bore_out=2.3,
        w=w,
        start_deg=-90.0,
    )

    # filter: crisp wide funnel [1..14] tapering to open 3px spout [6..9] with angled tip
    funnel = p_polyline(
        [(1.5, 2.5), (13.5, 2.5), (9.0, 8.0), (9.0, 13.2), (6.0, 11.7), (6.0, 8.0)],
        w,
        closed=True,
        join=pathops.LineJoin.MITER_JOIN,
    )
    icons["filter"] = funnel

    # eye: wide 14px geometric almond + crisp centered iris ring (2.4px outer, 1.4px inner)
    almond = p_eye_almond(7.5, 7.5, half_w=6.8, half_h=4.3, w=w)
    iris = p_ring(7.5, 7.5, 2.4, 2.4, w)
    eye = union_all([almond, iris])
    icons["eye"] = eye

    # eye-off: same eye with a 2.8px knockout void carved out along the diagonal + crisp 1px slash
    slash_pts = [(2.0, 13.0), (13.0, 2.0)]
    knockout = p_polyline(slash_pts, 2.9, cap=pathops.LineCap.SQUARE_CAP)
    slash = p_polyline(slash_pts, w, cap=pathops.LineCap.SQUARE_CAP)
    icons["eye-off"] = union_all([pathops.op(eye, knockout, pathops.PathOp.DIFFERENCE), slash])

    # sidebar: crisp 13x11 frame [1..14]x[2..13] + vertical rail divider at x=[5..6]
    sb_frame = p_rect_frame(1, 2, 14, 13, w)
    sb_div = p_rect(5, 2, 6, 13)
    icons["sidebar"] = union_all([sb_frame, sb_div])

    return icons


# ---- 20px Optical Master (ss01: 19x19 odd integer grid, w = 1.25 = 100 units = 1.25px at 20px) ----

def build_20() -> dict[str, pathops.Path]:
    w = 1.25  # 100 font units = 1.25px at 20px (matches CommitMono's 1.20px square/circle symbols)
    icons: dict[str, pathops.Path] = {}

    # copy: front [6.5..17.5]x[6.5..18], back [1.5..12.5]x[1..12.5]
    front = p_rect_frame(6.5, 6.5, 17.5, 18.0, w)
    back_raw = p_rect_frame(1.5, 1.0, 12.5, 12.5, w)
    back = pathops.op(back_raw, p_rect(6.5, 6.5, 17.5, 18.0), pathops.PathOp.DIFFERENCE)
    icons["copy"] = union_all([front, back])

    # search: crisp lens + 45 deg handle
    lens = p_ring(7.75, 7.75, 6.25, 6.25, w)
    handle = p_polyline([(11.9, 11.9), (17.2, 17.2)], w, cap=pathops.LineCap.SQUARE_CAP)
    icons["search"] = union_all([lens, handle])

    # refresh: 296 deg circular arc centered at (9.5, 9.5), r=7.0; endpoint at 328 deg lands
    # dead-center inside the orthogonal arrowhead vertex [14.8..16.05]x[5.2..6.45].
    arc = p_arc(9.5, 9.5, 7.0, 32.0, 328.0, w)
    ah_v = p_rect(14.8, 1.5, 16.05, 6.45)
    ah_h = p_rect(10.5, 5.2, 16.05, 6.45)
    icons["refresh"] = union_all([arc, ah_v, ah_h])

    # globe: 17px diameter circle + generous meridian + dead-center equator
    outer_circle = p_ring(9.5, 9.5, 8.5, 8.5, w)
    meridian = p_ring(9.5, 9.5, 4.1, 8.3, w)
    meridian = pathops.op(meridian, p_ellipse(9.5, 9.5, 8.5, 8.5), pathops.PathOp.INTERSECTION)
    equator = p_rect(1.5, 9.5 - w / 2, 17.5, 9.5 + w / 2)
    icons["globe"] = union_all([outer_circle, meridian, equator])

    # delete: refined bin with gentle taper + two clean vertical flutes
    handle = p_polyline(
        [(6.75, 4.2), (6.75, 2.0), (12.25, 2.0), (12.25, 4.2)],
        w,
        join=pathops.LineJoin.MITER_JOIN,
    )
    lid = p_rect(2.0, 4.0, 17.0, 4.0 + w)
    bin_body = p_polyline(
        [(3.75, 4.6), (4.5, 17.0), (14.5, 17.0), (15.25, 4.6)],
        w,
        join=pathops.LineJoin.MITER_JOIN,
    )
    flute_l = p_rect(7.5 - w / 2, 7.5, 7.5 + w / 2, 14.5)
    flute_r = p_rect(11.5 - w / 2, 7.5, 11.5 + w / 2, 14.5)
    icons["delete"] = union_all([handle, lid, bin_body, flute_l, flute_r])

    # mail: crisp 17x13 envelope [1..18]x[3..16] + V flap
    env_box = p_rect_frame(1.0, 3.0, 18.0, 16.0, w)
    flap = p_polyline([(1.8, 3.9), (9.5, 10.6), (17.2, 3.9)], w, join=pathops.LineJoin.MITER_JOIN)
    flap = pathops.op(flap, p_rect(1.0, 3.0, 18.0, 16.0), pathops.PathOp.INTERSECTION)
    icons["mail"] = union_all([env_box, flap])

    # inbox: sharp geometric tray with centered notch
    tray_outline = p_polyline(
        [(4.2, 2.8), (14.8, 2.8), (17.2, 10.6), (17.2, 16.2), (1.8, 16.2), (1.8, 10.6)],
        w,
        closed=True,
        join=pathops.LineJoin.MITER_JOIN,
    )
    lip = p_polyline(
        [(1.8, 10.6), (6.3, 10.6), (7.5, 13.0), (11.5, 13.0), (12.7, 10.6), (17.2, 10.6)],
        w,
        join=pathops.LineJoin.MITER_JOIN,
    )
    icons["inbox"] = union_all([tray_outline, lip])

    # settings: refined 8-tooth gear (cardinal teeth locked flat on H & V axes!) + crisp bore ring
    icons["settings"] = p_gear(
        cx=9.5,
        cy=9.5,
        r_root=6.3,
        r_tip=8.5,
        teeth=8,
        tooth_half_deg=8.0,
        base_half_deg=12.5,
        r_bore_out=3.0,
        w=w,
        start_deg=-90.0,
    )

    # filter: crisp wide funnel
    funnel = p_polyline(
        [(2.0, 2.8), (17.0, 2.8), (11.4, 10.0), (11.4, 16.6), (7.6, 14.7), (7.6, 10.0)],
        w,
        closed=True,
        join=pathops.LineJoin.MITER_JOIN,
    )
    icons["filter"] = funnel

    # eye: wide 17.2px almond + crisp centered iris ring
    almond = p_eye_almond(9.5, 9.5, half_w=8.6, half_h=5.4, w=w)
    iris = p_ring(9.5, 9.5, 3.0, 3.0, w)
    eye = union_all([almond, iris])
    icons["eye"] = eye

    # eye-off: clean knockout slash
    slash_pts = [(2.5, 16.5), (16.5, 2.5)]
    knockout = p_polyline(slash_pts, 3.6, cap=pathops.LineCap.SQUARE_CAP)
    slash = p_polyline(slash_pts, w, cap=pathops.LineCap.SQUARE_CAP)
    icons["eye-off"] = union_all([pathops.op(eye, knockout, pathops.PathOp.DIFFERENCE), slash])

    # sidebar: 17x13 frame + vertical rail divider + two crisp nav-row ticks inside the left rail
    sb_frame = p_rect_frame(1.0, 3.0, 18.0, 16.0, w)
    sb_div = p_rect(6.5, 3.0, 6.5 + w, 16.0)
    tick1 = p_rect(3.2, 6.5, 5.4, 6.5 + 1.0)
    tick2 = p_rect(3.2, 9.5, 5.0, 9.5 + 1.0)
    icons["sidebar"] = union_all([sb_frame, sb_div, tick1, tick2])

    return icons


# ---- Convert pathops.Path -> CFF T2CharString (with exact Y-up transform + CFF winding) ----

def to_font_path(p: pathops.Path, ox: float, oy: float, scale: float) -> pathops.Path:
    """Transform y-down grid path into font Y-up coordinates and normalize CFF winding (CCW outer)."""
    # Affine transform: x' = scale * x + ox, y' = -scale * y + oy
    p_copy = p.transform(scale, 0, 0, -scale, ox, oy)
    p_copy.convertConicsToQuads()
    # CFF requires counter-clockwise outer contours (clockwise=False)
    return pathops.simplify(p_copy, fix_winding=True, clockwise=False)


class RoundPointPen:
    """Wraps a T2CharStringPen / Qu2CuPen and rounds coordinates cleanly to font integers."""

    def __init__(self, target):
        self.target = target

    def moveTo(self, pt):
        self.target.moveTo((round(pt[0]), round(pt[1])))

    def lineTo(self, pt):
        self.target.lineTo((round(pt[0]), round(pt[1])))

    def curveTo(self, *pts):
        self.target.curveTo(*((round(x), round(y)) for x, y in pts))

    def qCurveTo(self, *pts):
        self.target.qCurveTo(*((round(x), round(y)) for x, y in pts))

    def closePath(self):
        self.target.closePath()

    def endPath(self):
        self.target.endPath()


def path_to_charstring(font_path: pathops.Path, width: int):
    t2 = T2CharStringPen(width, None)
    # Qu2CuPen converts any quadratic segments emitted by pathops into exact cubic Beziers for CFF.
    q2c = Qu2CuPen(RoundPointPen(t2), max_err=0.5, all_cubic=True)
    font_path.draw(q2c)
    cs = t2.getCharString()
    # Measure exact xMin for hmtx LSB
    bounds = font_path.bounds
    lsb = round(bounds[0]) if bounds is not None else 0
    return cs, lsb


# ---- Analytical 20x14 base-36 coverage ASCII grid generator (matches ascii-icons/coverage.ts) ----

BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz"


def sample_coverage_grid(path_20: pathops.Path) -> list[str]:
    """Sample a 19x19 icon path into the exact 20x14 base-36 coverage format of ascii-icons/coverage.ts.

    In coverage.ts: full grid is 20 cols x 14 rows covering [-1.5 .. 25.5] on a 24x24 icon box
    (view is cols 1..18, rows 1..12). Map our 19x19 artwork (active area [1..18]) cleanly into [2..22]
    of the 24-unit box, and dilate slightly (+0.45 grid units) to match AsciiIcon's bold 1.7/24 stroke weight.
    """
    # Map 19x19 coords (center 9.5, span ~17) -> 24x24 coords (center 12.0, span ~20)
    scale = 20.0 / 17.0
    p24 = path_20.transform(scale, 0, 0, scale, 12.0 - 9.5 * scale, 12.0 - 9.5 * scale)
    # Add a subtle halo stroke to match the fuller visual weight of hand-drawn coverage.ts icons
    halo = pathops.Path(p24)
    halo.stroke(0.75, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 2.0)
    halo.convertConicsToQuads()
    p24.convertConicsToQuads()
    thick = pathops.op(p24, halo, pathops.PathOp.UNION)

    origin = -1.5
    span = 27.0
    cols, rows = 20, 14
    cw = span / cols
    ch = span / rows
    cell_area = cw * ch

    out_rows: list[str] = []
    for r in range(rows):
        y0 = origin + r * ch
        y1 = y0 + ch
        chars: list[str] = []
        for c in range(cols):
            x0 = origin + c * cw
            x1 = x0 + cw
            cell = p_rect(x0, y0, x1, y1)
            inter = pathops.op(thick, cell, pathops.PathOp.INTERSECTION)
            cov = min(1.0, max(0.0, abs(inter.area) / cell_area))
            chars.append(BASE36[round(cov * 35)])
        out_rows.append("".join(chars))
    return out_rows


def main() -> None:
    icons_16 = build_16()
    icons_20 = build_20()

    # Glyph order: .notdef, 12 default (16px optical master), 12 ss01 (20px optical master)
    glyph_order = [".notdef"]
    glyph_order += [f"icon_{name.replace('-', '_')}" for name in ICON_ORDER]
    glyph_order += [f"icon_{name.replace('-', '_')}.20" for name in ICON_ORDER]

    cmap = {0xE000 + i: f"icon_{name.replace('-', '_')}" for i, name in enumerate(ICON_ORDER)}

    charstrings = {}
    metrics = {}

    # .notdef: clean empty square box in CommitMono style
    notdef_path = to_font_path(p_rect_frame(3, 1, 12, 14, 1.0), ox=210, oy=1300, scale=100)
    charstrings[".notdef"], lsb = path_to_charstring(notdef_path, ADVANCE)
    metrics[".notdef"] = (ADVANCE, lsb)

    # 16px default master: 15x15 grid, 1 grid unit = 100 font units (exact 1.00px at 16px)
    # Center (7.5, 7.5) -> (960, 550) (exact 2ch horizontal center, 0.1px from CommitMono cap-center 560)
    for name in ICON_ORDER:
        gname = f"icon_{name.replace('-', '_')}"
        fp = to_font_path(icons_16[name], ox=210.0, oy=1300.0, scale=100.0)
        charstrings[gname], lsb = path_to_charstring(fp, ADVANCE)
        metrics[gname] = (ADVANCE, lsb)

    # 20px optical master (ss01): 19x19 grid, 1 grid unit = 80 font units (exact 1.00px at 20px)
    # Center (9.5, 9.5) -> (960, 560) (exact 2ch horizontal center AND exact CommitMono cap-center 560)
    for name in ICON_ORDER:
        gname = f"icon_{name.replace('-', '_')}.20"
        fp = to_font_path(icons_20[name], ox=200.0, oy=1320.0, scale=80.0)
        charstrings[gname], lsb = path_to_charstring(fp, ADVANCE)
        metrics[gname] = (ADVANCE, lsb)

    fb = FontBuilder(UPM, isTTF=False)
    fb.setupGlyphOrder(glyph_order)
    fb.setupCharacterMap(cmap)
    fb.setupCFF(
        psName="HakuIconsNeon-Regular",
        fontInfo={"FullName": "Haku Icons Neon Regular", "FamilyName": "Haku Icons Neon"},
        charStringsDict=charstrings,
        privateDict={},
    )
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=ASCENT, descent=DESCENT, lineGap=LINE_GAP)
    fb.setupNameTable(
        {
            "familyName": "Haku Icons Neon",
            "styleName": "Regular",
            "uniqueFontIdentifier": "HakuIconsNeon-Regular-v1",
            "psName": "HakuIconsNeon-Regular",
        }
    )
    os2 = src["OS/2"]
    fb.setupOS2(
        sTypoAscender=ASCENT,
        sTypoDescender=DESCENT,
        sTypoLineGap=LINE_GAP,
        usWinAscent=ASCENT,
        usWinDescent=abs(DESCENT),
        fsSelection=os2.fsSelection,
        sCapHeight=CAP_HEIGHT,
        sxHeight=X_HEIGHT,
        achVendID="HAKU",
    )
    fb.setupPost(isFixedPitch=1)

    # OpenType GSUB feature ss01 swaps default 16px optical master -> 20px optical master
    # on the EXACT SAME Private Use Area codepoints.
    subs = "\n".join(
        f"  sub icon_{n.replace('-', '_')} by icon_{n.replace('-', '_')}.20;" for n in ICON_ORDER
    )
    fea = f"""
languagesystem DFLT dflt;
languagesystem latn dflt;

feature ss01 {{
{subs}
}} ss01;
"""
    addOpenTypeFeaturesFromString(fb.font, fea)

    fb.font.flavor = "woff2"
    fb.font.recalcTimestamp = False
    out_font = HERE / "haku-icons-neon.woff2"
    fb.save(out_font)

    # Also build coverage ASCII grids for the 6 icons not in preview-app/ascii-icons/coverage.ts
    coverage_grids = {
        name: sample_coverage_grid(icons_20[name])
        for name in ICON_ORDER
        if name in FALLBACK_ASCII
    }

    glyph_map = {name: chr(0xE000 + i) for i, name in enumerate(ICON_ORDER)}
    codepoints = {name: f"U+{0xE000 + i:04X}" for i, name in enumerate(ICON_ORDER)}

    ts_out = (
        "// Generated by build.py — do not edit by hand.\n"
        f"export const ICON_NAMES = {json.dumps(ICON_ORDER)} as const;\n"
        "export type IconName = (typeof ICON_NAMES)[number];\n\n"
        f"export const GLYPHS: Record<IconName, string> = {json.dumps(glyph_map, indent=2)};\n\n"
        f"export const CODEPOINTS: Record<IconName, string> = {json.dumps(codepoints, indent=2)};\n\n"
        "/** 20x14 base-36 coverage grids (same format as ascii-icons/coverage.ts) for icons not in AsciiIcon. */\n"
        f"export const FALLBACK_COVERAGE: Partial<Record<IconName, readonly string[]>> = {json.dumps(coverage_grids, indent=2)};\n"
    )
    (HERE / "glyphs.ts").write_text(ts_out)

    print(
        f"Built {out_font.name} ({out_font.stat().st_size} bytes), "
        f"UPM={UPM}, advance={ADVANCE} (2ch), ascent={ASCENT}, descent={DESCENT}, "
        f"capHeight={CAP_HEIGHT}, glyphs={len(glyph_order)} (12 x 2 optical masters)"
    )


if __name__ == "__main__":
    main()
