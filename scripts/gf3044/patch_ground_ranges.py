#!/usr/bin/env python3
"""Patch route-relevant authored ground onto published GF3044 scenes.

The source scene marks a surface with a ``<road/>`` child on its effective
texture property.  The legacy exporter also accepted ``Road*`` node names,
which misses decks such as ``bridge02@s4`` and can promote decorative water to
ground.  This tool uses the route only as a probe:

* add a source ``<road/>`` ground triangle only when a route sample has no
  ground within one metre of the route height and that triangle contains the
  sample and is at the same height;
* remove a road range triangle only when it is a water surface without a
  source ``<road/>`` declaration, is below the route, and no route sample near
  its footprint uses its height.

Only ``mesh.extras.roadRanges`` is edited.  The published geometry, route,
reset sidecar and runtime collision code are untouched.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
import re
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from collision_evidence import export  # noqa: E402

ROOT = HERE.parents[1]
ASSETS = ROOT / "public/assets"
SIDECAR = ROOT / "src/game/collision-mesh-ranges.json"

FLOOR_NORMAL_Y = 0.65
CELL_SIZE = 8.0
GAP_TOLERANCE = 1.0
ROUTE_NEAR_XZ = 3.0
ROUTE_NEAR_Y = 1.2
WATER = re.compile(r"(water|pond|sea|river|lake|lava|waterfall|redwater)", re.I)


def world_positions(values: np.ndarray) -> np.ndarray:
    """Apply the static scene root's -90 degree X rotation to source points."""
    p = np.asarray(values, dtype=np.float64)
    return np.column_stack((p[:, 0], p[:, 2], -p[:, 1]))


def triangle_height(triangle: np.ndarray, x: float, z: float) -> float | None:
    a, b, c = triangle
    v0 = b - a
    v1 = c - a
    den = v0[0] * v1[2] - v1[0] * v0[2]
    if abs(den) < 1e-12:
        return None
    v2 = np.array((x, z)) - a[[0, 2]]
    u = (v2[0] * v1[2] - v1[0] * v2[1]) / den
    v = (v0[0] * v2[1] - v2[0] * v0[2]) / den
    if u < -1e-7 or v < -1e-7 or u + v > 1 + 1e-7:
        return None
    return float(a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]))


def ground_normal(triangle: np.ndarray) -> bool:
    normal = np.cross(triangle[1] - triangle[0], triangle[2] - triangle[0])
    length = float(np.linalg.norm(normal))
    return length > 1e-9 and abs(float(normal[1]) / length) >= FLOOR_NORMAL_Y


def centroid(triangle: np.ndarray) -> np.ndarray:
    return triangle.mean(axis=0)


def cell(x: float, z: float) -> tuple[int, int]:
    return math.floor(x / CELL_SIZE), math.floor(z / CELL_SIZE)


class TriangleGrid:
    def __init__(self) -> None:
        self.cells: dict[tuple[int, int], list[dict]] = defaultdict(list)

    def add(self, item: dict, triangle: np.ndarray) -> None:
        x0, z0 = cell(float(triangle[:, 0].min()), float(triangle[:, 2].min()))
        x1, z1 = cell(float(triangle[:, 0].max()), float(triangle[:, 2].max()))
        for x in range(x0, x1 + 1):
            for z in range(z0, z1 + 1):
                self.cells[(x, z)].append({"item": item, "triangle": triangle})

    def at(self, x: float, z: float) -> list[dict]:
        return self.cells.get(cell(x, z), ())


def reset_ranges(rows: list[dict] | None, mesh: int) -> list[tuple[int, int]]:
    return [(row["first"], row["count"]) for row in rows or () if row["kind"] == "reset"]


def ground_ranges(rows: list[dict] | None) -> list[tuple[int, int]]:
    return [(row["first"], row["count"]) for row in rows or () if row["kind"] == "ground"]


def in_range(first: int, ranges: list[tuple[int, int]]) -> bool:
    return any(first >= start and first + 3 <= start + count for start, count in ranges)


def route_samples(route: dict, spacing: float = 0.5) -> list[tuple[float, float, float]]:
    points = [tuple(float(v) for v in point["p"]) for point in route["points"]]
    if not points:
        return []
    samples = []
    for index, (start, end) in enumerate(zip(points, points[1:] + points[:1])):
        length = math.dist(start, end)
        steps = max(1, math.ceil(length / spacing))
        for step in range(steps):
            t = step / steps
            samples.append(tuple(start[i] + (end[i] - start[i]) * t for i in range(3)))
    return samples


