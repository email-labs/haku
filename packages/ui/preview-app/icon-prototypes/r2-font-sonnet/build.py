"""PROTOTYPE (#210) round 2: two icon fonts drawn on the pixel grid of one font size each.

From packages/ui:
  uv run --no-project --with fonttools --with shapely --with brotli python preview-app/icon-prototypes/r2-font-sonnet/build.py

Writes haku-icons-16.woff2, haku-icons-20.woff2 and generated.ts (code points, and the large coverage
grids rasterised from the 20px drawings). Nothing else in the repo reads this script.
"""

import json
from math import cos, sin, pi, atan2, hypot
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

HERE = Path(__file__).resolve().parent

# CommitMono: 1000 upm, ascent 900, descent 200, cap height 700, advance 600.
# Each font's em is N pixels, 100 font units per pixel, so a point on the drawing grid is a whole pixel.
SIZES = {
    16: dict(width=1, bearing=2, below=2),   # one-pixel strokes; the 16px box sits from 2px below the baseline
    20: dict(width=2, bearing=2, below=3),   # two-pixel strokes
}
RES = 24


def line(pts, w, cap=2):
    return LineString(pts).buffer(w / 2, cap_style=cap, join_style=2, mitre_limit=4, resolution=RES)


def ring(pts, w):
    return LineString([*pts, pts[0]]).buffer(w / 2, join_style=2, mitre_limit=4, resolution=RES)


def circle(cx, cy, r, w):
    return Point(cx, cy).buffer(r + w / 2, resolution=64).difference(Point(cx, cy).buffer(r - w / 2, resolution=64))


def disc(cx, cy, r):
    return Point(cx, cy).buffer(r, resolution=64)


def ellipse(cx, cy, rx, ry, w):
    def e(a, b):
        return affinity.scale(Point(cx, cy).buffer(1, resolution=64), a, b)
    return e(rx + w / 2, ry + w / 2).difference(e(rx - w / 2, ry - w / 2))


