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
    "china_I01": "eb6224e2949b494d57f7f6a36f62a74f7230e139eb5c7414e8702e329abcf772",
    "china_I02": "ce0ef45663f383acc01bcb7c103e492804c2fb9cb768c1c4ab765ee7df54e157",
    "china_I03": "d0f8f92483006b761481a59c3dd220b67266121a6d917461827e8157102b3c74",
    "china_I04": "4f073e15939dea0fce7bbe758b15c5e7eb389608a1bc5f470d3d1baa66fcfbaf",
    "china_I07": "b8aa56e1c6139e70e042e2f4b0254fa0f7bb0bf41c55079bfa95476c6c487ece",
    "china_I08": "305c81cad6a77ce46501f8ea8c0dcdd1d52e6776e5515dcface94384fe74c140",
    "china_I10": "d7a5e674fdeec8a7134017960508ea7cda690e99d7bb445fe738b64eb668d8ab",
    "desert_I05": "da54ea54a83d120df7c5f6f56a60495f4255acd69fb48e64c1cfc5fa49043d57",
    "factory_I06": "1f1939a7e53e8c09d9fec0a811a3c21a3c72fb71c715ebd0730c4a1ebe5b42eb",
    "gold_I06": "2e18ba520a6b09bb77fca3338d679836149c1dd2ce0166ff9af138e95c12f45f",
    "moonhill_I01": "ef0f7514561fab1332d5ea1de3199593ea3a3d49e2d7d9b3e945bf88dae5c0ec",
    "moonhill_I04": "336fded1469728a40469f8b4e5ed74dd3d4aad0b26595b6f1b3309802ea1cd47",
    "moonhill_R01": "7f144785eb20fe1a65c94f0c34cb616f18fbae7014da78afabb6da8ac3b691ea",
    "nymph_I03": "0d028d52850f037fba04f3bf3eb25e851de1da01cda658a7de756ad1e4c23ef8",
    "pirate_R01": "5f3aec6c827023318ae917a700ecd28c97a4494805d658fd08982231e6419f21",
    "tomb_I02": "fdce721ae27741541e4d821a5ab596f7ce4aad4b56cf54ffcdee41c6fb341a9a",
    "village_I07": "1a39fb75d3544740fe9b213c0c4b6c0ff12eac66ea3331c23c18c5c352f8eff1",
    "village_R04": "5623cc789e5a6f36bf6a4e60eef6d07d2d8ea354843c953c772d13c3aa90b698",
    "world_I04": "964c47f626a18fe88335196bb127c34ca322c8e61291450d478855ad4de0bddf",
    "china_C01": "ca421f9690b4127c6813c975e372d75c95853575c140bce4eb786076c80754b8",
    "beach_I03": "9c0b36d40cf036df9e690c70f8db313d73ddf8cd7ae4f21ddb9db41bb19bc7b5",
}

