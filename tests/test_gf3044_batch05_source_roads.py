"""Rebuild the two published road patches and keep neighboring source faces distinct."""
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "public/assets/tracks"
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from collision_evidence import export
from patch_ground_ranges import in_range, merged_ranges
from reviewed_road_sections import install_scene, reviewed_scene


class Batch05RoadsTest(unittest.TestCase):
    def test_beach_excludes_rims_undersides_and_direction_jump_ranges(self):
        scene = json.loads((ASSETS / "beach_I03/track.gltf").read_bytes())
        def ranges(mesh):
            return scene["meshes"][mesh].get("extras", {}).get("roadRanges", [])
        self.assertEqual(ranges(128), [[0, 6]])
        self.assertEqual(ranges(129), [[0, 6]])
        self.assertFalse(any(in_range(first, ranges(111)) for first in (3, 6)))
        self.assertFalse(in_range(285, ranges(65)))
        dj = json.loads((ROOT / "src/game/gf3044-direction-jump-ranges.json").read_bytes())
        rows = [(row["mesh"], row["first"], row["count"], row["surface"])
                for row in dj["tracks"]["beach_I03"]["ranges"]]
        self.assertEqual(rows, [[23, first, count, "DJ20/0/20"]
                                for first, count in [(342, 42), (390, 48), (1143, 36)]])
        for mesh, start, count, _ in rows:
            self.assertFalse(any(in_range(i, ranges(mesh)) for i in range(start, start + count, 3)))

    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires client track.1s files")
    def test_source_replay_restores_only_reviewed_ranges(self):
        for track, mesh, removed in [("beach_I03", 65, {282, 288}), ("china_C01", 33, {6, 9, 12, 15})]:
            with self.subTest(track=track), TemporaryDirectory() as folder:
                binary = ASSETS / track / "track.bin"
                (Path(folder) / "track.bin").symlink_to(binary)
                published = (ASSETS / track / "track.gltf").read_bytes()
                document = json.loads(published)
                extras = document["meshes"][mesh]["extras"]
                extras["roadRanges"] = merged_ranges(extras["roadRanges"], set(), removed)
                cached = Path(folder) / "cache.gltf"
                cached.write_text(json.dumps(document, separators=(",", ":")))
                before = cached.read_bytes()
                output = Path(folder) / "track.gltf"
                output.hardlink_to(cached)
                source = Path(os.environ["GF3044_UNPACKED"]) / f"track_{track}/track.1s"
                install_scene(output, reviewed_scene(track, source, output))
                self.assertEqual(output.read_bytes(), published)
                self.assertEqual(reviewed_scene(track, source, output), published)
                self.assertEqual(cached.read_bytes(), before)

    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires client track.1s files")
    def test_direction_jump_nodes_remain_separate_from_the_bridge(self):
        source = Path(os.environ["GF3044_UNPACKED"]) / "track_beach_I03/track.1s"
        evidence = export(source, ASSETS / "beach_I03/track.gltf")
        records = []
        for part in evidence["ranges"]:
            if any(a == {"name": "surface", "value": "DJ20/0/20"} for r in part["road"] for a in r["attributes"]):
                records.append((part["node"][0], part["mesh"], part["firstIndex"], part["indexCount"], part["movableId"]))
        self.assertEqual(records, [(3631, 23, 342, 42, None), (3637, 23, 390, 48, None),
                                   (4025, 23, 1143, 36, None), (5081, 23, 1545, 12, 5078)])
