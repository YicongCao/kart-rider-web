"""Bind GF3044 DJ road properties to the published scene's index ranges."""

import argparse
import json
from pathlib import Path
import re

from collision_evidence import export

ROOT = Path(__file__).resolve().parents[2]
TRIPLE = re.compile(r"DJ[+-]?\d+/[+-]?\d+/[+-]?\d+")
SOURCE_HINT = re.compile(rb"D\x00J\x00(?:[0-9./+-]\x00){3,}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--assets", type=Path, default=ROOT / "public/assets")
    parser.add_argument("--out", type=Path, default=ROOT / "src/game/gf3044-direction-jump-ranges.json")
    args = parser.parse_args()
    tracks = {}
    movable_ranges = 0
    for gltf in sorted((args.assets / "tracks").glob("*/track.gltf")):
        track = gltf.parent.name
        source = args.data / f"track_{track}" / "track.1s"
        if not source.is_file() or not SOURCE_HINT.search(source.read_bytes()):
            continue
        evidence = export(source, gltf)
        rows = []
        for part in evidence["ranges"]:
            for road in part["road"]:
                for attribute in road["attributes"]:
                    surface = attribute["value"]
                    if attribute["name"] != "surface" or not surface.startswith("DJ"):
                        continue
                    if not TRIPLE.fullmatch(surface):
                        raise ValueError(f"Unverified DJ source {track}/{part['path'][-1]}: {surface!r}")
                    if part["movableId"] is not None:
                        movable_ranges += 1
                        continue
                    rows.append([part["mesh"], part["firstIndex"], part["indexCount"], surface])
        if rows:
            tracks[track] = rows
    args.out.write_text(json.dumps(tracks, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(tracks)} scenes, {sum(map(len, tracks.values()))} static DJ ranges, "
          f"{movable_ranges} movable ranges excluded")


if __name__ == "__main__":
    main()
