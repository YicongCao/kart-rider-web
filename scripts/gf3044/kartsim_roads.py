"""Recover reviewed static road nodes for KartSim from the published GF3044 geometry."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from collision_alpha import texture_alpha
from collision_evidence import export
from export_collision import alpha_blended, static_path
from patch_ground_ranges import FLOOR_NORMAL_Y, merged_ranges, range_triangles, world_positions

ROOT = Path(__file__).resolve().parents[2]
TRACKS = ROOT / "public/assets/tracks"
GAME = ROOT / "src/game"
# Original track.1s object IDs. See docs/playtests/kartsim-start-surfaces.md.
REVIEWED = {
    "china_I04": {1430, 1432, 1462, 1548, 1550, 1645, 1647, 1697},
    "ice_I02": {820, 899, 905},
    "ice_R02": {1845, 1848, 1851, 1854, 1857, 1860, 1863, 1866, 1869, 1872, 1879,
                1882, 1885, 1889, 1912, 1914, 1932, 1936, 1942, 1947, 1949, 1956, 1971,
                1976, 1978, 1994, 2021, 2907},
    "moonhill_I01": {241, 245, 298, 315, 444, 695, 992, 1004, 1007},
    "moonhill_R01": {683, 1769, 2085, 2185},
    "northeu_I04": {546, 558, 563, 704, 708, 714, 794, 805, 880},
    "world_I04": {3776, 3828, 3836, 4092, 4476, 4771, 4863, 5378, 5380, 5382},
}
ROAD_ATTRIBUTES = {
    ("ice_R02", 1956): [{"name": "surface", "value": "점프"}],
    ("moonhill_R01", 683): [{"name": "dust", "value": "citywaterspark"}],
}
TRANSPARENT = "33afa1a5493b3f326944a9dc3e44199449c91777ba06a684e9dc5e7c5b9c40c0"


def check_material(folder, gl, material):
    mode = material.get("alphaMode", "OPAQUE")
    if mode == "OPAQUE":
        return
    if mode == "MASK" and material.get("alphaCutoff", 0.5) > 0:
        texture = material["pbrMetallicRoughness"]["baseColorTexture"]["index"]
        uri = gl["images"][gl["textures"][texture]["source"]]["uri"]
        if (sha256((folder / uri).read_bytes()).hexdigest() == TRANSPARENT
                and not np.any(texture_alpha(TRACKS / "textures", uri))):
            return
    raise ValueError(f"Unexpected road material {folder.name}/{material['name']}")


def extract(track, source, sidecars):
    folder = TRACKS / track
    rows = []
    pending = REVIEWED[track].copy()

    def visit(row, path, positions, indices, material, movable, gl, blob):
        node = row["node"][0]
        if node not in REVIEWED[track]:
            return
        pending.remove(node)
        attributes = ROAD_ATTRIBUTES.get((track, node), [])
        road = {"name": "road", "text": "", "children": [], "attributes": attributes}
        if (row["road"] != [road] or not static_path(path) or alpha_blended(path)
                or movable or row["movableId"] is not None or "road" in material["name"].lower()):
            raise ValueError(f"Unexpected road source {track}/{node}")
        check_material(folder, gl, material)
        mesh = row["mesh"]
        geometry = gl["meshes"][mesh]
        primitive, = geometry["primitives"]
        count = gl["accessors"][primitive["indices"]]["count"]
        published = range_triangles(geometry.get("extras", {}).get("roadRanges", []))
        extra = sidecars.get(track, gl.get("extras", {}).get("gf3044Collision", {}))
        published.update(range_triangles([(r["first"], r["count"]) for r in extra.get(str(mesh), [])]))
        triangles = world_positions(positions[indices]).reshape(-1, 3, 3)
        normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        lengths = np.linalg.norm(normals, axis=1)
        upward = np.flatnonzero((lengths > 0) & (normals[:, 1] >= FLOOR_NORMAL_Y * lengths))
        firsts = {row["firstIndex"] + 3 * int(i) for i in upward} - published
        if not firsts:
            raise ValueError(f"No remaining road triangles {track}/{node}")
        result = dict(mesh=mesh, indexCount=count, node=node, ranges=merged_ranges([], firsts, set()))
        if attributes:
            result["attributes"] = row["road"][0]["attributes"]
        rows.append(result)

    evidence = export(source, folder / "track.gltf", visit_part=visit)
    if pending:
        raise ValueError(f"Missing {track} source nodes {sorted(pending)}")
    faces = sum(count // 3 for row in rows for _, count in row["ranges"])
    print(track, len(rows), faces, evidence["sourceSha256"], evidence["gltfSha256"], evidence["bufferSha256"])
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("unpacked", type=Path, help="Folder containing track_<id>/track.1s")
    parser.add_argument("--output", type=Path, default=GAME / "kartsim-road-ranges.json")
    args = parser.parse_args()
    sidecars = json.loads((GAME / "collision-mesh-ranges.json").read_bytes())
    sections = []
    for track in REVIEWED:
        source = args.unpacked / f"track_{track}" / "track.1s"
        rows = extract(track, source, sidecars)
        lines = ",\n".join("    " + json.dumps(row, ensure_ascii=False) for row in rows)
        sections.append(f'  "{track}": [\n{lines}\n  ]')
    args.output.write_text("{\n" + ",\n".join(sections) + "\n}\n", encoding="utf-8")


if __name__ == "__main__":
    main()