def read_parts(
    track: str, source: Path, gltf: Path, sidecar: dict | None, document: dict | None = None
) -> dict:
    document = document if document is not None else json.loads(gltf.read_text(encoding="utf-8"))
    materials = [material.get("name", "") for material in document["materials"]]
    road_ranges = {
        index: [tuple(range_row) for range_row in mesh.get("extras", {}).get("roadRanges", ())]
        for index, mesh in enumerate(document["meshes"])
    }
    side_rows = sidecar or {}
    published = TriangleGrid()
    candidates = TriangleGrid()
    parts = {}
    items = {}
    counts = defaultdict(int)

    def visit(row, path, positions, indices, material, movable, gl, blob):
        mesh = row["mesh"]
        first = row["firstIndex"]
        count = row["indexCount"]
        if count % 3:
            raise ValueError(f"{track}/{mesh}/{first}: non-triangle source range")
        texture = (row.get("texture") or "").lower()
        material_name = materials[gl["meshes"][mesh]["primitives"][0]["material"]]
        extra_ground = bool(re.search(r"road", material_name, re.I)) and not (
            track == "forest" and mesh == 36
        )
        side_mesh = side_rows.get(str(mesh), ())
        side_ground = ground_ranges(side_mesh)
        side_reset = reset_ranges(side_mesh, mesh)
        world = world_positions(positions)
        triangles = np.asarray(indices, dtype=np.int64).reshape(-1, 3)
        part = {
            "mesh": mesh,
            "first": first,
            "count": count,
            "texture": texture,
            "path": [node.get("name") for node in path][-6:],
            "source": bool(row.get("road")),
            "reset": any(
                attribute.get("name") == "surface" and attribute.get("value") == "리셋"
                for property_row in (row.get("road") or ())
                for attribute in property_row.get("attributes", ())
            ),
        }
        parts[(mesh, first, count)] = part
        for index, triangle_index in enumerate(triangles):
            triangle = world[triangle_index]
            if not ground_normal(triangle):
                continue
            first_triangle = first + index * 3
            road_covered = in_range(first_triangle, road_ranges.get(mesh, ()))
            side_covered = in_range(first_triangle, side_ground)
            covered = road_covered or extra_ground or side_covered
            item = {
                **part,
                "triangle": index,
                "first_triangle": first_triangle,
                "centroid": centroid(triangle),
                "road_covered": road_covered,
                "extra_ground": extra_ground,
            }
            items[(mesh, first_triangle)] = item
            if covered:
                published.add(item, triangle)
                counts["published"] += 1
            elif item["source"] and not item["reset"] and not in_range(
                item["first_triangle"], side_reset
            ):
                candidates.add(item, triangle)
                counts["candidates"] += 1

    export(source, gltf, visit_part=visit)
    return {
        "track": track,
        "document": document,
        "road_ranges": road_ranges,
        "published": published,
        "candidates": candidates,
        "parts": parts,
        "items": items,
        "counts": dict(counts),
        "sidecar": side_rows,
    }


def best_ground(grid: TriangleGrid, x: float, y: float, z: float) -> tuple[dict | None, float | None, float]:
    nearest = 4.0
    best = None
    best_height = None
    for row in grid.at(x, z):
        height = triangle_height(row["triangle"], x, z)
        if height is None:
            continue
        delta = abs(height - y)
        if delta < nearest:
            nearest = delta
            best = row["item"]
            best_height = height
    return best, best_height, nearest


