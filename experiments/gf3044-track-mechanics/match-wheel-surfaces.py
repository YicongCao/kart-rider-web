"""Correlate observed wheel supports with static GF3044 source triangles."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from collision_evidence import export
from patch_ground_ranges import triangle_height, world_positions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("race", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    race = json.loads(args.race.read_text())["attempts"][0]
    track = race["track"]
    scene = ROOT / "public/assets/tracks" / track / "track.gltf"
    scene_data = json.loads(scene.read_text())
    steep = json.loads((ROOT / "src/game/gf3044-steep-road-faces.json").read_text()).get(track, {})
    wheel_trace = race["wheelPathTrace"]
    intervals = [
        {"kind": "launch", "time": launch["event"]["time"], "sample": launch}
        for launch in wheel_trace["launches"]
    ]
    for reset in wheel_trace["resets"]:
        for label in ("lastSample", "firstSupportAfter"):
            if reset.get(label):
                intervals.append({"kind": label, "time": reset["before"]["time"], "sample": reset[label]})
    wheels = [wheel for interval in intervals for wheel in interval["sample"]["wheels"]]
    layers = [[] for _ in wheels]

    def visit(row, path, positions, indices, _material, movable, _scene, _blob):
        if movable or not row.get("road"):
            return
        mesh = row["mesh"]
        published = scene_data["meshes"][mesh].get("extras", {}).get("roadRanges", [])
        surfaces = sorted({
            attribute["value"]
            for prop in row["road"]
            for attribute in prop.get("attributes", ())
            if attribute["name"] == "surface"
        })
        world = world_positions(positions)
        for index, vertices in enumerate(np.asarray(indices).reshape(-1, 3)):
            triangle = world[vertices]
            low, high = triangle.min(axis=0), triangle.max(axis=0)
            first = row["firstIndex"] + 3 * index
            cross = np.cross(triangle[1] - triangle[0], triangle[2] - triangle[0])
            length = np.linalg.norm(cross)
            normal_y = float(abs(cross[1]) / length) if length else 0.0
            for wheel, candidates in zip(wheels, layers, strict=True):
                x, z = wheel["x"], wheel["z"]
                if not (low[0] <= x <= high[0] and low[2] <= z <= high[2]):
                    continue
                height = triangle_height(triangle, x, z)
                if height is not None:
                    candidates.append({
                        "mesh": mesh, "first": first, "node": path[-1]["name"],
                        "height": height, "normalY": normal_y, "surfaces": surfaces,
                        "embeddedRoad": any(start <= first < start + count for start, count in published),
                        "authoredSteep": first in steep.get(str(mesh), ()),
                        "matchesSupportY": wheel["groundY"] is not None and abs(height - wheel["groundY"]) < 0.002,
                    })

    export(args.source, scene, visit_part=visit)
    for wheel, candidates in zip(wheels, layers, strict=True):
        wheel["sourceRoadLayers"] = sorted(candidates, key=lambda layer: -layer["height"])
    args.output.write_text(json.dumps({
        "track": track,
        "sourceSha256": sha256(args.source.read_bytes()).hexdigest(),
        "traceSha256": sha256(args.race.read_bytes()).hexdigest(),
        "intervals": intervals,
    }, indent=2) + "\n")


if __name__ == "__main__":
    main()
