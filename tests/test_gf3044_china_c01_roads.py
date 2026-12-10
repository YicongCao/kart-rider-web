"""Check recovery of the China C01 cement faces from the original scene."""
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
COURSE = ROOT / "public/assets/tracks/china_C01"
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from patch_ground_ranges import merged_ranges
from reviewed_road_sections import install_scene, reviewed_scene


class ChinaC01RoadsTest(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires the original track.1s")
    def test_replay_repairs_the_cement_seam_without_rewriting_the_cache(self):
        source = Path(os.environ["GF3044_UNPACKED"]) / "track_china_C01/track.1s"
        published = (COURSE / "track.gltf").read_bytes()
        scene = json.loads(published)
        extras = scene["meshes"][33]["extras"]
        extras["roadRanges"] = merged_ranges(extras["roadRanges"], set(), {6, 9, 12, 15})
        before = json.dumps(scene, separators=(",", ":")).encode()
        self.assertNotEqual(before, published)

        with TemporaryDirectory() as folder:
            stage = Path(folder)
            cached = stage / "cached.gltf"
            cached.write_bytes(before)
            output = stage / "track.gltf"
            output.hardlink_to(cached)
            (stage / "track.bin").symlink_to(COURSE / "track.bin")

            install_scene(output, reviewed_scene("china_C01", source, output))
            self.assertEqual(output.read_bytes(), published)
            self.assertEqual(cached.read_bytes(), before)
            self.assertEqual(reviewed_scene("china_C01", source, output), published)