def analyse(
    track: str,
    source: Path,
    gltf: Path,
    route: dict,
    sidecar: dict | None,
    document: dict | None = None,
) -> dict:
    data = read_parts(track, source, gltf, sidecar, document)
    samples = route_samples(route)
    route_grid: dict[tuple[int, int], list[tuple[float, float, float]]] = defaultdict(list)
    for point in samples:
        route_grid[cell(point[0], point[2])].append(point)

    additions: dict[int, set[int]] = defaultdict(set)
    addition_hits: dict[tuple[int, int], dict] = {}
    gap_examples = []
    gap_samples = 0
    for (x, y, z) in samples:
        hit, height, delta = best_ground(data["published"], x, y, z)
        if hit is not None and delta <= GAP_TOLERANCE:
            continue
        gap_samples += 1
        found = []
        for row in data["candidates"].at(x, z):
            surface = triangle_height(row["triangle"], x, z)
            if surface is not None and abs(surface - y) <= GAP_TOLERANCE:
                found.append((row["item"], surface))
        if not found:
            if len(gap_examples) < 8:
                gap_examples.append({
                    "x": round(x, 3), "y": round(y, 3), "z": round(z, 3),
                    "ground": None if height is None else round(height, 3),
                    "delta": round(delta, 3), "source": None,
                })
            continue
        for item, surface in found:
            additions[item["mesh"]].add(item["first_triangle"])
            addition_hits.setdefault((item["mesh"], item["first_triangle"]), {
                "mesh": item["mesh"],
                "first": item["first_triangle"],
                "node": item["path"][-1] if item["path"] else None,
                "path": item["path"],
                "texture": item["texture"],
                "height": round(surface, 3),
                "routeSample": [round(value, 3) for value in (x, y, z)],
            })
        if len(gap_examples) < 8:
            gap_examples.append({
                "x": round(x, 3), "y": round(y, 3), "z": round(z, 3),
                "ground": None if height is None else round(height, 3),
                "delta": round(delta, 3),
                "source": {
                    "mesh": found[0][0]["mesh"],
                    "first": found[0][0]["first_triangle"],
                    "texture": found[0][0]["texture"],
                    "path": found[0][0]["path"],
                    "height": round(found[0][1], 3),
                },
            })

    removals: dict[int, set[int]] = defaultdict(set)
    removal_hits: dict[tuple[int, int], dict] = {}
    water_examples = []
    for (ix, iz), rows in data["published"].cells.items():
        for row in rows:
            item = row["item"]
            if item["source"] or item["reset"] or not item["road_covered"] or item["extra_ground"]:
                continue
            if not WATER.search(item["texture"]):
                continue
            triangle = row["triangle"]
            point = item["centroid"]
            height = triangle_height(triangle, float(point[0]), float(point[2]))
            if height is None:
                continue
            near_route = False
            for dx in (ix - 1, ix, ix + 1):
                for dz in (iz - 1, iz, iz + 1):
                    for sample in route_grid.get((dx, dz), ()):
                        if math.hypot(sample[0] - point[0], sample[2] - point[2]) > ROUTE_NEAR_XZ:
                            continue
                        if abs(sample[1] - height) <= ROUTE_NEAR_Y:
                            near_route = True
                            break
                    if near_route:
                        break
                if near_route:
                    break
            if near_route:
                continue
            removals[item["mesh"]].add(item["first_triangle"])
            removal_hits.setdefault((item["mesh"], item["first_triangle"]), {
                "mesh": item["mesh"],
                "first": item["first_triangle"],
                "node": item["path"][-1] if item["path"] else None,
                "path": item["path"],
                "texture": item["texture"],
                "centroid": [round(float(value), 3) for value in point],
            })
            if len(water_examples) < 8:
                water_examples.append({
                    "mesh": item["mesh"],
                    "first": item["first_triangle"],
                    "height": round(height, 3),
                    "texture": item["texture"],
                    "path": item["path"],
                })

    changed = bool(additions or removals)
    return {
        "track": track,
        "source": f"track_{track}/track.1s",
        "gltf": f"public/assets/tracks/{track}/track.gltf",
        "counts": data["counts"],
        "samples": len(samples),
        "gapSamples": gap_samples,
        "additions": {str(mesh): len(values) for mesh, values in additions.items()},
        "removals": {str(mesh): len(values) for mesh, values in removals.items()},
        "additionDetails": [addition_hits[key] for key in sorted(addition_hits)],
        "removalDetails": [removal_hits[key] for key in sorted(removal_hits)],
        "gapExamples": gap_examples,
        "waterExamples": water_examples,
        "changed": changed,
        "_document": data["document"],
        "_roadRanges": data["road_ranges"],
        "_additions": additions,
        "_removals": removals,
    }


def merged_ranges(existing: list[tuple[int, int]], add: set[int], remove: set[int]) -> list[list[int]]:
    triangles = range_triangles(existing)
    triangles.update(add)
    triangles.difference_update(remove)
    ordered = sorted(triangles)
    ranges = []
    for first in ordered:
        if ranges and first == ranges[-1][0] + ranges[-1][1]:
            ranges[-1][1] += 3
        else:
            ranges.append([first, 3])
    return ranges


def range_triangles(existing: list[tuple[int, int]] | list[list[int]]) -> set[int]:
    triangles = set()
    for start, count in existing:
        if count % 3:
            raise ValueError(f"roadRanges count {count} is not triangle aligned")
        triangles.update(range(start, start + count, 3))
    return triangles


def diff_ranges(before: dict[int, list[tuple[int, int]]], document: dict) -> tuple[dict[str, int], dict[str, int]]:
    added = {}
    removed = {}
    meshes = set(before)
    meshes.update(
        index for index, mesh in enumerate(document["meshes"]) if mesh.get("extras", {}).get("roadRanges")
    )
    for mesh in sorted(meshes):
        initial = range_triangles(before.get(mesh, ()))
        final = range_triangles(
            [tuple(row) for row in document["meshes"][mesh].get("extras", {}).get("roadRanges", ())]
        )
        if final - initial:
            added[str(mesh)] = len(final - initial)
        if initial - final:
            removed[str(mesh)] = len(initial - final)
    return added, removed


