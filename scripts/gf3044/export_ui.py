"""Rebuild a GF3044 CN interface's PNGs from the archived entries in its manifest."""

import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path
import sys

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rho5_unpack import extract_payload, read_table
from rho_extract import RhoArchive


def package_entries(spec):
    if "packages" in spec:
        return spec["packages"]
    # Instrument inventories also describe unavailable skins and the BML controls.
    packages = {}
    for skin in spec["skins"].values():
        if control := skin.get("control"):
            packages.setdefault(control["archive"], []).append(control)
    for entry in spec["entries"]:
        output = Path(entry["output"]).relative_to("public/assets/ui/gf3044/skins")
        packages.setdefault(entry["archive"], []).append({**entry, "output": str(output)})
    return packages


def archive_reader(path):
    if path.suffix == ".rho":
        archive = RhoArchive(path)
        entries = {entry["path"]: entry for entry in archive.entries()}

        def read(name):
            entry = entries[name]
            return archive.read_entry(entry["index"], entry["key"], entry["size"])

        return read
    data = path.read_bytes()
    entries = {entry["path"]: entry for entry in read_table(data, path.name, "CN")}
    return lambda name: extract_payload(data, entries[name], "CN")


def export_ui(archives, manifest, check=False):
    spec = json.loads(manifest.read_text(encoding="utf-8"))
    outputs = set()
    for package, assets in package_entries(spec).items():
        if Path(package).name != package or Path(package).suffix not in {".rho", ".rho5"}:
            raise ValueError(f"Invalid archive name {package!r}")
        read = archive_reader(archives / package)
        for asset in assets:
            name = asset["entry"]
            raw = read(name)
            if hashlib.sha256(raw).hexdigest() != asset["sha256"]:
                raise ValueError(f"Source checksum mismatch for {package}/{name}")
            if "output" not in asset:
                continue  # Control definitions establish the meaning and coordinates of the images.
            filename = asset["output"]
            relative = Path(filename)
            if (relative.is_absolute() or ".." in relative.parts or relative.suffix != ".png" or
                    filename in outputs or not (manifest.parent / relative).resolve().is_relative_to(manifest.parent.resolve())):
                raise ValueError(f"Invalid or duplicate output {filename!r}")
            outputs.add(filename)
            target = manifest.parent / relative
            if not check:
                target.parent.mkdir(parents=True, exist_ok=True)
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
    parser.add_argument("--archives", type=Path, required=True, help="Directory containing GF3044 CN RHO and RHO5 archives")
    parser.add_argument("--manifest", type=Path, required=True, help="Recipe stored beside its output PNGs")
    parser.add_argument("--check", action="store_true", help="Compare existing output with the original resources")
    args = parser.parse_args()
    count = export_ui(args.archives, args.manifest, args.check)
    print(f"{'Verified' if args.check else 'Exported'} {count} UI images")