def arc_pts(cx, cy, r, a0, a1, n=48):
    return [(cx + r * cos(a0 + (a1 - a0) * i / n), cy + r * sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def tri(*pts):
    return Polygon(pts)


def icons(N):
    W = SIZES[N]["width"]

    def n(a, b):
        return a if N == 16 else b

    c = n(8, 10)  # the centre of the box
    out = {}

    # copy: a back sheet that stops one pixel short of the front sheet.
    a, b, f0, f1 = n(1.5, 2), n(10.5, 13), n(5.5, 7), n(14.5, 18)
    gap = n(4, 5)
    out["copy"] = unary_union([
        line([(b, gap), (b, a), (a, a), (a, b), (gap, b)], W),
        ring([(f0, f0), (f1, f0), (f1, f1), (f0, f1)], W),
    ])

    # search
    sc, sr = n(6, 8), n(4.5, 6)
    hs, he = n(9.4, 12.4), n(14.2, 17.6)
    out["search"] = unary_union([
        circle(sc, sc, sr, W),
        line([(hs, hs), (he, he)], W + n(0.6, 0.6), cap=2),
    ])

    # refresh: a 285-degree arc with a filled arrowhead
    r = n(5.5, 7)
    a0, a1 = 35 * pi / 180, 320 * pi / 180
    end = (c + r * cos(a1), c + r * sin(a1))
    tx, ty = -sin(a1), cos(a1)  # clockwise tangent
    nx, ny = cos(a1), sin(a1)
    hl, hw = n(3.5, 4.5), n(2.6, 3.4)
    head = tri((end[0] + tx * hl, end[1] + ty * hl),
               (end[0] + nx * hw, end[1] + ny * hw),
               (end[0] - nx * hw, end[1] - ny * hw))
    out["refresh"] = unary_union([LineString(arc_pts(c, c, r, a0, a1 - 0.08)).buffer(W / 2, cap_style=2, resolution=RES), head])

    # globe: a circle and a meridian ellipse, with two latitudes at 16px and the equator at 20px
    gr = n(6.5, 8)
    inner = Point(c, c).buffer(gr, resolution=64)
    lats = [c - 2.6, c + 2.6] if N == 16 else [c]
    out["globe"] = unary_union([
        circle(c, c, gr, W),
        ellipse(c, c, n(3, 4), gr, W).intersection(inner),
        *[line([(c - gr, y), (c + gr, y)], W).intersection(inner) for y in lats],
    ])

    # delete (bin)
    lid = n(3.5, 4)
    l0, l1 = n(2, 2), n(14, 18)
    hx0, hx1 = n(6.5, 8), n(9.5, 12)
    top = n(1.5, 2)
    bx0, bx1, by = n(3.5, 5), n(12.5, 15), n(14.5, 18)
    ix0, ix1 = n(6.5, 8), n(9.5, 12)
    out["delete"] = unary_union([
        line([(l0, lid), (l1, lid)], W),
        line([(hx0, lid - W / 2), (hx0, top), (hx1, top), (hx1, lid - W / 2)], W),
        line([(bx0, lid + W / 2), (bx0, by), (bx1, by), (bx1, lid + W / 2)], W),
        line([(ix0, n(6.5, 8)), (ix0, n(11.5, 15))], W),
        line([(ix1, n(6.5, 8)), (ix1, n(11.5, 15))], W),
    ])

    # mail
    m0, m1, my0, my1 = n(1.5, 2), n(14.5, 18), n(3.5, 4), n(12.5, 16)
    out["mail"] = unary_union([
        ring([(m0, my0), (m1, my0), (m1, my1), (m0, my1)], W),
        line([(m0 + .5, my0 + .3), (c, n(8.6, 11)), (m1 - .5, my0 + .3)], W),
    ])

    # inbox: a tray with a notch
    i0, i1 = n(1.5, 2), n(14.5, 18)
    it, im, ib = n(2.5, 3), n(9.5, 12), n(13.5, 17)
    t0, t1 = n(4.5, 6), n(11.5, 14)
    n0, n1 = n(5.5, 7), n(10.5, 13)
    nd = n(11.5, 14)
    out["inbox"] = unary_union([
        ring([(t0, it), (t1, it), (i1, im), (i1, ib), (i0, ib), (i0, im)], W),
        line([(i0, im), (n0, im), (n0 + n(1, 1), nd), (n1 - n(1, 1), nd), (n1, im), (i1, im)], W),
    ])

    # settings: a gear with eight teeth and a ring in the middle
    body, tooth, tw = n(5, 6.5), n(7, 9), n(2.6, 3.4)
    teeth = [affinity.rotate(box(c - tw / 2, c - tooth, c + tw / 2, c), k * 45, origin=(c, c)) for k in range(8)]
    gear = unary_union([disc(c, c, body), *teeth])
    out["settings"] = unary_union([
        gear.boundary.buffer(W / 2, join_style=2, mitre_limit=3, resolution=RES),
        circle(c, c, n(2, 3), W),
    ])

    # filter: a funnel
    f0, f1, ft, fm, fb = n(1.5, 2), n(14.5, 18), n(2.5, 3), n(8.5, 10), n(13.5, 17)
    s0, s1 = n(6.5, 8), n(9.5, 12)
    out["filter"] = ring([(f0, ft), (f1, ft), (s1, fm), (s1, fb), (s0, fb), (s0, fm)], W)

    # eye: a lens and a pupil
    hw_, hh = n(7, 9), n(5, 6.5)
    R = (hw_ ** 2 + hh ** 2) / (2 * hh)
    d = R - hh
    top = arc_pts(c, c + d, R, -pi / 2 - atan2(hw_, d), -pi / 2 + atan2(hw_, d), 64)
    bot = [(x, 2 * c - y) for x, y in reversed(top)]
    lens = ring(top + bot[1:-1], W)
    eye = unary_union([lens, disc(c, c, n(2, 3))])
    out["eye"] = eye

    # eye-off: the eye, a gap, a slash
    s0, s1 = n(2.5, 3), n(13.5, 17)
    slash = line([(s0, s0), (s1, s1)], W + n(0.4, 0.4))
    out["eye-off"] = unary_union([eye.difference(slash.buffer(n(1.2, 1.6), cap_style=2)), slash])

    # sidebar: a window with a rail
    w0, w1, wt, wb = n(1.5, 2), n(14.5, 18), n(2.5, 3), n(13.5, 17)
    rail = n(5.5, 7)
    out["sidebar"] = unary_union([
        ring([(w0, wt), (w1, wt), (w1, wb), (w0, wb)], W),
        line([(rail, wt), (rail, wb)], W),
    ])
    return out


NAMES = ["copy", "search", "refresh", "globe", "delete", "mail", "inbox", "settings", "filter", "eye", "eye-off", "sidebar"]
cmap = {0xE000 + i: name for i, name in enumerate(NAMES)}


def build(N):
    conf = SIZES[N]
    UPM = N * 100
    advance = (N + 2 * conf["bearing"]) * 100
    shapes = icons(N)
    glyphs = {".notdef": TTGlyphPen(None).glyph()}
    metrics = {".notdef": (advance, 0)}
    for name in NAMES:
        # Drawing grid (y down, pixels) to font units (y up, baseline at 0).
        g = affinity.scale(shapes[name], 100, -100, origin=(0, 0))
        g = affinity.translate(g, conf["bearing"] * 100, (N - conf["below"]) * 100)
        pen = TTGlyphPen(None)
        polys = [g] if g.geom_type == "Polygon" else list(g.geoms)
        for p in polys:
            p = orient(p, sign=-1.0)
            for ring_ in [p.exterior, *p.interiors]:
                pts = [(round(x), round(y)) for x, y in ring_.coords[:-1]]
                dedup = [q for i, q in enumerate(pts) if q != pts[i - 1]]
                if len(dedup) < 3:
                    continue
                pen.moveTo(dedup[0])
                for q in dedup[1:]:
                    pen.lineTo(q)
                pen.closePath()
        glyphs[name] = pen.glyph()
        metrics[name] = (advance, 0)
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder([".notdef", *NAMES])
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({k: (v[0], 0) for k, v in metrics.items()})
    asc, desc = round(UPM * 0.9), round(UPM * 0.2)
    fb.setupHorizontalHeader(ascent=asc, descent=-desc, lineGap=0)
    fb.setupNameTable({"familyName": f"Haku Icons {N}", "styleName": "Regular"})
    fb.setupOS2(sTypoAscender=asc, sTypoDescender=-desc, sTypoLineGap=0, usWinAscent=asc, usWinDescent=desc,
                sCapHeight=round(UPM * 0.7), sxHeight=round(UPM * 0.54), fsType=0)
    fb.setupPost()
    fb.font["head"].flags |= 0b11
    fb.font.flavor = "woff2"
    fb.save(HERE / f"haku-icons-{N}.woff2")


for N in SIZES:
    build(N)

# Large form: the 20px drawings, sampled on the 20 x 14 cell grid of the coverage-ASCII icons.
shapes20 = icons(20)
cols, rows = 20, 14
coverage = {}
for name in NAMES:
    # Stretch the 20px box over 14 rows: a cell is 1 pixel wide and 20/14 pixels tall.
    g = affinity.scale(shapes20[name], 1, rows / 20, origin=(0, 0))
    grid = []
    for y in range(rows):
        row = ""
        for x in range(cols):
            cell = box(x, y, x + 1, y + 1)
            cov = g.intersection(cell).area
            row += "0123456789"[min(9, int(cov * 10))]
        grid.append(row)
    coverage[name] = grid

glyph_map = {name: chr(code) for code, name in cmap.items()}
(HERE / "generated.ts").write_text(
    "// Generated by build.py.\n"
    f"export const GLYPH = {json.dumps(glyph_map, indent=2)} as const;\n\n"
    "/** The 20px drawings sampled on a 20 x 14 grid, 0 to 9 of a cell covered. */\n"
    f"export const COVERAGE: Record<keyof typeof GLYPH, readonly string[]> = {json.dumps(coverage, indent=2)};\n"
)
print("ok")
