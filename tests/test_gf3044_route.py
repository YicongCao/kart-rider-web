"""Route selection and spawn placement, with synthetic ToRoad and TrackObject data."""
import json
import math
import runpy
import struct
from tempfile import TemporaryDirectory
import unittest
from pathlib import Path

api = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/gf3044/route.py'))
build_route = api['build_route']


def surface_file(directory, half=100, road_ranges=True):
    # Blob is Z-up just like scene.py output; RoadSurface must rotate it once.
    pos = struct.pack('<12f', -half,-half,0, half,-half,0, half,half,0, -half,half,0)
    blob = pos + struct.pack('<6H', 0,1,2, 0,2,3)
    root = Path(directory)
    (root/'track.bin').write_bytes(blob)
    data = dict(asset={'generator':'GF3044 static scene'}, buffers=[{'uri':'track.bin'}],
        bufferViews=[{'byteOffset':0},{'byteOffset':len(pos)}],
        accessors=[{'bufferView':0,'count':4},{'bufferView':1,'count':6,'componentType':5123}],
        meshes=[dict(primitives=[{'attributes':{'POSITION':0},'indices':1}],
                      extras={'roadRanges':[[0,6]] if road_ranges else []})])
    path = root/'track.gltf'; path.write_text(json.dumps(data))
    return path


def road(obj, *points, name='', cyclic=False):
    frames = []
    for i, p in enumerate(points):
        a, b = (p, points[i + 1]) if i + 1 < len(points) else (points[i - 1], p)
        d = [y-x for x, y in zip(a, b)]
        frames.append(dict(position=p, forward=[v / (math.hypot(*d) or 1) for v in d], up=[0, 1, 0]))
    return dict(objName=obj, name=name, frames=frames, cyclic=cyclic)


def node(kind, *children, **attributes):
    return dict(name=kind, attributes=[dict(name=k, value=v) for k, v in attributes.items()], children=children)


def grid(x, y, z):
    return dict(transform=dict(position=[x, -z, y], basis=[[0, 1, 0], [-1, 0, 0], [0, 0, 1]]))


