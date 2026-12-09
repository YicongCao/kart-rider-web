"""Build a WOFF2 from a JSON file of monochrome glyph rows."""

import argparse
import json
import re
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen


UNITS_PER_PIXEL = 64


def draw_rows(rows, ascent):
    pen = TTGlyphPen(None)
    bearing = len(rows[0])
    for y, row in enumerate(rows):
        top = (ascent - y) * UNITS_PER_PIXEL
        bottom = top - UNITS_PER_PIXEL
        for run in re.finditer(r"#+", row):
            bearing = min(bearing, run.start())
            left = run.start() * UNITS_PER_PIXEL
            right = run.end() * UNITS_PER_PIXEL
            pen.moveTo((left, bottom))
            pen.lineTo((left, top))
            pen.lineTo((right, top))
            pen.lineTo((right, bottom))
            pen.closePath()
    pixels = len(rows[0])
    left_bearing = bearing if bearing < pixels else 0
    return pen.glyph(), (pixels * UNITS_PER_PIXEL, left_bearing * UNITS_PER_PIXEL)


def build_font(source, output, *, family="Bitmap UI", bold=True):
    height, ascent, bitmaps = (source[key] for key in ("height", "ascent", "glyphs"))
    if type(height) is not int or type(ascent) is not int or not 1 <= ascent <= height <= 64:
        raise ValueError("expected integer metrics with 1 <= ascent <= height <= 64")
    if not isinstance(bitmaps, dict) or not bitmaps:
        raise ValueError("glyphs must be a non-empty object")

    glyphs = {".notdef": TTGlyphPen(None).glyph()}
    metrics = {".notdef": (height * UNITS_PER_PIXEL, 0)}
    cmap = {}
    for character, rows in sorted(bitmaps.items()):
        if len(character) != 1 or 0xD800 <= ord(character) <= 0xDFFF:
            raise ValueError(f"expected one Unicode scalar, got {character!r}")
        if not isinstance(rows, list) or len(rows) != height or any(
            not isinstance(row, str) or not re.fullmatch(r"[.#]{1,64}", row) or len(row) != len(rows[0])
            for row in rows
        ):
            raise ValueError(f"expected {height} equal-width rows of '.' and '#' for {character!r}")
        code_point = ord(character)
        name = f"u{code_point:04X}"
        cmap[code_point] = name
        glyphs[name], metrics[name] = draw_rows(rows, ascent)

    ascender = ascent * UNITS_PER_PIXEL
    descender = (ascent - height) * UNITS_PER_PIXEL
    builder = FontBuilder(height * UNITS_PER_PIXEL, isTTF=True)
    builder.setupGlyphOrder(list(glyphs))
    builder.setupCharacterMap(cmap)
    builder.setupGlyf(glyphs)
    builder.setupHorizontalMetrics(metrics)
    builder.setupHorizontalHeader(ascent=ascender, descent=descender, lineGap=0)
    style = "Bold" if bold else "Regular"
    builder.setupNameTable({
        "familyName": family,
        "styleName": style,
        "fullName": f"{family} {style}",
        "psName": f"{family.replace(' ', '')}-{style}",
        "uniqueFontIdentifier": f"{family} {style}",
    })
    builder.setupOS2(
        version=4, usWeightClass=700 if bold else 400, fsSelection=(1 << 7) | (1 << (5 if bold else 6)),
        sTypoAscender=ascender, sTypoDescender=descender, sTypoLineGap=0,
        usWinAscent=ascender, usWinDescent=-descender,
    )
    builder.setupPost()
    builder.font["head"].macStyle = int(bold)
    builder.font["head"].created = builder.font["head"].modified = 2082844800
    builder.font.recalcTimestamp = False
    builder.font.flavor = "woff2"
    builder.save(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        build_font(json.loads(args.source.read_text(encoding="utf-8")), args.output)
    except (KeyError, TypeError, ValueError) as error:
        parser.error(str(error))
