"""GF3044 authored road surface -> native mode evidence."""
import json
from pathlib import Path
import sys
import unittest


PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / 'scripts/gf3044'))
from surface_mode_evidence import (
    EVIDENCE,
    MODE_BY_SURFACE,
    SAMPLES,
    build_evidence,
    default_work_root,
    format_evidence,
    surface_effect,
)


class SurfaceModeMappingTest(unittest.TestCase):
    def test_only_dirt_and_slip_set_nonzero_modes(self):
        self.assertEqual(MODE_BY_SURFACE, {'dirt': 1, 'slip': 2})
        self.assertEqual(surface_effect(None), {'kind': 'default', 'directModeWrite': 0})
        self.assertEqual(surface_effect(''), {'kind': 'default', 'directModeWrite': 0})
        self.assertEqual(surface_effect('dirt'), {'kind': 'mode', 'mode': 1})
        self.assertEqual(surface_effect('slip'), {'kind': 'mode', 'mode': 2})

    def test_events_and_unknown_tokens_are_not_guessed_as_modes(self):
        self.assertEqual(surface_effect('점프'), {'kind': 'event', 'event': 'jump'})
        self.assertEqual(surface_effect('pit'), {'kind': 'event', 'event': 'pit'})
        self.assertEqual(surface_effect('bcharge'), {'kind': 'event', 'event': 'bcharge'})
        for token in ('BS1.0', 'BS2.0', 'rail', '리셋', 'DF2.0'):
            with self.subTest(token=token):
                self.assertEqual(
                    surface_effect(token),
                    {'kind': 'fallthrough', 'directModeWrite': 0},
                )


class SurfaceModeEvidenceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = json.loads(EVIDENCE.read_text(encoding='utf-8'))
        cls.cases = {case['name']: case for case in cls.document['cases']}

    def test_native_contract_and_asset_hashes_are_pinned(self):
        contract = self.document['nativeContract']
        self.assertEqual(
            contract['dumpSha256'],
            '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f',
        )
        self.assertEqual(contract['modeBySurface'], {'dirt': 1, 'slip': 2})
        self.assertEqual(contract['materialReader'], '0x969c20')
        self.assertEqual(contract['forceModeIndex'], '0xa39040: this+0xc98 + this+0x1d0*0x58')
        self.assertEqual(
            self.document['assetHashes']['village_R14']['sourceSha256'],
            'af69e382a4b595161e74eed4562c3f635fedf5761c5665a4517bebb0524160ca',
        )
        self.assertEqual(
            self.document['assetHashes']['factory_I02']['sourceSha256'],
            '48c55810f234d18d4cd12104f514e2a4c34b1c004a9f13983266882bb1e4d01e',
        )
        for asset in self.document['assetHashes'].values():
            for key in ('sourceSha256', 'gltfSha256', 'bufferSha256'):
                self.assertEqual(len(asset[key]), 64)

    def test_base_road_has_no_surface_token_and_is_ground(self):
        case = self.cases['village_base']
        self.assertEqual(case['sourceRange']['mesh'], 41)
        self.assertEqual(case['sourceRange']['path'][-1], 'RoadObj01@s0')
        self.assertEqual(case['sourceRange']['texture'], 'cement02_01')
        self.assertEqual(case['sourceRange']['road'][0]['attributes'], [])
        self.assertIsNone(case['sourceRange']['surface'])
        self.assertEqual(case['sourceRange']['effect'], {'kind': 'default', 'directModeWrite': 0})
        self.assertEqual(case['triangle']['indices'], [6, 7, 8])
        self.assertGreater(case['triangle']['worldNormal'][1], 0.999999)
        self.assertAlmostEqual(
            case['triangle']['worldCentroid'][0],
            460.6573893229167,
            places=6,
        )

    def test_factory_slip_face_is_ground_and_maps_to_mode_two(self):
        case = self.cases['factory_slip']
        self.assertEqual(case['sourceRange']['mesh'], 28)
        self.assertEqual(case['sourceRange']['firstIndex'], 12)
        self.assertEqual(case['sourceRange']['indexCount'], 63)
        self.assertEqual(case['sourceRange']['path'][-1], '미끄러운길@s0')
        self.assertEqual(case['sourceRange']['texture'], 'fa_m_n_road')
        self.assertEqual(case['sourceRange']['propertyId'], 207)
        self.assertEqual(case['sourceRange']['surface'], 'slip')
        self.assertEqual(case['sourceRange']['effect'], {'kind': 'mode', 'mode': 2})
        self.assertEqual(case['triangle']['indices'], [13, 14, 15])
        self.assertGreater(case['triangle']['worldNormal'][1], 0.999999)
        self.assertAlmostEqual(case['triangle']['worldCentroid'][1], 56.486091613769446)

    def test_bcharge_is_kept_as_a_non_mode_control(self):
        case = self.cases['village_bcharge_control']
        self.assertEqual(case['sourceRange']['surface'], 'bcharge')
        self.assertEqual(case['sourceRange']['effect'], {'kind': 'event', 'event': 'bcharge'})
        self.assertNotIn('mode', case['sourceRange']['effect'])

    def test_transport_ranges_contain_only_known_nonzero_modes(self):
        self.assertEqual(self.document['modeRanges']['village_R14'], [])
        ranges = self.document['modeRanges']['factory_I02']
        self.assertEqual(
            ranges,
            [
                {'mesh': 28, 'firstIndex': 6, 'indexCount': 6, 'surface': 'slip', 'mode': 2},
                {'mesh': 28, 'firstIndex': 12, 'indexCount': 63, 'surface': 'slip', 'mode': 2},
                {'mesh': 28, 'firstIndex': 75, 'indexCount': 12, 'surface': 'slip', 'mode': 2},
                {'mesh': 91, 'firstIndex': 0, 'indexCount': 12, 'surface': 'slip', 'mode': 2},
            ],
        )
        self.assertEqual(
            self.document['observedSurfaceTokens']['village_R14'],
            {'bcharge': 3, '리셋': 1},
        )
        self.assertEqual(
            self.document['observedSurfaceTokens']['factory_I02'],
            {'DF2.0': 1, 'slip': 4, '리셋': 4},
        )

    def test_checked_in_evidence_rebuilds_from_source_assets(self):
        try:
            work_root = default_work_root()
        except FileNotFoundError as error:
            self.skipTest(str(error))
        missing = [case['source'] for case in SAMPLES if not (work_root / case['source']).is_file()]
        if missing:
            self.skipTest(f'missing source cache: {missing[0]}')
        self.assertEqual(format_evidence(build_evidence(work_root)), EVIDENCE.read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()
