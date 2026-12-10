"""Validate the authored surface sidecar against its source and the race catalog."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts/gf3044"
sys.path.insert(0, str(SCRIPTS))
UNPACKED = Path(os.environ.get(
    "GF3044_UNPACKED",
    "/Volumes/INTEL/Projects/kart-rider-remake/work/gf-tracks-cache/unpacked",
))


class SurfaceModesTest(unittest.TestCase):
    def test_sidecar_shape_and_catalog_intersection(self):
        sidecar = json.loads((ROOT / "src/game/surface-mesh-ranges.json").read_text())
        catalog = json.loads((ROOT / "public/assets/tracks.json").read_text())
        playable = {track["id"] for track in catalog}
        slip = {
            track for track, meshes in sidecar.items()
            if any(row["surface"] == "slip"
                   for rows in meshes.values() for row in rows)
        }
        self.assertEqual(slip, {"factory_I02", "factory_I07", "factory_R01"})
        self.assertEqual(slip & playable, {"factory_I07", "factory_R01"})
        for track, meshes in sidecar.items():
            gltf = json.loads((ROOT / "public/assets/tracks" / track / "track.gltf").read_text())
            for mesh, rows in meshes.items():
                count = gltf["accessors"][gltf["meshes"][int(mesh)]["primitives"][0]["indices"]]["count"]
                end = 0
                for row in rows:
                    self.assertEqual(row["first"] % 3, 0, (track, mesh, row))
                    self.assertEqual(row["count"] % 3, 0, (track, mesh, row))
                    self.assertGreaterEqual(row["first"], end, (track, mesh, row))
                    self.assertLessEqual(row["first"] + row["count"], count, (track, mesh, row))
                    end = row["first"] + row["count"]
                    if row["surface"] == "slip":
                        self.assertEqual(row["mode"], 2, (track, mesh, row))
                    else:
                        self.assertNotIn("mode", row, (track, mesh, row))
                    self.assertNotEqual(row.get("mode"), 1, (track, mesh, row))

    @unittest.skipUnless(UNPACKED.is_dir(), "requires the extracted GF3044 track cache")
    def test_sidecar_matches_the_authored_source_ranges(self):
        result = subprocess.run(
            [sys.executable, "-B", str(SCRIPTS / "surface_modes.py"),
             "--unpacked", str(UNPACKED), "--check"],
            text=True, capture_output=True, timeout=120,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("4 tracks, 14 authored surface ranges, modes [2]", result.stdout)

    @unittest.skipUnless(UNPACKED.is_dir(), "requires the extracted GF3044 track cache")
    def test_playable_catalog_surface_scan_finds_only_the_two_slip_tracks(self):
        import kt_s1_parse as s

        class SourceGraph(s.Graph):
            PARSERS = s.TRACK_PARSERS

        def surfaces(path):
            data = path.read_bytes()
            reader = s.Reader(data)
            graph = SourceGraph()
            root = graph.read_object(reader)["value"]
            self.assertEqual(root.get("kind"), "track", path)
            self.assertEqual(reader.pos, len(data), path)
            seen = set()
            stack = [root]
            found = set()
            while stack:
                node = stack.pop()
                if isinstance(node, dict):
                    if id(node) in seen:
                        continue
                    seen.add(id(node))
                    if node.get("name") == "road" and isinstance(node.get("attributes"), list):
                        attributes = {
                            item.get("name"): item.get("value")
                            for item in node["attributes"] if isinstance(item, dict)
                        }
                        if attributes.get("surface"):
                            found.add(attributes["surface"])
                    stack.extend(node.values())
                elif isinstance(node, list):
                    stack.extend(node)
            return found

        manifest = json.loads(
            (ROOT / "docs/track-export/manifest.json").read_text(encoding="utf-8")
        )["tracks"]
        catalog = json.loads(
            (ROOT / "public/assets/tracks.json").read_text(encoding="utf-8")
        )
        # These six have no track.1s in the shared cache. The four legacy
        # exports have no face-level sidecar, so they keep the mode-0 fallback.
        known_missing = {
            "village", "forest", "desert", "ice", "castle_R02", "village_R14",
        }
        slip_tracks = set()
        missing = set()
        for track in catalog:
            track_id = track["id"]
            source = manifest.get(track_id, {}).get("source", track_id)
            path = UNPACKED / f"track_{source}" / "track.1s"
            if not path.is_file():
                missing.add(track_id)
                continue
            if "slip" in surfaces(path):
                slip_tracks.add(track_id)
        self.assertLessEqual(missing, known_missing, missing - known_missing)
        self.assertEqual(slip_tracks, {"factory_I07", "factory_R01"})


if __name__ == "__main__":
    unittest.main()