class RouteTest(unittest.TestCase):
    def test_directed_cycle_ignores_spur_projects_world_grid(self):
        a, b, c, d = (0, 0, 0), (100, 0, 0), (100, 0, 100), (0, 0, 100)
        roads = [road('first', a, b, c), road('spur', b, (200, 0, 42)), road('second', c, d, a)]
        r, audit = build_route(dict(roads=roads, start=grid(43, 7, 0)), 11)
        self.assertEqual(audit['selected']['objects'], ['first', 'second'])
        self.assertEqual((r['length'], r['halfWidth']), (400, 11))
        self.assertEqual(r['points'][0]['p'], [43, 0, 0])
        self.assertEqual(audit['selected']['startGap'], 7)
        self.assertEqual(audit['selected']['startHeadingDot'], 1)
        self.assertEqual(r['points'][0]['s'], 0)
        for i, p in enumerate(r['points']):
            self.assertAlmostEqual(math.hypot(*p['f']), 1, places=4)
            self.assertAlmostEqual(math.hypot(*p['u']), 1, places=4)
            self.assertLess(p['s'], r['length'])
            self.assertGreaterEqual(p['curvature'], 0)
            if i:
                self.assertGreater(p['s'], r['points'][i-1]['s'])

    def test_no_reversing_open_fragments_or_teleporting_to_start(self):
        a, b, c = (0, 0, 0), (100, 0, 0), (100, 0, 100)
        for roads in [[], [road('one', a, b, c, cyclic=True)], [road('one', a, b), road('wrong', a, c, b)]]:
            r, audit = build_route({'roads': roads}, 9)
            self.assertEqual((r, audit['status']), ({}, 'no_closed_route'))

    def test_explicit_course_selects_main_branch_not_unrelated_loop(self):
        a, b, c, d = (0, 0, 0), (100, 0, 0), (100, 0, 100), (0, 0, 100)
        roads = [road('entry', a, b, name='gateA'), road('main', b, c, name='mid'),
                 road('short', b, d, name='short'), road('back', c, d, a, name='end'),
                 road('noise', a, b, (300, 0, 300), a)]
        def section(obj, label):
            return node('road', name=obj, start=label, end=label)
        course = node('course', section('entry', 'gateA'), node('branch', node('course', section('main', 'mid')),
                      node('course', section('short', 'short'))), section('back', 'end'))
        r, audit = build_route(dict(roads=roads, course=course, start=grid(0, 2, 25)), 10)
        self.assertEqual(audit['selected']['objects'], ['entry', 'main', 'back'])
        self.assertEqual(audit['branches'], [{'count': 2, 'selected': 0}])
        self.assertEqual(r['length'], 400)
        self.assertEqual(r['points'][0]['p'], [0, 0, 25])

    def test_reverse_only_when_course_says_so(self):
        a, b, c, d = (0, 0, 0), (100, 0, 0), (100, 0, 100), (0, 0, 100)
        r, audit = build_route(dict(roads=[road('a', a, b, c, name='a'), road('b', a, d, c, name='b')],
            course=node('course', node('road', name='a', start='a', end='a'),
                        node('road', name='b', start='b', end='b', reverse='true'))), 10)
        self.assertTrue(audit['selected']['sections'][1]['reverse'])
        self.assertEqual(r['length'], 400)
        self.assertEqual(r['points'][0]['f'], [1, 0, 0])

    def test_declared_course_must_not_bridge_missing_geometry_or_swallow_final(self):
        roads = [road('p', (0, 0, 0), (500, 0, 50), (600, 0, 300), name='start')]
        for attrs, status in [({}, 'unsupported_course_gap'), ({'final': 'finish'}, 'separate_finish')]:
            r, audit = build_route(dict(roads=roads, course=node('course', node('road', name='p',
                                   start='start', end='end', **attrs))), 12)
            self.assertEqual(r, {})
            self.assertEqual(audit['status'], status)

    def test_short_missing_turn_requires_confirmed_road_surface_throughout(self):
        end = {'position':(0,0,0), 'up':(0,1,0), 'forward':(1,0,0)}
        start = dict(end, position=(15,0,15), forward=(0,0,1))
        with TemporaryDirectory() as root:
            surface = api['RoadSurface'](surface_file(root))
            patch, info = api['supported_turn'](end, start, surface)
            self.assertGreater(len(patch), 20)
            self.assertEqual(info['maxHeightError'], 0)
            self.assertGreater(patch[0]['position'][0], patch[0]['position'][2])
        with TemporaryDirectory() as root:
            surface = api['RoadSurface'](surface_file(root, half=10))
            self.assertIsNone(api['supported_turn'](end,start,surface))

    def test_witnessed_kap_lap_keeps_gate_and_rejects_jump_or_missing_surface(self):
        pts = [(8,1,4),(18,1,4),(18,1,14),(8,1,14),(8,1,4)]
        lap = dict(points=pts,startSample=3.2,endSample=53.7)
        with TemporaryDirectory() as root:
            path = surface_file(root); build = api['build_kap_route']
            r, audit = build(lap, 10, scene_gltf=path)
            self.assertEqual(r['points'][0]['p'], list(pts[0]))
            self.assertEqual(audit['seamGap'], 0)
            for bad in ([*pts[:2],(100,1,5),*pts[2:]], [*pts[:-1],(8,1,10)]):
                r, audit = build(dict(lap,points=bad),10,scene_gltf=path)
                self.assertFalse(r)
                self.assertEqual(audit['status'],'unsupported_kap_step_or_seam')
        with TemporaryDirectory() as root:
            r, audit = api['build_kap_route'](lap,10,scene_gltf=surface_file(root,road_ranges=False))
            self.assertFalse(r)
            self.assertEqual(audit['status'],'unsupported_kap_surface')

    def test_stock_basis_ambiguity_and_missing_start_are_recorded(self):
        points = [(0, 0, 0), (100, 0, 0), (0, 0, 100), (0, 0, 0)]
        r, audit = build_route(dict(roads=[road('main', *points, name='start'),
            road('alternative', *[(x+4,y,z) for x,y,z in points])]), 10)
        self.assertTrue(r)
        self.assertTrue(audit['ambiguous'])
        self.assertEqual(audit['selected']['startSource'], 'ToRoad.start')
        self.assertEqual(audit['selected']['objects'], ['main'])


if __name__ == '__main__':
    unittest.main()
