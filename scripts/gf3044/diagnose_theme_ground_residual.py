#!/usr/bin/env python3
"""Locate the residual first causes after applying the theme ground ranges.

The published road ranges are selected from source ``<road/>`` triangles with
``abs(normal.y) >= 0.65``.  This probe reports the two cases that remain after
the first theme patch, without turning either into a synthetic floor:

* fairy_I02: a source road ramp between s=849.87 and s=876.28 is classified as
  a wall because its normal is 0.5643, below the runtime threshold;
* nemo_I01: ``jump_001@s0`` carries an authored ``surface=DJ0/80/82`` trigger.
  The route follows a jump arc but the static scene has no deck above y=40.01
  in the probe box and the web runtime has no jump-trigger implementation.
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from collision_evidence import export  # noqa: E402
from patch_ground_ranges import FLOOR_NORMAL_Y, world_positions  # noqa: E402

ROOT = HERE.parents[1]


def _triangle_row(row, path, triangle, first_triangle, index):
    normal = np.cross(triangle[1] - triangle[0], triangle[2] - triangle[0])
    length = float(np.linalg.norm(normal))
    ny = abs(float(normal[1]) / length) if length > 1e-9 else 0.0
    surfaces = sorted({
        attribute.get("value")
        for prop in row.get("road") or ()
        for attribute in prop.get("attributes", ())
        if attribute.get("name") == "surface"
    })
    return {
        "mesh": row["mesh"],
        "first": first_triangle,
        "index": index,
        "node": path[-1].get("name") if path else None,
        "path": [node.get("name") for node in path[-6:]],
        "texture": row.get("texture"),
        "hasRoad": bool(row.get("road")),
        "surfaces": surfaces,
        "ny": round(ny, 6),
        "angleDeg": round(math.degrees(math.acos(min(1.0, ny))), 3),
        "centroid": [round(float(value), 3) for value in triangle.mean(axis=0)],
        "vertices": [[round(float(value), 3) for value in point] for point in triangle],
    }


def probe_triangles(track, box, data, assets):
    """Return every triangle whose centroid falls in the world-space box."""
    x0, x1, y0, y1, z0, z1 = box
    rows = []
    source = data / f"track_{track}" / "track.1s"
    gltf = assets / "tracks" / track / "track.gltf"

    def visit(row, path, positions, indices, material, movable, gl, blob):
        world = world_positions(positions)
        triangles = np.asarray(indices, dtype=np.int64).reshape(-1, 3)
        for index, vertex_ids in enumerate(triangles):
            triangle = world[vertex_ids]
            point = triangle.mean(axis=0)
            if not (x0 <= point[0] <= x1 and y0 <= point[1] <= y1 and z0 <= point[2] <= z1):
                continue
            rows.append(_triangle_row(
                row, path, triangle, row["firstIndex"] + index * 3, index,
            ))

    export(source, gltf, visit_part=visit)
    return rows


def route_rows(track, assets, start_s, end_s):
    route = json.loads((assets / "tracks" / track / "route.json").read_text())
    rows = []
    for point in route["points"]:
        if start_s <= point["s"] <= end_s:
            rows.append({
                "s": round(point["s"], 4),
                "p": [round(value, 4) for value in point["p"]],
                "f": [round(value, 4) for value in point["f"]],
                "u": [round(value, 4) for value in point["u"]],
            })
    return rows


def diagnose(data, assets=ROOT / "public/assets"):
    fairy_box = (886.0, 910.0, 90.0, 130.0, -958.0, -943.0)
    fairy_rows = probe_triangles("fairy_I02", fairy_box, data, assets)
    fairy_ramp = [
        row for row in fairy_rows
        if row["hasRoad"] and 0.5 <= row["ny"] < FLOOR_NORMAL_Y
    ]
    fairy_landing = [
        row for row in fairy_rows
        if row["hasRoad"] and row["ny"] >= FLOOR_NORMAL_Y
    ]
    fairy_route = route_rows("fairy_I02", assets, 849.0, 877.0)
    fairy_route_start = fairy_route[0]["p"] if fairy_route else None
    fairy_route_end = fairy_route[-1]["p"] if fairy_route else None

    nemo_box = (250.0, 300.0, 39.0, 48.0, -552.0, -538.0)
    nemo_rows = probe_triangles("nemo_I01", nemo_box, data, assets)
    nemo_jumps = [
        row for row in nemo_rows
        if row["hasRoad"] and any(surface.startswith("DJ") for surface in row["surfaces"])
    ]
    nemo_ground = [
        row for row in nemo_rows
        if row["ny"] >= FLOOR_NORMAL_Y
    ]
    nemo_source_high = [
        row for row in nemo_ground
        if row["hasRoad"] and max(vertex[1] for vertex in row["vertices"]) > 40.5
    ]
    nemo_route = route_rows("nemo_I01", assets, 1191.0, 1201.0)
    nemo_route_slope = None
    if nemo_route:
        forward = nemo_route[len(nemo_route) // 2]["f"]
        nemo_route_slope = round(math.degrees(math.atan2(
            forward[1], math.hypot(forward[0], forward[2]),
        )), 3)

    return {
        "version": 1,
        "runtimeFloorNormalY": FLOOR_NORMAL_Y,
        "runtimeFloorAngleDeg": round(math.degrees(math.acos(FLOOR_NORMAL_Y)), 3),
        "fairy_I02": {
            "probeBox": list(fairy_box),
            "routeStart": fairy_route_start,
            "routeEnd": fairy_route_end,
            "routePoints": fairy_route,
            "authoredRamp": fairy_ramp,
            "authoredLanding": fairy_landing,
            "classification": "authored <road/> ramp steeper than the runtime ground threshold",
            "consequence": "the ramp is loaded as a wall; no ground face spans s=849.9..876.3",
        },
        "nemo_I01": {
            "probeBox": list(nemo_box),
            "jumpSurfaces": nemo_jumps,
            "highestGround": max(
                (max(vertex[1] for vertex in row["vertices"]) for row in nemo_ground),
                default=None,
            ),
            "authoredGroundAboveJump": nemo_source_high,
            "routeSlopeDeg": nemo_route_slope,
            "routePoints": nemo_route,
            "classification": "authored DJ jump trigger with a ballistic route arc",
            "consequence": "the static scene has no deck above y=40.01; the web jump trigger is absent",
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data",
        type=Path,
        default=os.environ.get("GF3044_UNPACKED"),
        help="unpacked GF3044 Data directory",
    )
    parser.add_argument("--assets", type=Path, default=ROOT / "public/assets")
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "experiments/gf3044-theme-ground/residual-diagnosis.json",
    )
    args = parser.parse_args()
    if args.data is None:
        parser.error("--data or GF3044_UNPACKED is required")
    result = diagnose(args.data, args.assets)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(
        f"fairy ramp={len(result['fairy_I02']['authoredRamp'])} "
        f"nemo jumps={len(result['nemo_I01']['jumpSurfaces'])} "
        f"nemo high ground={len(result['nemo_I01']['authoredGroundAboveJump'])}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
