"""Synthetic tests; set GF3044_UNPACKED to include real scene/AI trace cross-checks."""
import math
import os
from pathlib import Path
import runpy
import struct
import unittest
import zlib

api = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/gf3044/ai_path.py'))
decode, gate_laps, bridge_spans = (api[k] for k in ('decode_kap', 'gate_laps', 'bridge_spans'))
AiPath = api['AiPath']


def kr(body):
    key = 0x5555AAAA
    table = b''.join(struct.pack('<I', ((key ^ 0x8473FBC1) - i * 0x7B8C043F) % 2**32) for i in range(16))
    saved = bytes(v ^ table[i % 64] for i, v in enumerate(zlib.compress(body)))
    return struct.pack('<IBBIII', 14 + len(saved), 0x53, 3, zlib.adler32(body, 0), key, len(body)) + saved


def body(pts=((1, 2, 3), (4, 5, 6)), markers=(1,)):
    return (struct.pack('<IIBII', 0x1C250480, 0x34D603FC, 2, 0x07460237, len(pts))
            + b''.join(struct.pack('<3f', *p) for p in pts)
            + struct.pack('<I', len(markers)) + b''.join(struct.pack('<H', i) for i in markers))


class AiPathTest(unittest.TestCase):
    def test_registry_map_id_and_web_transform(self):
        p = decode(kr(body()), 'village_R07')
        self.assertEqual(p.points, ((1., 3., -2.), (4., 6., -5.)))
        self.assertEqual((p.laps, p.markers), (2, (1,)))
        with self.assertRaisesRegex(ValueError, 'does not match'):
            decode(kr(body()), 'village_A07')

    def test_reject_corrupt_records_and_container(self):
        for contents in (body(markers=(2,)), body(markers=(1, 1)), body() + b'x',
                         body(pts=((0, 1, 2), (float('nan'), 0, 0)))):
            with self.subTest(contents=contents), self.assertRaises(ValueError):
                decode(kr(contents), 'village_R07')
        valid = kr(body())
        for data in (valid[:-1], valid + b'x', valid[:6] + bytes(4) + valid[10:]):
            with self.assertRaises(ValueError):
                decode(data, 'village_R07')

    def test_only_count_directional_crossings_inside_gate_triangles(self):
        points = ((-1, 0, 0), (3, 0, 0), (3, 0, 8), (-3, 0, 8),
                  (-3, 0, 1), (2, 0, 1), (2, 0, 8), (-3, 0, 8), (-3, 0, 0), (1, 0, 0))
        # The first and last crossings touch the diagonal shared by both triangles.
        path = AiPath('map', 2, points, ())
        gate = dict(positions=[(0,-2,-2), (0,2,-2), (0,-2,2), (0,2,2)],
                    gates=[(0,1,3), (0,3,2)], frames=[{'forward': (1,0,0)}])
        laps = gate_laps(path, gate)
        self.assertEqual(len(laps), 2)
        self.assertEqual(laps[0]['points'][0], (0,0,0))
        self.assertEqual(laps[0]['points'][-1], (0,0,1))
        self.assertEqual(laps[0]['seamGap'], 1)
        self.assertEqual(laps[0]['endSample'], laps[1]['startSample'])
        self.assertEqual(gate_laps(path, gate, reverse=True), [])

    def test_bridge_is_source_span_not_a_chord_or_centerline_snap(self):
        frame = dict(position=(0,0,0), forward=(1,0,0), up=(0,1,0))
        nxt = {**frame, 'position': (8,0,0)}
        path = AiPath('map', 2, ((-1,0,1),(1,0,1),(4,0,2),(7,0,1),(9,0,1)), ())
        limits = dict(lateral=2, height=1, max_step=4, max_length=20)
        span, = bridge_spans(path, frame, nxt, **limits)
        self.assertEqual(span['points'], ((0,0,1), (1,0,1), (4,0,2), (7,0,1), (8,0,1)))
        self.assertEqual(span['entryGap'], 1)
        self.assertEqual(bridge_spans(path, nxt, frame, **limits), [])
        for key, value in [('max_step', 2), ('max_length', 8), ('lateral', .5)]:
            self.assertEqual(bridge_spans(path, frame, nxt, **{**limits, key:value}), [])
        other_deck = AiPath('map', 2, tuple((x,10,z) for x,y,z in path.points), ())
        self.assertEqual(bridge_spans(other_deck, frame, nxt, **limits), [])

    @unittest.skipUnless(os.environ.get('GF3044_UNPACKED'), 'requires local extracted client data')
    def test_recorded_laps_cross_real_course_start(self):
        root = Path(os.environ['GF3044_UNPACKED'])
        scripts = Path(__file__).resolve().parents[1] / 'scripts/gf3044'
        parse = runpy.run_path(str(scripts / 'kt_s1_parse.py'))['parse_auto']
        metadata = runpy.run_path(str(scripts / 'track_data.py'))['metadata']
        for map_id, folder, file_no, lengths in (
                ('beach_R01', 'beach_R01', 5, [4235.8, 4313.6]),
                ('village_R07', 'village_A07', 5, [4381.2, 4355.2])):
            with self.subTest(map_id=map_id):
                path = decode((root/'track_common/aiPath'/f'{map_id}_{file_no}.kap').read_bytes(), map_id)
                meta = metadata(parse((root/f'track_{folder}'/'track.1s').read_bytes())[0]['value'])
                section = {a['name']: a['value'] for a in meta['course']['children'][0]['attributes']}
                road, = (r for r in meta['roads'] if (r['objName'], r['name']) == (section['name'], section['start']))
                self.assertLess(math.dist(path.points[0], road['frames'][0]['position']), 2.)
                laps = gate_laps(path, road)
                self.assertEqual(len(laps), path.laps)
                self.assertEqual([round(l['length'], 1) for l in laps], lengths)


if __name__ == '__main__':
    unittest.main()
