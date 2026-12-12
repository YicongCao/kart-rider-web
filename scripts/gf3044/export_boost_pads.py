"""Bind GF3044 authored `road.surface=bcharge` ground to published scenes."""

import argparse
import json
from pathlib import Path

from collision_evidence import export

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--assets", type=Path, default=ROOT / "public/assets")
    parser.add_argument(
        "--out", type=Path, default=ROOT / "src/game/gf3044-boost-pad-ranges.json"
    )
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    tracks = {}
    movable = 0
    for gltf in sorted((args.assets / "tracks").glob("*/track.gltf")):
        track = gltf.parent.name
        source = args.data / f"track_{track}" / "track.1s"
        if not source.is_file():
            continue
        evidence = export(source, gltf)
        rows = []
        seen = set()
        for part in evidence["ranges"]:
            for road in part["road"]:
                surfaces = {
                    attribute["value"].strip().casefold()
                    for attribute in road["attributes"]
                    if attribute["name"] == "surface"
                }
                if "bcharge" not in surfaces:
                    continue
                if any(surface != "bcharge" for surface in surfaces):
                    raise ValueError(
                        f"Mixed boost surface {track}/{part['node'][0]}: {sorted(surfaces)}"
                    )
                if part["movableId"] is not None:
                    movable += 1
                    continue
                key = (part["mesh"], part["firstIndex"], part["indexCount"])
                if key in seen:
                    continue
                seen.add(key)
                rows.append(
                    {
                        "mesh": part["mesh"],
                        "first": part["firstIndex"],
                        "count": part["indexCount"],
                        "surface": "bcharge",
                        "node": part["node"][0],
                        "texture": part["texture"],
                        "property": part["propertyId"],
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
            "version": 1,
            "source": "GF3044 track.1s road.surface=bcharge",
            "generatedBy": "scripts/gf3044/export_boost_pads.py",
            "tracks": tracks,
        },
        ensure_ascii=False,
        indent=2,
    ) + "\n"
    if args.check:
        if text != args.out.read_text(encoding="utf-8"):
            raise SystemExit("boost-pad ranges differ from the checked-in file")
    else:
        args.out.write_text(text, encoding="utf-8")
    print(
        f"{len(tracks)} scenes, "
        f"{sum(len(row['ranges']) for row in tracks.values())} static bcharge ranges, "
        f"{movable} movable ranges excluded"
    )


if __name__ == "__main__":
    main()
