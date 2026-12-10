"""Regression checks for the second cross-theme ground-range batch."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from patch_ground_ranges import in_range  # noqa: E402

PASSING = ("jurassic_I01", "forest_I07", "fairy_I04", "village_I06")
REPORT = ROOT / "experiments/gf3044-ground-batch/final-baseline-report.json"
SCRIPT = ROOT / "scripts/gf3044/patch_ground_ranges.py"


def ranges(track, mesh):
    scene = json.loads(
        (ROOT / "public/assets/tracks" / track / "track.gltf").read_text(encoding="utf-8")
    )
    return [tuple(row) for row in scene["meshes"][mesh].get("extras", {}).get("roadRanges", ())]


class GroundRangeBatchTest(unittest.TestCase):
    def test_report_matches_published_ranges(self):
        report = json.loads(REPORT.read_text(encoding="utf-8"))
        rows = {row["track"]: row for row in report["tracks"]}
        self.assertEqual(set(rows), set(PASSING))
        for track in PASSING:
            row = rows[track]
            self.assertFalse(row["removals"], track)
            self.assertTrue(row["additionDetails"], track)
            for detail in row["additionDetails"]:
                self.assertTrue(
                    in_range(detail["first"], ranges(track, detail["mesh"])),
                    f"{track}/mesh {detail['mesh']} first {detail['first']}",
                )

    def test_script_blob_is_the_shared_version(self):
        digest = hashlib.sha256(SCRIPT.read_bytes()).hexdigest()
        self.assertEqual(
            digest,
            "9f1b5c630725a8a3909e6e4c6529378aa781d0c14cab476a7b73d3591d2c3e15",
        )

    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires extracted client data")
    def test_batch_is_idempotent(self):
        command = [
            sys.executable,
            str(SCRIPT),
            "--data",
            os.environ["GF3044_UNPACKED"],
            "--ids",
            *PASSING,
            "--check",
        ]
        result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("0 need changes", result.stdout)


if __name__ == "__main__":
    unittest.main()