WOOD = (("sound", "나무다리"),)
PARTS = {
    "china_I01": {
        796: RoadPart("3999@s4", "cement_start", (0, 1)),
        1484: RoadPart("Object21@s1", "cn_cement_18", (0, 1, 3, 6, 8)),
    },
    "china_I02": {
        844: RoadPart("Box2207@s0", "cn_connect00_j", (0, 1), (("rail", "highSpeed"),)),
        850: RoadPart("Box2207@s3", "cn_cement_200", tuple(range(7))),
        853: RoadPart("Box2207@s4", "cn_cement_200", (0, 1, 2, 3)),
        1130: RoadPart("Object53@s1", "cn_connect00_j", (0, 2), (("rail", "highSpeed"),)),
        1134: RoadPart("Object53@s3", "cn_connect00_j", (0, 1, 2, 3)),
        1239: RoadPart("dusrufdkdkf@s0", "cn_cement_18_j", (0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 14, 16, 17, 18)),
        1350: RoadPart("1111@s4", "cn_connect01_j", (0, 1, 2, 4)),
        1354: RoadPart("1111@s6", "cn_cement_300", (0, 1, 3, 4)),
        1683: RoadPart("연결11@s0", "cn_cement_18_j", (0, 1, 2)),
        1687: RoadPart("연결11@s2", "cn_cement_18_j", (12,)),
        1689: RoadPart("연결11@s3", "cn_cement_31", tuple(range(2, 9))),
    },
    "china_I03": {
        814: RoadPart("side03@s1", "cn_cement_18_j", (0, 1)),
    },
    "china_I04": {
        1430: RoadPart("Plane07@s0", "F_tilegrass_flag00", tuple(range(8))),
        1432: RoadPart("Plane07@s1", "F_tilegrass_flag", tuple(range(2, 8))),
        1462: RoadPart(
            "Object01@s0", "cn_ement_ol_t01",
            (1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32),
        ),
        1548: RoadPart("Object52@s0", "cn_stadium16_t", (3, 4, 9, 10, 15, 16)),
        1550: RoadPart("Object57@s0", "cn_stadium17_t", (0, 1, 2, 3)),
        1645: RoadPart(
            "Object40@s2", "cn_ement_ol_t",
            (7, 8, 9, 10, 13, 14, 15, 19, 20, 21, 22, 28, 29, 30, 31, 32, 33, 34, 45, 61, 73),
        ),
        1647: RoadPart("Object40@s3", "cn_ement_ol_t01", (0, 1, 2, 3, 4)),
        1697: RoadPart("Object04@s0", "cn_ement_ol_t", (0, 6, 11)),
    },
    "china_I07": {
        1327: RoadPart("dusrufdkdkf@s0", "cn_cement_18_tw", tuple(range(17))),
        1868: RoadPart("Object274361853@s0", "cn_cement_300_tw", (0, 3, 4, 10, 14, 15, 16, 17, 21)),
        1870: RoadPart("Object274361860@s0", "cn_cement_300_tw", (7, 8, 9, 15, 16)),
        1872: RoadPart("Object274361861@s0", "cn_start_night", (0, 1, 2, 3)),
        1881: RoadPart("Object274361878@s0", "cn_cement_31_tw", (0, 1, 2, 3, 7, 9, 11)),
        1947: RoadPart("Object274361933@s0", "cn_connect00_j", (2, 4, 6, 7)),
    },
    "china_I08": {
        4495: RoadPart("Box2207@s0", "cn_connect00_j", (0, 1), (("rail", "highSpeed"),)),
        4501: RoadPart("Box2207@s3", "cn_cement_200", tuple(range(7))),
        4504: RoadPart("Box2207@s4", "cn_cement_200", (0, 1, 2, 3)),
        4781: RoadPart("Object53@s1", "cn_connect00_j", (0, 2), (("rail", "highSpeed"),)),
        4785: RoadPart("Object53@s3", "cn_connect00_j", (0, 1, 2, 3)),
        4890: RoadPart("dusrufdkdkf@s0", "cn_cement_18_j", (0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 14, 16, 17, 18)),
        5001: RoadPart("1111@s4", "cn_connect01_j", (0, 1, 2, 4)),
        5005: RoadPart("1111@s6", "cn_cement_300", (0, 1, 3, 4)),
        5334: RoadPart("연결11@s0", "cn_cement_18_j", (0, 1, 2)),
        5338: RoadPart("연결11@s2", "cn_cement_18_j", (12,)),
        5340: RoadPart("연결11@s3", "cn_cement_31", tuple(range(2, 9))),
    },
    "china_I10": {
        1311: RoadPart("Object1667991887@s1", "cn_connect00_j", (0, 1)),
        1351: RoadPart(
            "Object1667991904@s0", "cn_cement_22_tw",
            tuple(i for i in range(92) if i not in (1, 6, 10, 88)),
        ),
    },
    "desert_I05": {
        362: RoadPart("Plane05@s1", "de_wood바닥", tuple(range(20))),
    },
    "factory_I06": {
        508: RoadPart("Box09@s0", "fac_sidecircle", (1, 2, 3, 4)),
        700: RoadPart("dskfjdlsjfsl@s0", "fact_belt00", (0, 1, 2, 3)),
    },
    "gold_I06": {
        985: RoadPart("Object274358064@s0", "G_house00_j", (0, 1, 2, 3, 4, 5, 6, 7, 8, 15, 16, 17)),
        997: RoadPart(
            "Object274358132@s0", "G_house00_j",
            (0, 1, 8, 9, 10, 11, 12, 13), (("dust", "citywaterspark"),),
        ),
        1281: RoadPart("Object41@s3", "g_grass06", (1, 3)),
    },
    "moonhill_I01": {
        241: RoadPart("Box14@s1", "ct_side_j_01", (0, 1)),
        245: RoadPart("Box14@s3", "ct_start_02", (0, 1)),
    },
    "moonhill_I04": {
        460: RoadPart("전차도로02@s1", "ct_cement05_09", (0, 1, 2, 3, 5, 7)),
    },
    "moonhill_R01": {
        683: RoadPart("1@s0", "ct_start_02", tuple(range(6)), (("dust", "citywaterspark"),)),
        1769: RoadPart("Box04@s0", "ct_side_j_01", (4, 5)),
    },
    "nymph_I03": {
        612: RoadPart("Box1809@s2", "elf_side07_j", (3, 5, 6, 7, 8, 9)),
        1107: RoadPart(
            "Object36@s2", "elf_side00_j",
            (0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 18, 20, 26, 28, 30, 32, 33, 34, 35),
        ),
        1115: RoadPart("Object36@s6", "elf_side02_j", tuple(range(10))),
    },
    "pirate_R01": {
        2082: RoadPart("Object23@s0", "pira_cavew04ro5", (0, 1, 3)),
    },
    "tomb_I02": {
        1052: RoadPart(
            "Plane4554@s0", "이도교무덤",
            (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 21, 22, 23, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47),
        ),
    },
    "village_I07": {
        919: RoadPart("Object44@s0", "cement01", tuple(range(8))),
    },
    "village_R04": {
        1896: RoadPart(
            "05@s2", "cn_cement03_02",
            (2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 39),
        ),
        1898: RoadPart("05@s3", "cn_cement03", tuple(range(26))),
    },
    "world_I04": {
        5378: RoadPart("Object274371500@s2", "gr_start00_j", (2, 4, 6, 8, 10, 11)),
        5380: RoadPart("Object274371500@s3", "gr_start01_j", (0, 1, 7, 9, 10, 11)),
    },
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
