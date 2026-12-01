"""Check source identities in the two reviewed sidecars, independently of the exporter."""
import json
import os
from pathlib import Path
import struct
import unittest

ROOT = Path(__file__).resolve().parents[1]


def sample(track):
    return json.loads((ROOT / 'docs/track-export/collision' / track / 'collision.json').read_text())


class CollisionEvidenceTest(unittest.TestCase):
    def test_carpet_keeps_distinct_properties_in_one_material_batch(self):
        rows = {r['node'][0]: r for r in sample('castle_I02')['ranges']}
        slippery, plain = rows[165], rows[171]
        self.assertEqual((slippery['texture'], plain['texture']), ('road_01s_j', 'road_01s_j'))
        self.assertEqual([(r['mesh'], r['firstIndex'], r['indexCount']) for r in (slippery, plain)],
                         [(19, 0, 6), (19, 6, 24)])
        self.assertEqual(slippery['road'][0]['attributes'], [{'name': 'surface', 'value': 'DF0.3'}])
        self.assertEqual(plain['road'][0]['attributes'], [])
        self.assertEqual(rows[163]['road'], [])

    def test_proxy_belongs_to_movable_and_empty_train_has_no_shape(self):
        factory = sample('factory_R01')
        proxy, = [r for r in factory['ranges'] if r['node'][0] == 4592]
        self.assertEqual((proxy['movableId'], proxy['mesh'], proxy['firstIndex'], proxy['indexCount']),
                         (4573, 52, 24, 192))
        castle = sample('castle_I02')
        objs = {o['source'][0]: o for o in castle['movables']}
        self.assertEqual(objs[810]['declaredTypes'], ['event'])
        self.assertEqual(objs[798]['declaredTypes'], ['obstacle'])
        self.assertEqual(objs[798]['child']['children'], [])
        self.assertFalse(any(r['movableId'] == 798 for r in castle['ranges']))

    @unittest.skipUnless(os.environ.get('GF3044_UNPACKED'), 'requires extracted client data')
    def test_raw_object_headers_and_texture_tree(self):
        unpacked = Path(os.environ['GF3044_UNPACKED'])
        stamps = {'ReTriStrip': 0x14fc03f8, 'ReTriList': 0x10d40382, 'ReToonRigid': 0x192a0446}
        for track in ('factory_R01', 'castle_I02'):
            wire = (unpacked / ('track_' + track) / 'track.1s').read_bytes()
            def check(span, stamp):
                object_id, offset, size = span
                self.assertGreaterEqual(size, 8)
                self.assertLessEqual(offset + size, len(wire))
                self.assertEqual(struct.unpack_from('<HIH', wire, offset), (0x47aa, stamp, object_id))
            data = sample(track)
            for row in data['ranges']:
                check(row['node'], stamps[row['class']])
                if row['textureObject']:
                    check(row['textureObject'], 0x1a790496)
            for obj in data['movables']:
                check(obj['source'], 0x2e6105e0)
            if track == 'castle_I02':
                # Exact suffix of texture Object47 #166. Typed27 #128 stores the
                # road child with one surface attribute and no children.
                def string(value):
                    return struct.pack('<I', len(value)) + value.encode('utf-16le')
                suffix = (struct.pack('<HH', 0x27aa, 128) + string('property') + string('') +
                          struct.pack('<II', 0, 1) + string('road') + string('') + struct.pack('<I', 1) +
                          string('surface') + string('DF0.3') + struct.pack('<I', 0))
                self.assertTrue(wire[0x41e19:0x41e19+168].endswith(suffix))