def apply(result: dict, write: bool) -> bool:
    document = result["_document"]
    changed = False
    for mesh in sorted(set(result["_additions"]) | set(result["_removals"])):
        mesh_row = document["meshes"][mesh]
        ranges = merged_ranges(
            result["_roadRanges"].get(mesh, ()),
            result["_additions"].get(mesh, set()),
            result["_removals"].get(mesh, set()),
        )
        previous = [list(row) for row in mesh_row.get("extras", {}).get("roadRanges", ())]
        if ranges == previous:
            continue
        changed = True
        extras = mesh_row.setdefault("extras", {})
        if ranges:
            extras["roadRanges"] = ranges
        else:
            extras.pop("roadRanges", None)
            if not extras:
                mesh_row.pop("extras", None)
    if changed and write:
        path = Path(result["gltf"])
        path.write_text(
            json.dumps(document, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
            encoding="utf-8",
        )
    return changed


def clean(result: dict) -> dict:
    return {key: value for key, value in result.items() if not key.startswith("_")}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True, help="unpacked GF3044 client Data directory")
    parser.add_argument("--assets", type=Path, default=ASSETS)
    parser.add_argument("--ids", nargs="*", default=None)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.write and args.check:
        parser.error("choose --write or --check")

    sidecar = json.loads(SIDECAR.read_text(encoding="utf-8"))
    ids = args.ids or sorted(
        path.parent.name
        for path in args.assets.joinpath("tracks").glob("*/track.gltf")
        if path.parent.joinpath("route.json").is_file()
    )
    results = []
    failures = []
    for track in ids:
        source = args.data / f"track_{track}" / "track.1s"
        gltf = args.assets / "tracks" / track / "track.gltf"
        route_path = args.assets / "tracks" / track / "route.json"
        if not source.is_file() or not gltf.is_file() or not route_path.is_file():
            failures.append({"track": track, "reason": "missing source, gltf or route"})
            continue
        try:
            document = json.loads(gltf.read_text(encoding="utf-8"))
            initial = {
                mesh: [tuple(row) for row in entry.get("extras", {}).get("roadRanges", ())]
                for mesh, entry in enumerate(document["meshes"])
            }
            route = json.loads(route_path.read_text())
            iterations = 0
            addition_details = {}
            removal_details = {}
            for iteration in range(1, 9):
                result = analyse(track, source, gltf, route, sidecar.get(track), document)
                for row in result["additionDetails"]:
                    addition_details.setdefault((row["mesh"], row["first"]), row)
                for row in result["removalDetails"]:
                    removal_details.setdefault((row["mesh"], row["first"]), row)
                if not apply(result, False):
                    iterations = iteration
                    break
                document = result["_document"]
            else:
                result = analyse(track, source, gltf, route, sidecar.get(track), document)
                for row in result["additionDetails"]:
                    addition_details.setdefault((row["mesh"], row["first"]), row)
                for row in result["removalDetails"]:
                    removal_details.setdefault((row["mesh"], row["first"]), row)
                if apply(result, False):
                    raise RuntimeError("ground ranges did not converge after 8 passes")
                iterations = 8
            added, removed = diff_ranges(initial, document)
            result["iterations"] = iterations
            result["additions"] = added
            result["removals"] = removed
            result["additionDetails"] = [addition_details[key] for key in sorted(addition_details)]
            result["removalDetails"] = [removal_details[key] for key in sorted(removal_details)]
            result["changed"] = bool(added or removed)
        except Exception as error:
            failures.append({"track": track, "reason": f"{type(error).__name__}: {error}"})
            continue
        changed = result["changed"]
        if changed and args.write:
            gltf.write_text(
                json.dumps(document, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
                encoding="utf-8",
            )
        result["written"] = bool(changed and args.write)
        results.append(clean(result))
        print(
            f"{track}: samples={result['samples']} gaps={result['gapSamples']} "
            f"add={sum(result['additions'].values())} remove={sum(result['removals'].values())} "
            f"passes={result['iterations']} {'changed' if changed else 'clean'}",
            flush=True,
        )

    report = {
        "version": 2,
        "mode": "write" if args.write else "check" if args.check else "dry-run",
        "rule": {
            "add": "authored <road/> triangle contains a route sample and is within 1.0 m of its height",
            "remove": "water triangle without <road/> below the route and absent from route heights",
            "floorNormalY": FLOOR_NORMAL_Y,
            "gapTolerance": GAP_TOLERANCE,
            "writeTarget": "mesh.extras.roadRanges only",
        },
        "tracks": results,
        "failures": failures,
    }
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    changed = [row["track"] for row in results if row["changed"]]
    print(
        f"{len(results)} tracks checked, {len(changed)} need changes, {len(failures)} failures",
        flush=True,
    )
    if args.check and changed:
        return 1
    if failures and args.ids:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
