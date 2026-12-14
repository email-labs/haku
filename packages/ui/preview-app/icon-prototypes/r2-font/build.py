"""From packages/ui: uv run --no-project --with fonttools --with shapely --with brotli python preview-app/icon-prototypes/r2-font/build.py"""

import json
from math import cos, sin, pi
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from shapely.geometry import LineString, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

HERE = Path(__file__).resolve().parent
source = TTFont(HERE.parents[2] / "node_modules/@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff2")
upm = source["head"].unitsPerEm
advance = source["hmtx"][source.getBestCmap()[ord("H")]][0]
cap = source["OS/2"].sCapHeight

# Points are on a 12-unit drawing grid with y increasing downwards.
def arc(cx, cy, rx, ry, start=0, end=2*pi):
    return [(cx + rx*cos(a), cy + ry*sin(a)) for a in
            (start + (end-start)*i/32 for i in range(33))]

def rect(x, y, right, bottom):
    return [(x,y),(right,y),(right,bottom),(x,bottom),(x,y)]

gear = []
for tooth in range(6):
    for offset, radius in [(-.42, 3.8), (-.25, 5), (.25, 5), (.42, 3.8)]:
        angle = (tooth + offset)*pi/3
        gear.append((6 + radius*cos(angle), 6 + radius*sin(angle)))

drawings = {
    "copy": [[(2,8),(2,1),(8,1)], rect(4.5,3.5,10,11)],
    "search": [arc(5,5,3.7,3.7), [(7.7,7.7),(10.7,10.7)]],
    "refresh": [arc(6,6,4.7,4.7,pi,1.85*pi), [(10.5,1.3),(10.5,4.2),(7.7,4.2)],
                arc(6,6,4.7,4.7,0,.85*pi), [(1.5,10.7),(1.5,7.8),(4.3,7.8)]],
    "globe": [arc(6,6,4.8,4.8), arc(6,6,2.1,4.8), [(1.2,6),(10.8,6)]],
    "delete": [[(1.5,3),(10.5,3)], [(4,3),(4,1),(8,1),(8,3)],
               [(2.8,3),(3.4,11),(8.6,11),(9.2,3)], [(6,5),(6,9)]],
    "mail": [rect(1,2.5,11,9.5), [(1,3),(6,6.8),(11,3)]],
    "inbox": [[(1,7),(3,2),(9,2),(11,7),(11,10.5),(1,10.5),(1,7),
               (4,7),(5,8.5),(7,8.5),(8,7),(11,7)]],
    "settings": [gear + [gear[0]], arc(6,6,1.65,1.65)],
    "filter": [[(1,2),(11,2),(7,7),(7,10),(5,11),(5,7),(1,2)]],
    "eye": [[(1,6),(3.5,3.5),(6,2.8),(8.5,3.5),(11,6),(8.5,8.5),
             (6,9.2),(3.5,8.5),(1,6)], arc(6,6,1.4,1.4)],
    "eyeOff": [[(1,6),(3.5,3.5),(6,2.8),(8.5,3.5),(11,6),(9.5,7.5)],
                [(7.1,8.9),(6,9.2),(3.5,8.5),(1,6)], [(1.5,1.5),(10.5,10.5)]],
    "sidebar": [rect(1,2,11,10), [(4.5,2),(4.5,10)]],
}

font = FontBuilder(upm, isTTF=True)
font.setupGlyphOrder([".notdef", *drawings])
cmap = {0xE000 + i: name for i, name in enumerate(drawings)}
font.setupCharacterMap(cmap)
glyphs = {".notdef": TTGlyphPen(None).glyph()}
metrics = {".notdef": (advance, 0)}
fallbacks = {}
for name, paths in drawings.items():
    # A 74-unit stroke approaches the 80-unit crossbar of CommitMono’s H.
    shape = unary_union([LineString(path).buffer(.8, cap_style="square", join_style="mitre")
                         for path in paths])
    pen = TTGlyphPen(None)
    x_min = advance
    scale = (advance * .92) / 12
    for polygon in getattr(shape, "geoms", [shape]):
        polygon = orient(polygon, sign=-1)
        for ring in [polygon.exterior, *polygon.interiors]:
            points = [(round(advance/2 + (x-6)*scale), round(cap/2 + (6-y)*scale))
                      for x, y in list(ring.coords)[:-1]]
            x_min = min(x_min, *(x for x, _ in points))
            pen.moveTo(points[0])
            for point in points[1:]:
                pen.lineTo(point)
            pen.closePath()
    glyphs[name] = pen.glyph()
    metrics[name] = (advance, x_min)

    if name in {"copy", "refresh", "filter", "eye", "eyeOff", "sidebar"}:
        # Sample the same strokes into a 15×10 field of 7:10 cells.
        rows = []
        for row in range(10):
            line = ""
            for col in range(15):
                cell = box(col*.8, row*1.2, (col+1)*.8, (row+1)*1.2)
                coverage = shape.intersection(cell).area / cell.area
                line += "@" if coverage >= .5 else "+" if coverage >= .28 else ":" if coverage >= .14 else " "
            rows.append(line)
        fallbacks[name] = "\n".join(rows)

font.setupGlyf(glyphs)
font.setupHorizontalMetrics(metrics)
hhea = source["hhea"]
font.setupHorizontalHeader(ascent=hhea.ascent, descent=hhea.descent, lineGap=hhea.lineGap)
font.setupNameTable({"familyName": "Haku R2 Icons", "styleName": "Regular",
                     "uniqueFontIdentifier": "HakuR2Icons", "psName": "HakuR2Icons-Regular"})
os2 = source["OS/2"]
font.setupOS2(sTypoAscender=os2.sTypoAscender, sTypoDescender=os2.sTypoDescender,
              sTypoLineGap=os2.sTypoLineGap, usWinAscent=os2.usWinAscent,
              usWinDescent=os2.usWinDescent, fsSelection=os2.fsSelection,
              sCapHeight=cap, sxHeight=os2.sxHeight)
font.setupPost(isFixedPitch=1)
font.font.flavor = "woff2"
font.font.recalcTimestamp = False
font.save(HERE / "icons.woff2")

characters = {name: chr(code) for code, name in cmap.items()}
(HERE / "drawings.ts").write_text(
    "// Generated by build.py.\nexport const glyphs = " + json.dumps(characters, indent=2)
    + " as const;\n\nexport const coverage = " + json.dumps(fallbacks, indent=2) + " as const;\n"
)
