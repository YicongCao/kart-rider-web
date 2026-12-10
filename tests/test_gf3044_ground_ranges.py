"""Published ground ranges for the theme first-pass centreline falls."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from patch_ground_ranges import in_range, merged_ranges, range_triangles  # noqa: E402


def ranges(track, mesh):
    scene = json.loads((ROOT / "public/assets/tracks" / track / "track.gltf").read_text())
    return [tuple(row) for row in scene["meshes"][mesh].get("extras", {}).get("roadRanges", ())]


class GroundRangeTest(unittest.TestCase):
    def test_merge_splits_removal_and_keeps_authored_wall_ranges(self):
        self.assertEqual(merged_ranges([(0, 9), (12, 6)], {3, 18}, {6}),
                         [[0, 6], [12, 9]])
        self.assertEqual(range_triangles([(0, 9), (12, 6)]), {0, 3, 6, 12, 15})

    def test_beach_bridge_gap_is_an_authored_ground_range(self):
        rows = ranges("beach_I01", 100)
        self.assertTrue(in_range(18, rows))
        self.assertTrue(in_range(3, rows))

    def test_castle_deck_and_nemo_start_line_are_authored_ground(self):
        self.assertTrue(in_range(9, ranges("castle_I01", 12)))
        self.assertTrue(in_range(15, ranges("nemo_I01", 160)))

    def test_fairy_water_triangle_is_not_ground(self):
        # Source mesh 35 first index 249 is fai_water_k01 / RoadObj_연못.
        rows = ranges("fairy_I02", 35)
        self.assertFalse(in_range(249, rows))

    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires extracted client data")
    def test_patch_is_idempotent_for_theme_first_pass_batch(self):
        command = [
            sys.executable,
            str(ROOT / "scripts/gf3044/patch_ground_ranges.py"),
            "--data", os.environ["GF3044_UNPACKED"],
            "--ids", "beach_I01", "castle_I01", "fairy_I02", "nemo_I01",
            "--check",
        ]
        result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("0 need changes", result.stdout)

    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires extracted client data")
    def test_residual_causes_are_not_ground_range_gaps(self):
        from diagnose_theme_ground_residual import diagnose

        result = diagnose(Path(os.environ["GF3044_UNPACKED"]))
        ramp = result["fairy_I02"]["authoredRamp"]
        self.assertEqual([row["first"] for row in ramp], [267, 273])
        for row in ramp:
            self.assertEqual(row["mesh"], 29)
            self.assertAlmostEqual(row["ny"], 0.5643, places=3)
            self.assertLess(row["ny"], 0.65)
        nemo = result["nemo_I01"]
        self.assertEqual(
            [(row["mesh"], row["first"], row["surfaces"]) for row in nemo["jumpSurfaces"]],
            [(60, 90, ["DJ0/80/82"])],
        )
        self.assertEqual(nemo["highestGround"], 40.01)
        self.assertEqual(nemo["authoredGroundAboveJump"], [])


if __name__ == "__main__":
    unittest.main()
