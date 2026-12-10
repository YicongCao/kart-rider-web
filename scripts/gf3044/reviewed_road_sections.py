"""Replay reviewed GF3044 road faces from their original static scene nodes."""
import argparse
from collections import defaultdict
from dataclasses import dataclass
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from collision_evidence import export
from export_collision import alpha_blended, static_path
from patch_ground_ranges import FLOOR_NORMAL_Y, merged_ranges, world_positions


@dataclass(frozen=True)
class RoadPart:
    name: str
    texture: str
    faces: tuple[int, ...]  # Triangle ordinals within this source node, before material batching.
    attributes: tuple[tuple[str, str], ...] = ()


SOURCE_SHA256 = {
    "china_C01": "ca421f9690b4127c6813c975e372d75c95853575c140bce4eb786076c80754b8",
    "beach_I03": "9c0b36d40cf036df9e690c70f8db313d73ddf8cd7ae4f21ddb9db41bb19bc7b5",
}

WOOD = (("sound", "나무다리"),)
PARTS = {
    "china_C01": {
        2647: RoadPart("Object35@s3", "cn_cement_39", (0, 1, 2, 3)),
        2645: RoadPart("Object35@s2", "cn_cement_19", (0, 1, 2, 3)),
        2643: RoadPart("Object35@s1", "cn_cement_20", (0, 1, 2, 3)),
        2641: RoadPart("Object35@s0", "cn_cement_23", (3, 5, 9, 10, 11)),
        1708: RoadPart("Plane01@s0", "cn_cement_23", (0, 1, 2, 3, 4)),
        1706: RoadPart("Plane4039@s0", "cn_cement_23", (0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 13, 16, 18, 20, 22)),
        1494: RoadPart("Object55@s0", "cn_cement_36", (0, 1, 2)),
        1490: RoadPart("Object53@s0", "cn_cement_36", (0, 1, 2, 3)),
        1239: RoadPart("goga07@s3", "cn_cement_35", (4, 6)),
        1241: RoadPart("goga07@s4", "cn_cement_36", (0, 1, 2, 3)),
        1149: RoadPart("goga04@s2", "cn_cement_35", (1,)),
        1492: RoadPart("Object274358586@s0", "cn_cement_36", (0, 1, 2)),
    },
    "beach_I03": {
        3374: RoadPart("Object274365127@s0", "bc_bridge02_cj", (0, 1), WOOD),
        3376: RoadPart("Object274365127@s1", "bc_bridge03_cj", (0, 1), WOOD),
        3410: RoadPart("Object274365139@s1", "bc_street_bg_03", (10, 12)),
        3291: RoadPart("Object274364873@s1", "bc_street_bg", (0, 3, 4, 5)),
        3840: RoadPart("Object274368052@s0", "object_13_j", tuple(range(12)), (("surface", "DF3.0"),)),
    },
}


def reviewed_scene(track, source, gltf):
    """Use the exporter's verified .1s-to-glTF index mapping, including strip winding."""
    parts = PARTS[track]
    seen = set()
    additions = defaultdict(set)

    def visit(row, path, positions, indices, material, movable, _gl, _blob):
        node = row["node"][0]
        if node not in parts:
            return
        part = parts[node]
        road = [{"name": "road", "text": "", "children": [], "attributes": [
            {"name": name, "value": value} for name, value in part.attributes
        ]}]
        if (node in seen or row["path"] != ["rootRelement", "Scene Root", part.name]
                or row["texture"] != part.texture or row["road"] != road or movable
                or row["movableId"] is not None or not static_path(path) or alpha_blended(path)
                or material.get("alphaMode", "OPAQUE") != "OPAQUE"):
            raise ValueError(f"{track}: unexpected road declaration at #{node} {part.name}")
        seen.add(node)
        faces = indices.reshape(-1, 3)[list(part.faces)]
        triangles = world_positions(positions[faces.ravel()]).reshape(-1, 3, 3)
        normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        lengths = np.linalg.norm(normals, axis=1)
        if not np.all((lengths > 1e-9) & (normals[:, 1] >= FLOOR_NORMAL_Y * lengths)):
            raise ValueError(f"{track}: expected upward-facing road at #{node} {part.name}")
        additions[row["mesh"]].update(row["firstIndex"] + 3 * face for face in part.faces)

    evidence = export(source, gltf, visit_part=visit)
    if evidence["sourceSha256"] != SOURCE_SHA256[track] or seen != parts.keys():
        raise ValueError(f"{track}: source hash or reviewed node set does not match")
    document = json.loads(gltf.read_bytes())
    for mesh, triangles in additions.items():
        extras = document["meshes"][mesh].setdefault("extras", {})
        extras["roadRanges"] = merged_ranges(extras.get("roadRanges", []), triangles, set())
    return json.dumps(document, separators=(",", ":"), allow_nan=False).encode()


def install_scene(destination, data):
    # The cached and installed files may be hard-linked.
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination.parent) as stage:
        staged = Path(stage) / destination.name
        staged.write_bytes(data)
        staged.replace(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True, help="unpacked GF3044 client directory")
    parser.add_argument("--assets", type=Path, default=HERE.parents[1] / "public/assets")
    parser.add_argument("--ids", nargs="+", choices=PARTS, default=list(PARTS))
    parser.add_argument("--write", action="store_true", help="install missing ranges; default checks only")
    args = parser.parse_args()
    for track in args.ids:
        gltf = args.assets / "tracks" / track / "track.gltf"
        data = reviewed_scene(track, args.data / f"track_{track}" / "track.1s", gltf)
        if gltf.read_bytes() != data:
            if not args.write:
                sys.exit(f"{track}: missing reviewed road ranges")
            install_scene(gltf, data)
        print(f"{track}: verified {sum(len(p.faces) for p in PARTS[track].values())} source triangles")
