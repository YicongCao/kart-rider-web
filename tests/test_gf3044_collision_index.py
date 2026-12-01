"""The published collision supplement references existing triangles, never generated boxes."""
from collections import defaultdict
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class RuntimeCollisionIndexTest(unittest.TestCase):
    def test_only_race_meshes_and_sorted_complete_triangles(self):
        catalog = json.loads((ROOT / 'docs/track-export/manifest.json').read_bytes())['tracks']
        index = json.loads((ROOT / 'src/game/collision-mesh-ranges.json').read_bytes())
        manual = json.loads((ROOT / 'scripts/gf3044/collision-exceptions.json').read_bytes())
        used = defaultdict(set)
        for track, meshes in index.items():
            self.assertEqual(catalog[track]['status'], 'exported')
            gl = json.loads((ROOT / 'public/assets/tracks' / track / 'track.gltf').read_bytes())
            for mesh_id, ranges in meshes.items():
                prim, = gl['meshes'][int(mesh_id)]['primitives']
                limit = gl['accessors'][prim['indices']]['count']
                end = 0
                for row in ranges:
                    self.assertGreaterEqual(row['first'], end)
                    self.assertGreater(row['count'], 0)
                    self.assertEqual((row['first'] % 3, row['count'] % 3), (0, 0))
                    end = row['first'] + row['count']
                    self.assertLessEqual(end, limit)
                    self.assertIn(row['kind'], {'wall', 'ground', 'reset'})
                    if row['source'].startswith('COL-'):
                        used[track].add((row['source'], row['node'], gl['materials'][prim['material']]['name']))
                    else:
                        self.assertRegex(row['source'], r'^road:\d+$')
        self.assertEqual(dict(used), {t: {(e['issue'], e['node'], e['texture']) for e in entries}
                                      for t, entries in manual.items()})
