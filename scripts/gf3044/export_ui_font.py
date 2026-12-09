"""Rebuild the two twelve-pixel GF3044 CN display faces used by the Web UI."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import struct
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
from rho5_unpack import extract_payload, read_table
from build_bitmap_ui_font import build_font


def decode_glyphs(header, bitmap, characters):
    intervals, height, width, sheets = struct.unpack_from("<HIII", header)
    if (height, width, sheets) != (12, 12, 1):
        raise ValueError("Unexpected BMH glyph metrics")
    pos = 14
    glyphs = {}
    for _ in range(intervals):
        first, last = struct.unpack_from("<HH", header, pos)
        pos += 4
        if first > last:
            raise ValueError("Reversed BMH interval")
        for code in range(first, last + 1):
            cols, offset = struct.unpack_from("<BI", header, pos)
            pos += 5
            size = (cols * height + 7) // 8
            if not 0 < cols <= width or offset + size > len(bitmap):
                raise ValueError(f"Invalid bitmap for U+{code:04X}")
            char = chr(code)
            if char in characters:
                bits = int.from_bytes(bitmap[offset:offset + size], "little")
                glyphs[char] = [
                    "".join("#" if bits & (1 << (y * cols + x)) else "." for x in range(cols))
                    for y in range(height)
                ]
    if pos + 4 != len(header) or struct.unpack_from("<I", header, pos)[0] != len(bitmap):
        raise ValueError("BMH terminal offset differs from BMX length")
    return glyphs


def with_filter(rows, bold):
    # BoldFilterFont adds one pixel to the right. Each face has its own native advance.
    if not bold:
        return [row + ".." for row in rows]
    return ["".join("#" if a == "#" or b == "#" else "." for a, b in zip("." + row, row + "."))
            for row in rows]


def rebuild(archives, recipe, check):
    spec = json.loads(recipe.read_text(encoding="utf-8"))
    package = spec["archive"]
    raw = (archives / package).read_bytes()
    directory = {entry["path"]: entry for entry in read_table(raw, package, "CN")}
    sources = {}
    for entry in spec["sources"]:
        data = extract_payload(raw, directory[entry["entry"]], "CN")
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError(f"Source checksum mismatch for {entry['entry']}")
        sources[Path(entry["entry"]).suffix] = data
    glyphs = decode_glyphs(sources[".bmh"], sources[".bmx"], set(spec["characters"]))
    for face in spec["faces"]:
        bold = face["filter"] == "bold"
        rows = {char: with_filter(pixels, bold) for char, pixels in glyphs.items()}
        buffer = io.BytesIO()
        build_font({"height": 12, "ascent": 10, "glyphs": rows}, buffer,
                   family="GF3044 CN Small", bold=bold)
        payload = buffer.getvalue()
        output = recipe.parent / face["file"]
        digest = hashlib.sha256(payload).hexdigest()
        if check:
            if payload != output.read_bytes() or digest != face["sha256"]:
                raise ValueError(f"Rebuilt font differs for {output.name}")
        else:
            output.write_bytes(payload)
        print(f"{output.name}: {len(glyphs)} glyphs, {len(payload)} bytes, {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", required=True, type=Path)
    parser.add_argument("--manifest", type=Path, default=HERE.parents[1] / "public/assets/ui/gf3044/fonts/manifest.json")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    rebuild(args.archives, args.manifest, args.check)
