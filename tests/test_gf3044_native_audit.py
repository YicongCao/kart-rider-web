"""Read-only RHO5 and scene audit regressions using synthetic inputs."""
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import patch

from test_gf3044_parser import node, obj

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/gf3044'))
import rho5_unpack
from audit_native_tracks import audit_scene


class NativeSourceAuditTest(unittest.TestCase):
    def test_archive_table_cannot_pad_a_truncated_record(self):
        path = 'entry.txt'.encode('utf-16le')
        row_prefix = struct.pack('<I', len(path) // 2) + path
        with (
            patch.object(rho5_unpack, 'read_header', return_value=(1, 0)),
            patch.object(rho5_unpack, 'uk', side_effect=lambda data, _key: data),
        ):
            with self.assertRaisesRegex(ValueError, 'truncated RHO5 directory entry'):
                rho5_unpack.read_table(row_prefix + bytes(19), 'fixture.rho5')
            rows = rho5_unpack.read_table(row_prefix + bytes(36), 'fixture.rho5')
        self.assertEqual(rows[0]['path'], 'entry.txt')

    def test_sky_requires_strict_eof(self):
        data = obj(0x0E07033C, 0, node('test sky'))
        self.assertEqual(audit_scene(data, main=False), {'objectCount': 1})
        with self.assertRaisesRegex(ValueError, '1 trailing bytes'):
            audit_scene(data + b'\0', main=False)
