"""Small UV masks and stacked start grids with known geometry."""
from collections import Counter
from fractions import Fraction
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/gf3044'))
from collision_evidence import accessor
from collision_alpha import clipped_polygons, inside_intersection, normalized_weights, opaque_rectangles
from collision_lattice import (complete_lattice_polygon, constraints, lattice_rows, largest_common_polygon,
                               run_intervals, uv_bands, SearchBudgetExceeded)
from export_collision import nearest_grid_seed, connected_faces, build_course


def supports_grid(triangles, grid):
    seed = nearest_grid_seed(triangles, grid, np.arange(len(triangles)) * 3)
    return np.zeros(len(triangles), dtype=bool) if seed is None else connected_faces(triangles, seed[1])


class AlphaGeometryTest(unittest.TestCase):
    def test_rounded_clip_matches_runtime_fixture(self):
        rects = opaque_rectangles(np.full((9, 9), 255), 127)
        uv = np.array([[0., 0.], [1., 0.], [0., 1.]])
        fixture = Path(__file__).parent / 'fixtures/gf3044-opaque-9x9-clips.json'
        self.assertEqual(clipped_polygons(uv, rects), json.loads(fixture.read_bytes()))

    def test_normalize_rounding_duplicates_and_collinear_middle_only(self):
        weights = np.array([[0.,0.], [.25,.25], [.5,.5], [0.,1.], [0.,1e-12]])
        self.assertEqual(normalized_weights(weights), [0.,0.,.5,.5,0.,1.])
        self.assertEqual(normalized_weights(weights[:3]), [])
        self.assertEqual(normalized_weights(np.array([[0.,0.], [.5,0.], [.2,.1], [0.,.5]])), [])

    def test_rounded_fold_retains_area_inside_original_opaque_rectangle(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[124:129, 124:129] = 255
        uv = np.array([(.3,.4), (.6029296875,.5529296875), (1.,1.)], dtype=np.float32)
        rect, = opaque_rectangles(alpha, 127)
        clips = clipped_polygons(uv, [rect])
        fixture = Path(__file__).parent / 'fixtures/gf3044-folded-clip.json'
        self.assertEqual(clips, json.loads(fixture.read_bytes()))
        polygon, = clips
        b, c = np.array(polygon).reshape(-1, 2).T
        # Reference area from the two upper rectangle corners and the two
        # intersections of c=0 with the vertical rectangle edges.
        area = (b @ np.roll(c, -1) - c @ np.roll(b, -1)) / 2
        self.assertGreater(area / .0008248947414904984, .999999)
        for wb, wc in zip(map(Fraction, b), map(Fraction, c)):
            wa = 1-wb-wc
            self.assertGreaterEqual(min(wa, wb, wc), 0)
            for axis in range(2):
                component = sum(w*Fraction(float(v)) for w, v in zip((wa,wb,wc), uv[:,axis]))
                self.assertLessEqual(Fraction(249,512), component)
                self.assertLessEqual(component, Fraction(257,512))

    def test_wide_uv_rounding_stays_inside_alpha_rectangle(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[124:129,124:129] = 255
        rect, = opaque_rectangles(alpha, 127)
        uv = np.array([[0,0], [4_500_000,0], [0,1]], dtype=np.float32)
        clips = clipped_polygons(uv, [rect])
        fixture = Path(__file__).parent / 'fixtures/gf3044-wide-uv-clip.json'
        self.assertEqual(clips, json.loads(fixture.read_bytes()))
        polygon, = clips
        for b, c in zip(map(Fraction, polygon[::2]), map(Fraction, polygon[1::2])):
            self.assertGreaterEqual(min(1-b-c, b, c), 0)
            for component in (4_500_000*b, c):
                self.assertLessEqual(Fraction(249,512), component)
                self.assertLessEqual(component, Fraction(257,512))
        # Along this scanline texels 128 and 129 have alpha 255 and 0.
        probe_alpha = (129 - (.50399*256 - .5)) * 255
        self.assertAlmostEqual(probe_alpha, 122.0328)
        self.assertLess(probe_alpha, 127)

    def test_constant_uv_on_closed_edges_keeps_full_source_face(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[124:129, 124:129] = 255
        rects = opaque_rectangles(alpha, 127)
        for edge in (249/512, 257/512):
            for point in ((edge, .49), (.49, edge), (edge, edge)):
                with self.subTest(point=point):
                    uv = np.array([point] * 3, dtype=np.float32)
                    self.assertEqual(clipped_polygons(uv, rects + rects), [[0, 0, 1, 0, 0, 1]])

    def test_oblique_narrow_strip_recovers_strictly_convex_interior(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[:, 124:129] = 255
        rect, = opaque_rectangles(alpha, 127)
        uv = np.array([[16_000_000, 0], [-13_000_000, .5], [-5_000_000, 1]], dtype=np.float32)
        polygon, = clipped_polygons(uv, [rect])
        self.assertEqual(normalized_weights(np.array(polygon).reshape(-1, 2)), polygon)
        points = list(zip(map(Fraction, polygon[::2]), map(Fraction, polygon[1::2])))
        x0, y0, x1, y1 = map(Fraction, rect)
        for b, c in points:
            a = 1-b-c
            self.assertGreaterEqual(min(a, b, c), 0)
            u, v = 16_000_000*a - 13_000_000*b - 5_000_000*c, b/2 + c
            self.assertTrue(x0 <= u <= x1 and y0 <= v <= y1)
        area2 = sum(points[i-1][0]*c - points[i-1][1]*b for i, (b, c) in enumerate(points))
        self.assertGreater(area2, Fraction(1, 10**10))

    def test_exact_lattice_search_recovers_strip_between_sampled_columns(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[:, 124:129] = 255
        rect, = opaque_rectangles(alpha, 127)
        uv = np.array([[13_000_000, 0], [-15_000_000, .5], [-15_001_571, 1]], dtype=np.float32)
        recovered, = clipped_polygons(uv, [rect])
        witness = [.000656688, .463602997, .464185106, .000100585, .009168101, .455092062]
        x0, y0, x1, y1 = map(Fraction, rect)
        for polygon in (recovered, witness):
            self.assertEqual(normalized_weights(np.array(polygon).reshape(-1, 2)), polygon)
            points = list(zip(map(Fraction, polygon[::2]), map(Fraction, polygon[1::2])))
            for b, c in points:
                a = 1-b-c
                self.assertGreaterEqual(min(a, b, c), 0)
                self.assertTrue(x0 <= 13_000_000*a - 15_000_000*b - 15_001_571*c <= x1)
                self.assertTrue(y0 <= b/2 + c <= y1)
            area2 = sum(points[i-1][0]*c - points[i-1][1]*b for i, (b, c) in enumerate(points))
            self.assertGreater(area2, Fraction(1, 10**10))

    def test_long_runs_reject_constant_outside_and_use_valid_endpoints(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[:, 8:13] = 255
        rect, = opaque_rectangles(alpha, 127)
        for scale, valid_lines in ((9_765_625, 1), (9_000_000, 2)):
            uv = np.array([[0, 0], [scale, 0], [0, 1]], dtype=np.float32)
            bands = [(Fraction(1), Fraction(1), 0, 1), *uv_bands(uv, rect)]
            runs = list(lattice_rows(constraints(uv, rect)))
            self.assertEqual([r[-1] for r in runs], [984375001, 984375001])
            for i, run in enumerate(runs):
                outer, inner = run_intervals(run, bands)
                self.assertEqual(outer, inner)
                if i < valid_lines:
                    self.assertEqual(outer, (0, run[-1]-1))
                else:
                    self.assertGreater(outer[0], outer[1])
            check = Mock(wraps=inside_intersection(uv, rect))
            # An operation-count limit is independent of machine speed.
            with patch('collision_lattice.MAX_PROBES', 8):
                if valid_lines == 1:
                    with self.assertRaisesRegex(ValueError, 'no strictly convex'):
                        complete_lattice_polygon(uv, rect, check)
                    self.assertTrue(all(p.args[0][0] == 4e-9 for p in check.call_args_list))
                else:
                    polygon = complete_lattice_polygon(uv, rect, check)
                    self.assertEqual(set(zip(polygon[::2], polygon[1::2])),
                                     {(b, c) for b in (4e-9, 5e-9) for c in (rect[1], rect[3])})
            self.assertLessEqual(check.call_count, 4*valid_lines)

    def test_oblique_rounding_fringe_can_have_disconnected_feasible_offsets(self):
        run = (100_000_000, 900_000_000, 1, -1, 12)
        bands = [(Fraction(1), Fraction(1), 0, 1)]
        outer, inner = run_intervals(run, bands)
        # Decimal B+C is constant at 1. Binary64 rounds B and C independently.
        valid = [t for t in range(run[-1]) if Fraction((run[0]+t)/10**9) + Fraction((run[1]-t)/10**9) <= 1]
        self.assertEqual(valid, [2, 3, 6, 7, 10, 11])
        self.assertTrue(all(outer[0] <= t <= outer[1] for t in valid))
        self.assertGreater(inner[0], inner[1])

    def test_materialization_and_polygon_budgets_report_incomplete_search(self):
        uv = np.array([[0, 0], [9_000_000, 0], [0, 1]], dtype=np.float32)
        rect = (17/512, 1/512, 25/512, 505/512)
        # Force refinement of the long runs to exercise the allocation guard.
        with patch('collision_lattice.certified_hull', return_value=False):
            with self.assertRaisesRegex(SearchBudgetExceeded, 'search budget exhausted: run materialization'):
                complete_lattice_polygon(uv, rect, inside_intersection(uv, rect))
        square = {(0, 0), (8000, 0), (8000, 8000), (0, 8000)}
        for limit, reason in [('MAX_POLYGON_POINTS', 'points'), ('MAX_POLYGON_STEPS', 'transitions')]:
            with patch('collision_lattice.' + limit, 0):
                with self.assertRaisesRegex(SearchBudgetExceeded, 'search budget exhausted: polygon ' + reason):
                    largest_common_polygon(square)
        with patch('collision_lattice.MAX_LEVELS', 1):
            with self.assertRaisesRegex(SearchBudgetExceeded, 'search budget exhausted: integer levels'):
                list(lattice_rows(constraints(uv, rect)))

    def test_integer_line_bounds_match_brute_force(self):
        box = [(1, 0, 12), (-1, 0, 4), (0, 1, 15), (0, -1, 3)]
        for gradient in ((7, 11), (7, -11), (-11, 7), (-11, -7), (0, 1)):
            a, b = gradient
            planes = box + [(a, b, 17), (-a, -b, 23)]
            expected = {(x, y) for x in range(-4, 13) for y in range(-3, 16)
                        if all(p*x+q*y <= r for p, q, r in planes)}
            actual = [(x+t*dx, y+t*dy) for x, y, dx, dy, n in lattice_rows(planes) for t in range(n)]
            self.assertCountEqual(actual, expected)

    def test_area_witness_can_require_more_than_three_vertices(self):
        # No triangle reaches the threshold, but the whole square does.
        square = {(0, 0), (8000, 0), (8000, 8000), (0, 8000)}
        self.assertEqual(set(largest_common_polygon(square)), square)
        self.assertEqual(largest_common_polygon(square - {(0, 0)}), [])

    def test_transparency_threshold_and_boundary_texel(self):
        alpha = np.zeros((9, 9), dtype=np.uint8)
        self.assertEqual(opaque_rectangles(alpha, 127), [])
        alpha[:] = 127
        np.testing.assert_allclose(opaque_rectangles(alpha, 127), [[.5/9, .5/9, 8.5/9, 8.5/9]])
        # A single texel shared by four blocks influences all four by interpolation.
        alpha[4, 4] = 126
        self.assertEqual(opaque_rectangles(alpha, 127), [])
        alpha[4, 4] = 255
        alpha[0, 8] = 0
        np.testing.assert_allclose(np.array(opaque_rectangles(alpha, 127))*9,
                                   [[.5, .5, 4.5, 4.5], [.5, 4.5, 8.5, 8.5]])

    def test_partial_image_block_and_out_of_range_uv(self):
        rects = opaque_rectangles(np.full((6, 7), 255), 127)
        np.testing.assert_allclose(rects, [[.5/7, .5/6, 4.5/7, 4.5/6]])
        uv = np.array([[-1., -1.], [3., -1.], [-1., 3.]])
        poly, = clipped_polygons(uv, rects)
        u, v = np.array(poly).reshape(-1, 2).T
        xy = uv[0] + u[:, None]*(uv[1]-uv[0]) + v[:, None]*(uv[2]-uv[0])
        lo, hi = xy.min(axis=0), xy.max(axis=0)
        np.testing.assert_allclose([*lo, *hi], rects[0], atol=1e-8)
        self.assertAlmostEqual(abs(np.sum(xy[:, 0]*np.roll(xy[:, 1], -1) - xy[:, 1]*np.roll(xy[:, 0], -1)))/2,
                               np.prod(hi-lo))
        self.assertEqual(clipped_polygons(uv + 5, rects), [])
        # Touching just the left edge has no area.
        self.assertEqual(clipped_polygons(np.array([[0, 0], [lo[0], 0], [lo[0], 1]]),
                                          [(lo[0], 0, 1, 1)]), [])

    def test_repeated_cutout_preserves_alpha_across_negative_tile_seams(self):
        alpha = np.full((8, 8), 255, dtype=np.uint8)
        alpha[:, 2] = 0
        rectangles = opaque_rectangles(alpha, 127, repeat=True)
        opaque = np.array([[.6, -1.1], [.8, -1.1], [.6, -.8]])
        clips = clipped_polygons(opaque, rectangles, repeat=True)
        self.assertEqual(len(clips), 2)
        area = 0
        for polygon in clips:
            weights = np.asarray(polygon).reshape(-1, 2)
            b, c = weights.T
            area += abs(b @ np.roll(c, -1) - c @ np.roll(b, -1)) / 2
        self.assertAlmostEqual(area, 0.5, places=8)
        transparent = opaque - np.array([.4, 0])
        self.assertEqual(clipped_polygons(transparent, rectangles, repeat=True), [])
        self.assertEqual(clipped_polygons(opaque, rectangles), [])


class StartGridTest(unittest.TestCase):
    def test_slope_connected_edge_and_disconnected_faces(self):
        a, b, c, d = [0,0,0], [4,2,0], [0,0,4], [4,2,4]
        seed = np.array([a,b,c])
        tris = np.array([seed, [b,d,c], seed + [10,0,0], seed + [0,.1,0],
                         [d, [8,2,4], [4,2,8]]])
        # Interpolated height .5 while every vertex is outside the .25 tolerance.
        self.assertEqual(supports_grid(tris, [1,.5,1]).tolist(), [True,True,False,False,False])
        self.assertEqual(supports_grid(tris, [1,.6,1]).tolist(), [False,False,False,True,False])

    def test_edge_vertex_height_tolerance_and_degenerate(self):
        tris = np.array([[[0,0,0], [1,0,0], [0,0,1]], [[0,0,0], [0,1,0], [0,2,0]]])
        for grid in ([0,0,0], [.5,0,.5], [.1,.249,.1]):
            self.assertEqual(supports_grid(tris, grid).tolist(), [True,False])
        for grid in ([.5,0,.501], [.1,.25,.1], [2,0,2]):
            self.assertFalse(supports_grid(tris, grid).any())


class ExportBoundaryTest(unittest.TestCase):
    def course(self, fragments, exceptions=(), *, source_format='rho', scene_states=None):
        scene_states = scene_states or {}

        def scene(_source, _gltf, *, visit_part):
            for node, height, texture, roads, material in fragments:
                # First face covers the grid, second shares a full XYZ edge.
                pos = np.array([[0,0,height], [1,0,height], [0,-1,height], [1,-1,height]])
                row = dict(node=[node], mesh=node, firstIndex=0, propertyId=90+node, texture=texture, road=roads)
                gl = {'textures': [{'source': 0}], 'images': [{'uri': '../textures/fixture.png'}],
                      'meshes': [{'primitives': [{'attributes': {'TEXCOORD_0': 0}}]}]*(node+1)}
                path, moving = scene_states.get(node, ([], False))
                visit_part(row, path, pos, np.array([0,1,2,1,3,2]), material, moving, gl, b'')
            return {'movables': []}

        with TemporaryDirectory() as temp, patch('export_collision.export', scene):
            folder = Path(temp)
            (folder/'route.json').write_text('{"points":[{"p":[0.1,0,0.1]}]}')
            return build_course('sample', None, folder, exceptions,
                                dict(movables=Counter(), roadParts=0, roadTriangles=0),
                                source_format=source_format)

    def test_only_native_courses_admit_static_opaque_empty_road_declarations(self):
        empty = dict(attributes=[], children=[], text='')
        reset = {**empty, 'attributes': [{'name': 'surface', 'value': 'reset'}]}
        other_surface = {**empty, 'attributes': [{'name': 'surface', 'value': 'unknown'}]}
        bcharge = {**empty, 'attributes': [{'name': 'surface', 'value': 'bcharge'}]}
        fragments = [
            (0, 0, 'deck', [empty], {}),
            (1, 0, 'deck', [], {}),
            (2, 0, 'deck', [empty], {'alphaMode': 'MASK'}),
            (3, 0, 'deck', [empty], {}),
            (4, 0, 'deck', [empty], {}),
            (5, 0, 'deck', [empty], {}),
            (6, 0, 'deck', [empty], {}),
            (7, 0, 'deck', [empty], {}),
            (8, 0, 'deck', [empty, reset], {'alphaMode': 'MASK'}),
            (9, 0, 'deck', [empty, other_surface], {}),
            (10, 0, 'deck', [bcharge], {}),
        ]
        static = dict(nodeEnabled=1, className='Relement', slots=[], additionalProperty=None)
        blend = {'value': {'className': 'AlphaProperty', 'blendEnable': 1}}
        moving = {'value': {'base': {}}}
        item = {'value': {'children': [{'name': 'object'}]}}
        scene_states = {
            3: ([{**static, 'slots': [blend]}, static], False),
            4: ([], True),
            5: ([{**static, 'slots': [moving]}, static], False),
            6: ([{**static, 'additionalProperty': item}], False),
            7: ([{**static, 'className': 'ReBillboard'}], False),
        }
        resets = {8: [dict(first=0, count=6, kind='reset', node=8, source='road:98')]}
        ground = {0: [dict(first=0, count=6, kind='ground', node=0, source='road:90')],
                  10: [dict(first=0, count=6, kind='ground', node=10, source='road:100')]}
        self.assertEqual(self.course(fragments, scene_states=scene_states), resets)
        self.assertEqual(self.course(fragments, source_format='rho5', scene_states=scene_states),
                         {**ground, **resets})

    def test_reviewed_native_proxy_requires_fully_transparent_texture_and_original_road_property(self):
        road = dict(attributes=[], children=[], text='')
        material = dict(alphaMode='MASK', pbrMetallicRoughness={'baseColorTexture': {'index': 0}},
                        extensions={'KHR_materials_unlit': {}})
        fragments = [(0, 0, 'proxy', [road], material)]
        reviewed = dict(node=0, issue='road:90', texture='proxy', road=True, propertyId=90,
                        alphaMode='MASK', collisionProxy=True, kind='ground', xz=[0, 0, 1, 1])
        self.assertEqual(self.course(fragments, source_format='rho5'), {})
        uv = np.array([[0,0], [1,0], [0,1], [1,1]])
        with (patch('export_collision.texture_alpha', return_value=np.zeros((2, 2), dtype=np.uint8)),
              patch('export_collision.accessor', return_value=uv),
              patch('export_collision.texture_rectangles') as rectangles):
            rows = self.course(fragments, [reviewed], source_format='rho5')[0]
            self.assertEqual(rows, [dict(first=first, count=3, kind='ground', node=0, source='road:90',
                                         clips=[[0,0,1,0,0,1]]) for first in (0, 3)])
            rectangles.assert_not_called()
        with patch('export_collision.texture_alpha', return_value=np.array([[0, 255]], dtype=np.uint8)):
            with self.assertRaisesRegex(ValueError, 'expected fully transparent alpha'):
                self.course(fragments, [reviewed], source_format='rho5')
        with self.assertRaisesRegex(ValueError, 'source changed for collision proxy'):
            self.course(fragments, [{**reviewed, 'propertyId': 89}], source_format='rho5')
        with self.assertRaisesRegex(ValueError, 'source changed for collision proxy'):
            self.course(fragments, [reviewed])

    def test_choose_one_grid_seed_across_all_source_fragments(self):
        fragments = [(i, y, 'house_oj_t_63', [{'attributes': []}], {}) for i, y in [(0,.1),(1,0.)]]
        for order in (fragments, fragments[::-1]):
            self.assertEqual(self.course(order), {1: [dict(first=0, count=6, kind='ground', node=1, source='road:91')]})

    def test_equidistant_fragments_export_identically_in_both_orders(self):
        fragments = [(node, y, 'house_oj_t_63', [{'attributes': []}], {}) for node, y in [(2,-.125),(1,.125)]]
        forward = self.course(fragments)
        self.assertEqual(forward, self.course(fragments[::-1]))
        self.assertEqual(forward, {1: [dict(first=0, count=6, kind='ground', node=1, source='road:91')]})

    def test_equidistant_faces_use_original_first_index(self):
        lower = np.array([[0,-.125,0], [1,-.125,0], [0,-.125,1]])
        triangles = np.array([lower, lower + [0,.25,0]])
        first = np.array([24, 3])
        for order in ([0,1], [1,0]):
            error, seed = nearest_grid_seed(triangles[order], [0,0,0], first[order])
            self.assertEqual((error, first[order][seed]), (.125, 3))

    def test_reset_wins_over_mask_exception_even_with_empty_alpha(self):
        manual = dict(node=0, issue='COL-test', texture='tree', alphaMode='MASK', xz=[0,0,1,1])
        reset = [{'attributes': [{'name':'surface', 'value':'리셋'}]}]
        with patch('export_collision.texture_rectangles', return_value=[]) as alpha:
            with self.assertWarnsRegex(UserWarning, 'reset overrides COL-test'):
                result = self.course([(0,0,'tree',reset,{'alphaMode':'MASK'})], [manual])
            alpha.assert_not_called()
        self.assertEqual(result, {0: [dict(first=0, count=6, kind='reset', node=0, source='road:90')]})

    def test_material_extension_must_be_audited(self):
        manual = dict(node=0, issue='COL-test', texture='tree', alphaMode='MASK', xz=[0,0,1,1])
        material = dict(alphaMode='MASK', pbrMetallicRoughness={'baseColorTexture': {'index':0}},
                        extensions={'KHR_materials_unlit': {}, 'KHR_materials_transmission': {}})
        with self.assertRaisesRegex(ValueError, 'unsupported texture alpha inputs'):
            self.course([(0,0,'tree',[],material)], [manual])

    def build_moonhill_with_uv(self, patched_uv):
        root = Path(__file__).resolve().parents[1]
        track = 'moonhill_I02'
        folder = root / 'public/assets/tracks' / track
        source = Path(os.environ['GF3044_UNPACKED']) / ('track_'+track) / 'track.1s'
        exceptions = json.loads((root/'scripts/gf3044/collision-exceptions.json').read_bytes())[track]

        with patch('export_collision.accessor', side_effect=patched_uv):
            return build_course(track, source, folder, exceptions, dict(movables=Counter(), roadParts=0, roadTriangles=0))

    @unittest.skipUnless(os.environ.get('GF3044_UNPACKED'), 'requires extracted client data')
    def test_real_moonhill_closed_boundary_keeps_all_24_faces(self):
        def patched_uv(gl, blob, index, kind):
            coords = accessor(gl, blob, index, kind)
            if index == 10 and kind == 'VEC2':
                prim, = gl['meshes'][2]['primitives']
                indices = accessor(gl, blob, prim['indices'], 'SCALAR')
                coords = coords.copy()
                coords[indices[270:273]] = (.142578125, .041015625)
            return coords

        rows = [row for row in self.build_moonhill_with_uv(patched_uv)[2] if row['node'] == 656]
        self.assertEqual(len(rows), 24)
        face, = [row for row in rows if row['first'] == 270]
        self.assertEqual(face['clips'], [[0, 0, 1, 0, 0, 1]])

    def build_moonhill_with_strip(self, strip_start, u_scale):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        alpha[:, strip_start:strip_start+5] = 255

        def patched_uv(gl, blob, index, kind):
            coords = accessor(gl, blob, index, kind)
            if index == 10 and kind == 'VEC2':
                prim, = gl['meshes'][2]['primitives']
                indices = accessor(gl, blob, prim['indices'], 'SCALAR')
                coords = coords.copy()
                coords[indices[270:273]] = [(0, 0), (u_scale, 0), (0, 1)]
            return coords

        with patch('export_collision.texture_rectangles', return_value=opaque_rectangles(alpha, 127)):
            return self.build_moonhill_with_uv(patched_uv)

    @unittest.skipUnless(os.environ.get('GF3044_UNPACKED'), 'requires extracted client data')
    def test_no_noncollinear_lattice_points_reports_real_source_face(self):
        with self.assertRaisesRegex(ValueError, 'moonhill_I02 / mesh 2 / node 656 / first 270 .*no strictly convex'):
            self.build_moonhill_with_strip(124, 50_000_000)

    @unittest.skipUnless(os.environ.get('GF3044_UNPACKED'), 'requires extracted client data')
    def test_long_run_proof_and_probe_exhaustion_report_real_source_face(self):
        location = 'moonhill_I02 / mesh 2 / node 656 / first 270 / TEXCOORD_0 accessor 10: '
        for probes, reason in ((4, 'no strictly convex'), (1, 'search budget exhausted: point probes')):
            with patch('collision_lattice.MAX_PROBES', probes):
                with self.assertRaisesRegex(ValueError, location + reason):
                    self.build_moonhill_with_strip(8, 9_765_625)

    @unittest.skipUnless(os.environ.get('GF3044_UNPACKED'), 'requires extracted client data')
    def test_nonfinite_uv_of_real_moonhill_face_is_an_export_error(self):
        def patched_uv(gl, blob, index, kind):
            coords = accessor(gl, blob, index, kind)
            if index == 10 and kind == 'VEC2':
                coords = coords.copy()
                coords[180, 0] = np.nan
            return coords

        with self.assertRaisesRegex(ValueError, 'moonhill_I02 / mesh 2 / node 656 / first 270 / TEXCOORD_0 accessor 10: non-finite UV'):
            self.build_moonhill_with_uv(patched_uv)

    def test_uv_read_cannot_spill_into_next_view(self):
        view = dict(buffer=0, byteOffset=4, byteLength=12)
        gl = dict(bufferViews=[view], accessors=[dict(type='VEC2', componentType=5126, count=1,
                                                     byteOffset=4, bufferView=0)])
        self.assertEqual(accessor(gl, bytes(32), 0, 'VEC2').shape, (1,2))
        view['byteLength'] -= 1
        with self.assertRaisesRegex(ValueError, 'exceeds bufferView'):
            accessor(gl, bytes(32), 0, 'VEC2')
