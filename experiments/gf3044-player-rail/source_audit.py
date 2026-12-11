"""Count authored rail records, material tags, and explicit event names."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from export_characters import parse_bml
from kt_s1_parse import parse_auto
from track_data import metadata


def audit(path, track):
    data = path.read_bytes()
    parsed, graph = parse_auto(data)
    road_rows = [
        {"object": road["objName"], "name": road["name"], "frames": len(road["frames"]),
         "firstFrame": road["frames"][0] if road["frames"] else None}
        for road in metadata(parsed["value"])["roads"] if road["surface"] == "rail"
    ]
    tags = []
    for source_id, value in graph.objects.items():
        if not isinstance(value, dict) or value.get("kind") != "texture" or not value.get("property"):
            continue
        properties = value["property"]
        for child in properties["value"]["children"]:
            if child["name"] != "road":
                continue
            for attr in child["attributes"]:
                if attr["name"] == "rail":
                    tags.append({"textureId": source_id, "propertyId": properties.get("id", properties.get("ref")),
                                 "rail": attr["value"]})
    route_path = ROOT / "public/assets/tracks" / track / "route.json"
    route = json.loads(route_path.read_text()) if route_path.exists() else None
    return {
        "trackSha256": sha256(data).hexdigest(), "roadRecords": road_rows, "materialTags": tags,
        "explicitEventTokens": {token: data.count(token.encode("utf-16-le"))
                                for token in ("in:next", "out:next")},
        "publishedPointKeys": sorted({key for point in route["points"] for key in point}) if route else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("unpacked", type=Path)
    args = parser.parse_args()
    config = (args.unpacked / "track_common/rail.bml").read_bytes()
    print(json.dumps({
        "railConfigSha256": sha256(config).hexdigest(),
        "railConfig": [entry["attrs"] for entry in parse_bml(config)["children"]],
        "tracks": {
            track: audit(args.unpacked / f"track_{track}" / "track.1s", track)
            for track in ("jurassic_R03", "nemo_I03", "village_I15", "beach_I01")
        },
    }, indent=2))


if __name__ == "__main__":
    main()
