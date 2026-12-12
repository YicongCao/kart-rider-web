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
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    tracks = {}
    movable_ranges = 0
    for gltf in sorted((args.assets / "tracks").glob("*/track.gltf")):
        track = gltf.parent.name
        source = args.data / f"track_{track}" / "track.1s"
        if not source.is_file() or not SOURCE_HINT.search(source.read_bytes()):
            continue
        evidence = export(source, gltf)
        document = json.loads(gltf.read_bytes())
        nodes_by_mesh = {}
        for index, node in enumerate(document["nodes"]):
            if "mesh" in node:
                nodes_by_mesh.setdefault(node["mesh"], []).append(index)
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
                    texture = part["texture"]
                    if not isinstance(texture, str) or not texture.strip():
                        raise ValueError(
                            f"Unconfirmed DJ source texture {track}/{part['path'][-1]}"
                        )
                    node = part["node"][0]
                    if not isinstance(node, int):
                        raise ValueError(f"Unconfirmed DJ source node {track}/{part['path'][-1]}")
                    published_nodes = nodes_by_mesh.get(part["mesh"], [])
                    if len(published_nodes) != 1:
                        raise ValueError(
                            f"Unconfirmed DJ published node {track}/{part['path'][-1]}: "
                            f"{published_nodes}"
                        )
                    rows.append(
                        {
                            "mesh": part["mesh"],
                            "first": part["firstIndex"],
                            "count": part["indexCount"],
                            "surface": surface,
                            "node": node,
                            "texture": texture.strip(),
                            "property": part["propertyId"],
                            "gltfNode": published_nodes[0],
                        }
                    )
        if rows:
            tracks[track] = {
                "sourceSha256": evidence["sourceSha256"],
                "gltfSha256": evidence["gltfSha256"],
                "bufferSha256": evidence["bufferSha256"],
                "rangeCount": len(rows),
                "triangleCount": sum(row["count"] for row in rows) // 3,
                "ranges": rows,
            }
    text = json.dumps(
        {
            "version": 2,
            "source": "GF3044 track.1s road.surface=DJx/y/z",
            "generatedBy": "scripts/gf3044/export_direction_jumps.py",
            "tracks": tracks,
        },
        ensure_ascii=False,
        indent=2,
    ) + "\n"
    if args.check:
        if text != args.out.read_text(encoding="utf-8"):
            raise SystemExit("direction-jump ranges differ from the checked-in file")
    else:
        args.out.write_text(text, encoding="utf-8")
    print(f"{len(tracks)} scenes, "
          f"{sum(len(row['ranges']) for row in tracks.values())} static DJ ranges, "
          f"{movable_ranges} movable ranges excluded")


if __name__ == "__main__":
    main()
