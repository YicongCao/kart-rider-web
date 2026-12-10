"""Cross-check the published runtime index against the catalog, audit counts and texture data."""
from collections import Counter, defaultdict
from fractions import Fraction
from math import floor, ceil
import csv
import json
from pathlib import Path
import sys
import unittest

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/gf3044'))
from collision_evidence import accessor


class RuntimeCollisionIndexTest(unittest.TestCase):
    def test_catalog_coverage_and_disjoint_source_triangles(self):
        catalog = json.loads((ROOT / 'docs/track-export/manifest.json').read_bytes())['tracks']
        exported = {key for key, row in catalog.items()
                    if row['status'] == 'exported' and row.get('sourceFormat', 'rho') == 'rho'}
        index = json.loads((ROOT / 'src/game/collision-mesh-ranges.json').read_bytes())
        manual = json.loads((ROOT / 'scripts/gf3044/collision-exceptions.json').read_bytes())
        # Independent review counts are in original faces, including for clipped MASK faces.
        with (ROOT / 'tests/fixtures/gf3044-collision-counts.csv').open() as f:
            expected = {r['track']: tuple(int(r[k]) for k in ('ground', 'wall', 'reset')) for r in csv.DictReader(f)}
        self.assertEqual(len(exported), 180)
        self.assertEqual(exported, set(expected))
        self.assertEqual(set(index), {track for track, counts in expected.items() if any(counts)})
        self.assertEqual(sum(not any(c) for c in expected.values()), 37)
        self.assertEqual(sum(g == w == 0 and r > 0 for g, w, r in expected.values()), 125)
        used = defaultdict(set)
        for track in sorted(exported):
            with self.subTest(track=track):
                gl = json.loads((ROOT / 'public/assets/tracks' / track / 'track.gltf').read_bytes())
                counts = Counter()
                for mesh_id, ranges in index.get(track, {}).items():
                    self.assertGreaterEqual(int(mesh_id), 0)
                    prim, = gl['meshes'][int(mesh_id)]['primitives']
                    material = gl['materials'][prim['material']]
                    limit = gl['accessors'][prim['indices']]['count']
                    end = 0
                    for row in ranges:
                        # One cursor also excludes overlap between positive and negative ranges.
                        self.assertGreaterEqual(row['first'], end)
                        self.assertGreater(row['count'], 0)
                        self.assertEqual((row['first'] % 3, row['count'] % 3), (0, 0))
                        end = row['first'] + row['count']
                        self.assertLessEqual(end, limit)
                        self.assertIn(row['kind'], {'wall', 'ground', 'reset', 'excludeGround'})
                        counts[row['kind']] += row['count'] // 3
                        masked = material.get('alphaMode') == 'MASK' and row['kind'] != 'reset'
                        self.assertEqual('clips' in row, masked)
                        if row['kind'] == 'excludeGround':
                            self.assertFalse(masked)
                            self.assertEqual((track, mesh_id), ('jurassic_R03', '121'))
                            issue, _, property_id = row['source'].split(':')
                            self.assertEqual(property_id, {6107: '3515', 7138: '4773'}[row['node']])
                            self.assertTrue(any(start <= row['first'] and end <= start + count
                                                for start, count in gl['meshes'][121]['extras']['roadRanges']))
                            used[track].add((issue, row['node'], material['name']))
                        elif row['source'].startswith('COL-'):
                            used[track].add((row['source'], row['node'], material['name']))
                        else:
                            self.assertRegex(row['source'], r'^road:\d+$')
                self.assertEqual(tuple(counts[k] for k in ('ground', 'wall', 'reset')), expected[track])
                self.assertEqual(counts['excludeGround'], 14 if track == 'jurassic_R03' else 0)
        self.assertEqual(dict(used), {t: {(e['issue'], e['node'], e['texture']) for e in entries}
                                      for t, entries in manual.items()
                                      if catalog.get(t, {}).get('sourceFormat', 'rho') == 'rho'})

    def test_no_reset_face_is_reintroduced_by_another_mesh(self):
        index = json.loads((ROOT / 'src/game/collision-mesh-ranges.json').read_bytes())
        for track, meshes in index.items():
            if not any(r['kind'] == 'reset' for rows in meshes.values() for r in rows):
                continue
            folder = ROOT / 'public/assets/tracks' / track
            gl = json.loads((folder / 'track.gltf').read_bytes())
            binary = (folder / 'track.bin').read_bytes()
            reset, solid = set(), set()
            for i, mesh in enumerate(gl['meshes']):
                prim, = mesh['primitives']
                base = mesh.get('extras', {}).get('roadRanges', [])
                road_material = 'road' in gl['materials'][prim['material']]['name'].lower()
                rows = meshes.get(str(i), [])
                if not (base or road_material or rows):
                    continue
                pos = accessor(gl, binary, prim['attributes']['POSITION'], 'VEC3')
                ix = accessor(gl, binary, prim['indices'], 'SCALAR')
                tri = pos[ix].reshape(-1, 3, 3)
                active = np.zeros(len(tri), dtype=bool)
                if road_material:
                    normals = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
                    length = np.linalg.norm(normals, axis=1)
                    active = (length > 0) & (abs(normals[:, 2]) >= .65*length)  # source Z is up
                for start, count in base:
                    active[start//3:(start+count)//3] = True
                for r in rows:
                    span = slice(r['first']//3, (r['first']+r['count'])//3)
                    active[span] = r['kind'] in {'ground', 'wall'}
                    if r['kind'] == 'reset':
                        reset.update(tuple(sorted(map(tuple, face))) for face in tri[span])
                solid.update(tuple(sorted(map(tuple, face))) for face in tri[active])
            self.assertTrue(reset.isdisjoint(solid), track)

    def test_brodi_reset_and_road_have_positive_coplanar_overlap(self):
        folder = ROOT / 'public/assets/tracks/brodi_I01'
        gl = json.loads((folder/'track.gltf').read_bytes())
        binary = (folder/'track.bin').read_bytes()

        def face(mesh, first):
            prim, = gl['meshes'][mesh]['primitives']
            ix = accessor(gl, binary, prim['indices'], 'SCALAR')[first:first+3]
            return accessor(gl, binary, prim['attributes']['POSITION'], 'VEC3')[ix].astype(float)

        reset, road = face(154, 21), face(43, 60)
        np.testing.assert_allclose(reset[:, 2], road[:, 2], atol=1e-6, rtol=0)
        self.assertNotEqual(set(map(tuple, reset)), set(map(tuple, road)))
        # Clip the candidate road triangle by all three half-planes of the
        # CCW reset triangle in source XY. Two shared vertices alone prove no area.
        poly = list(road[:, :2])
        for a, b in zip(reset[:, :2], np.roll(reset[:, :2], -1, axis=0)):
            dx, dy = b-a
            clipped = []
            for p, q in zip(poly[-1:]+poly[:-1], poly):
                dp = dx*(p[1]-a[1]) - dy*(p[0]-a[0])
                dq = dx*(q[1]-a[1]) - dy*(q[0]-a[0])
                if (dp < 0) != (dq < 0):
                    clipped.append(p + (q-p)*dp/(dp-dq))
                if dq >= 0:
                    clipped.append(q)
            poly = clipped
        x, y = np.array(poly).T
        area = abs(x @ np.roll(y, -1) - y @ np.roll(x, -1)) / 2
        self.assertAlmostEqual(area, 404.46, delta=.01)

    def test_every_clipped_polygon_stays_inside_one_face_and_opaque_bilinear_cells(self):
        index = json.loads((ROOT / 'src/game/collision-mesh-ranges.json').read_bytes())
        manual = json.loads((ROOT / 'scripts/gf3044/collision-exceptions.json').read_bytes())
        repeating = {(track, row['node']) for track, rows in manual.items()
                     for row in rows if row.get('repeatUv')}
        polygons = Counter()
        for track, meshes in index.items():
            folder = ROOT / 'public/assets/tracks' / track
            for mesh_id, rows in meshes.items():
                clipped = [r for r in rows if 'clips' in r]
                if not clipped:
                    continue
                gl = json.loads((folder / 'track.gltf').read_bytes())
                binary = (folder / 'track.bin').read_bytes()
                prim, = gl['meshes'][int(mesh_id)]['primitives']
                indices = accessor(gl, binary, prim['indices'], 'SCALAR')
                uv = accessor(gl, binary, prim['attributes']['TEXCOORD_0'], 'VEC2').astype(float)
                mat = gl['materials'][prim['material']]
                tex = gl['textures'][mat['pbrMetallicRoughness']['baseColorTexture']['index']]
                with Image.open(folder / gl['images'][tex['source']]['uri']) as image:
                    alpha = np.array(image.convert('RGBA'))[:, :, 3]
                h, w = alpha.shape
                for row in clipped:
                    self.assertEqual(row['count'], 3)
                    self.assertTrue(row['clips'])
                    a, b, c = uv[indices[row['first']:row['first'] + 3]]
                    for poly in row['clips']:
                        weights = np.array(poly).reshape(-1, 2)
                        self.assertGreaterEqual(len(weights), 3)
                        self.assertTrue(np.isfinite(weights).all())
                        self.assertGreaterEqual(weights.min(), -1e-9)
                        self.assertLessEqual(weights.sum(axis=1).max(), 1 + 1e-9)
                        u, v = weights.T
                        self.assertGreater((u * np.roll(v, -1) - v * np.roll(u, -1)).sum(), 0)
                        if row['source'] in {'COL-011', 'COL-019'}:
                            self.assertEqual(poly, [0, 0, 1, 0, 0, 1])
                            opacity = 255 if row['source'] == 'COL-011' else 0
                            self.assertEqual((int(alpha.min()), int(alpha.max())), (opacity, opacity))
                            if row['source'] == 'COL-019':
                                self.assertEqual((track, mesh_id, row['node'], row['kind']), ('jurassic_R03', '35', 5964, 'ground'))
                                self.assertIn(row['first'], (738, 741, 744))
                            self.assertTrue(np.isfinite([a, b, c]).all())
                            polygons[track, row['node']] += 1
                            continue
                        # Use the exact binary64 UV and serialized weights so even a
                        # sub-texel excursion includes its outside bilinear neighbour.
                        bounds = []
                        for axis, size in enumerate((w, h)):
                            ta, tb, tc = map(Fraction, (a[axis], b[axis], c[axis]))
                            texels = []
                            for wb, wc in zip(map(Fraction, u), map(Fraction, v)):
                                wa = 1-wb-wc
                                self.assertGreaterEqual(min(wa, wb, wc), 0)
                                texels.append((wa*ta + wb*tb + wc*tc)*size - Fraction(1, 2))
                            bounds.append((floor(min(texels)), ceil(max(texels))))
                        (x0, x1), (y0, y1) = bounds
                        if (track, row['node']) in repeating:
                            self.assertEqual(set(tex), {'source'})
                            tile = alpha[np.ix_(np.arange(y0, y1+1) % h, np.arange(x0, x1+1) % w)]
                        else:
                            self.assertTrue(0 <= x0 <= x1 < w and 0 <= y0 <= y1 < h)
                            tile = alpha[y0:y1+1, x0:x1+1]
                        self.assertGreaterEqual(tile.min(), mat['alphaCutoff'] * 255)
                        polygons[track, row['node']] += 1
        self.assertEqual(polygons, {('moonhill_I02', 656): 744, ('wkc_R01', 1850): 124,
                                    ('village_I04', 148): 32, ('jurassic_R03', 5372): 94, ('jurassic_R03', 5964): 3})

    def test_overlay_flag_is_absent_from_legacy_index_and_scoped_to_castle_ramp(self):
        index = json.loads((ROOT / 'src/game/collision-mesh-ranges.json').read_bytes())
        legacy_overlays = [
            (track, mesh_id, row['node'])
            for track, meshes in index.items()
            for mesh_id, rows in meshes.items()
            for row in rows
            if row.get('overlay')
        ]
        self.assertEqual(legacy_overlays, [])

        castle = json.loads((ROOT / 'public/assets/tracks/castle_R02/track.gltf').read_bytes())
        castle_rows = [row for rows in castle['extras']['gf3044Collision'].values() for row in rows]
        self.assertEqual(
            Counter(row['node'] for row in castle_rows if row.get('overlay')),
            Counter({901: 6}),
        )
        self.assertTrue(any(row['node'] == 894 and not row.get('overlay') for row in castle_rows))

        r14 = json.loads((ROOT / 'public/assets/tracks/village_R14/track.gltf').read_bytes())
        r14_rows = [row for rows in r14['extras']['gf3044Collision'].values() for row in rows]
        self.assertFalse(any(row.get('overlay') for row in r14_rows))

        i15 = json.loads((ROOT / 'public/assets/tracks/village_I15/track.gltf').read_bytes())
        self.assertNotIn('gf3044Collision', i15.get('extras', {}))
        self.assertFalse((ROOT / 'public/assets/tracks/village_I15/route.json').exists())
