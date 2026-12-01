"""Synthetic Object47 streams; no client installation or extracted files required."""
import runpy
import struct
import unittest
from pathlib import Path

PARSER = Path(__file__).resolve().parents[1] / 'scripts/gf3044/kt_s1_parse.py'
parse = runpy.run_path(str(PARSER))['parse_auto']


def pack(fmt, *values):
    return struct.pack('<' + fmt, *values)


def text(s):
    raw = s.encode('utf-16le')
    return pack('I', len(raw) // 2) + raw


def obj(stamp, id_, payload):
    return pack('HIH', 0x47AA, stamp, id_) + payload


def ref(id_):
    return pack('HH', 0x47BB, id_)


def node(name, children=(), position=(0., 0., 0.)):
    return (text(name) + pack('I', len(children)) + b''.join(children)
            + pack('15f', 1, 0, 0, 0, 1, 0, 0, 0, 1, *position, 1, 1, 1)
            + bytes(24 + 1 + 4 + 24 + 4) + b'\1' + bytes(11 + 1))


def track(scene, objects=()):
    return obj(0x28F90598, 0, text('track') + scene + pack('I', len(objects)) + b''.join(objects))


class TrackParserTest(unittest.TestCase):
    def test_movable_owns_child_and_ordinal_not_sibling(self):
        scene = obj(0x0E07033C, 1, node('scene'))
        child = obj(0x0E07033C, 3, node('#mo_Dummy03'))
        prefix = text('mo_dummy03') + b'\0' + bytes(60)
        first = obj(0x2E6105E0, 2, prefix + child + pack('I', 1))
        second = obj(0x2E6105E0, 4, prefix + ref(3) + pack('I', 2))
        final = obj(0x1953044C, 5, text('track') + b'\0')
        root, graph = parse(track(scene, [first, second, final]))
        a, b, c = root['value']['trackObjects']
        self.assertEqual((a['instanceOrdinal'], b['instanceOrdinal']), (1, 2))
        self.assertEqual(a['child']['value']['name'], '#mo_Dummy03')
        self.assertIs(b['child']['value'], graph.objects[3])
        self.assertEqual(c['kind'], 'TrackObject')
        with self.assertRaises(EOFError):
            parse(track(scene, [first])[:-1])

    def test_camera_pairs_preserve_parent_transform_and_next_sibling(self):
        ctrl = obj(0x31AD0642, 3, text('group'))
        pairs = (pack('BfB', 1, 0.5, 1) + ctrl + pack('fB', 2.5, 0)
                 + pack('fB', 3.5, 1) + ref(3))
        cam = obj(0x0CF20300, 2, node('cam') + pairs)
        sibling = obj(0x0E07033C, 4, node('sibling'))
        scene = obj(0x0E07033C, 1, node('scene', [cam, sibling], (2., 3., 5.)))
        root, graph = parse(track(scene))
        parent = root['value']['scene']['value']
        self.assertEqual(parent['position'], (2., 3., 5.))
        self.assertEqual([c['value']['name'] for c in parent['children']], ['cam', 'sibling'])
        params = graph.objects[2]['camera']['parameters']
        self.assertEqual([kv['value'] for kv in params], [0.5, 2.5, 3.5])
        self.assertIsNone(params[1]['controller'])
        self.assertIs(params[0]['controller']['value'], params[2]['controller']['value'])

    def test_invalid_controller_does_not_resynchronize_at_valid_marker(self):
        later = obj(0x0E07033C, 4, node('not-a-recovery-marker'))
        cam = obj(0x0CF20300, 2, node('cam') + pack('BfBH', 0, 3., 1, 0xCAFE) + later)
        with self.assertRaisesRegex(ValueError, '0xcafe'):
            parse(track(cam))

    def test_morph_targets_read_positions_and_shared_weight_curve(self):
        def stream(extra_channels):
            target = pack('HB3f', 1, 1, 2., 4., 6.) + extra_channels
            keys = pack('HHIIIf', 0x27AA, 10, 1, 1, 60, 0.5)
            keys_ref = pack('HH', 0x27BB, 10)
            payload = (bytes(32) + pack('HHI', 0x27AA, 9, 2)
                       + target + keys + target + keys_ref)
            morph = obj(0x30E9063B, 2, payload)
            # First of the eleven optional node slots, followed by ten absent
            # slots and the absent additional property flag.
            scene = obj(0x0E07033C, 1, node('scene')[:-12] + b'\1' + morph + bytes(11))
            return track(scene)

        _, graph = parse(stream(bytes(3)))
        a, b = graph.objects[2]['targets']['value']
        self.assertEqual(a['positions'], [(2., 4., 6.)])
        self.assertEqual(a['weights']['value']['records'], [pack('If', 60, 0.5)])
        self.assertIs(a['weights']['value'], b['weights']['value'])
        with self.assertRaisesRegex(ValueError, 'target 0 .*unsupported channels 000100 @'):
            parse(stream(b'\0\1\0'))

    def test_trailing_track_bytes_not_silently_ignored(self):
        data = track(obj(0x0E07033C, 1, node('scene')))
        with self.assertRaisesRegex(ValueError, 'trailing data'):
            parse(data + b'\0')


if __name__ == '__main__':
    unittest.main()
