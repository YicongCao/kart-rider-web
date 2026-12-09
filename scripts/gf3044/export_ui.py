"""Rebuild a GF3044 CN interface's PNGs from the RHO5 entries in its manifest."""

import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path

from PIL import Image

from rho5_unpack import extract_payload, read_table


def export_ui(archives, manifest, check=False):
    spec = json.loads(manifest.read_text(encoding="utf-8"))
    outputs = set()
    for package, assets in spec["packages"].items():
        if Path(package).name != package or not package.endswith(".rho5"):
            raise ValueError(f"Invalid archive name {package!r}")
        archive = (archives / package).read_bytes()
        entries = {entry["path"]: entry for entry in read_table(archive, package, "CN")}
        for asset in assets:
            name = asset["entry"]
            raw = extract_payload(archive, entries[name], "CN")
            if hashlib.sha256(raw).hexdigest() != asset["sha256"]:
                raise ValueError(f"Source checksum mismatch for {package}/{name}")
            if "output" not in asset:
                continue  # Control definitions establish the meaning and coordinates of the images.
            filename = asset["output"]
            if Path(filename).name != filename or not filename.endswith(".png") or filename in outputs:
                raise ValueError(f"Invalid or duplicate output {filename!r}")
            outputs.add(filename)
            target = manifest.parent / filename
            with Image.open(BytesIO(raw)) as sheet:
                rect = asset.get("crop")
                if rect is None:
                    if sheet.format != "PNG":
                        raise ValueError(f"Expected original PNG at {name}")
                    sheet.load()
                    if check:
                        if target.read_bytes() != raw:
                            raise ValueError(f"Original PNG differs for {filename}")
                    else:
                        target.write_bytes(raw)
                    continue
                left, top, right, bottom = rect
                if not (0 <= left < right <= sheet.width and 0 <= top < bottom <= sheet.height):
                    raise ValueError(f"UV rectangle {rect} outside {name}")
                pixels = sheet.crop(rect).convert("RGBA")
                if check:
                    with Image.open(target) as saved:
                        if saved.size != pixels.size or saved.convert("RGBA").tobytes() != pixels.tobytes():
                            raise ValueError(f"RGBA pixels differ for {filename}")
                else:
                    pixels.save(target)
    return len(outputs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, required=True, help="Directory containing GF3044 CN RHO5 archives")
    parser.add_argument("--manifest", type=Path, required=True, help="Recipe stored beside its output PNGs")
    parser.add_argument("--check", action="store_true", help="Compare existing output with the original resources")
    args = parser.parse_args()
    count = export_ui(args.archives, args.manifest, args.check)
    print(f"{'Verified' if args.check else 'Exported'} {count} UI images")
