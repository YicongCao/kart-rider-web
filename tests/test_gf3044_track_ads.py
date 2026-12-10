"""PPL campaign selection and legacy billboard material patching."""
import json
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
import unittest

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / 'scripts/gf3044'))
import track_ads


def text(value):
    data = value.encode('utf-16-le')
    return struct.pack('<I', len(value)) + data


def bml(tag, attrs=None, children=()):
    attrs = attrs or {}
    return (text(tag) + text('') + struct.pack('<I', len(attrs))
            + b''.join(text(key) + text(value) for key, value in attrs.items())
            + struct.pack('<I', len(children)) + b''.join(children))


class TrackAdsTest(unittest.TestCase):
    def test_ppl_selects_active_ingame_campaign(self):
        root = bml('pplGeneral', children=(
            bml('pplGroup', {'groupName': 'ingame'}, (
                bml('ppl', {'enable': 'true', 'pplTitle': 'old', 'folderName': 'old',
                            'weight': '25', 'eventCode': '0'}),
                bml('ppl', {'enable': 'true', 'pplTitle': 'current', 'folderName': 'current',
                            'weight': '100', 'eventCode': '0'}),
                bml('ppl', {'enable': 'false', 'pplTitle': 'disabled', 'folderName': 'disabled',
                            'weight': '999', 'eventCode': '0'}),
            )),
        ))
        self.assertEqual(track_ads.selected_ingame(track_ads.parse_ppl(root)),
                         ('current', 'current'))

    def test_ppl_rejects_ambiguous_active_campaign(self):
        root = bml('pplGeneral', children=(
            bml('pplGroup', {'groupName': 'ingame'}, (
                bml('ppl', {'enable': 'true', 'folderName': 'one', 'weight': '100'}),
                bml('ppl', {'enable': 'true', 'folderName': 'two', 'weight': '100'}),
            )),
        ))
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            track_ads.selected_ingame(track_ads.parse_ppl(root))

    def test_patch_adds_textures_without_changing_material_flags(self):
        with TemporaryDirectory() as stage:
            stage = Path(stage)
            materials = []
            for index, name in enumerate(track_ads.AD_MATERIALS):
                material = {
                    'name': name,
                    'doubleSided': True,
                    'extensions': {'KHR_materials_unlit': {}},
                    'pbrMetallicRoughness': {
                        'metallicFactor': 0.0,
                        'roughnessFactor': 1.0,
                        'baseColorFactor': [0.7, 0.7, 0.7, 1.0],
                    },
                }
                if index == 0:
                    material['alphaMode'] = 'MASK'
                    material['alphaCutoff'] = 0.5
                materials.append(material)
            path = stage / 'track.gltf'
            path.write_text(json.dumps({'asset': {'version': '2.0'}, 'materials': materials}))

            track_ads.patch_gltf(path)
            first = path.read_bytes()
            gltf = json.loads(first)
            self.assertEqual(len(gltf['images']), len(track_ads.AD_MATERIALS))
            self.assertEqual(len(gltf['textures']), len(track_ads.AD_MATERIALS))
            for material, name in zip(gltf['materials'], track_ads.AD_MATERIALS):
                pbr = material['pbrMetallicRoughness']
                texture = gltf['textures'][pbr['baseColorTexture']['index']]
                self.assertEqual(gltf['images'][texture['source']]['uri'],
                                 f'track_textures/{name}.png')
                self.assertEqual(pbr['baseColorFactor'], [1, 1, 1, 1])
                self.assertTrue(material['doubleSided'])
                self.assertEqual(material['extensions'], {'KHR_materials_unlit': {}})
                sampler = gltf['samplers'][texture['sampler']]
                self.assertEqual(sampler['wrapT'], 33071)
                self.assertEqual(sampler['wrapS'], 10497 if name.startswith('ad_fence_') else 33071)
            self.assertEqual(gltf['materials'][0]['alphaMode'], 'MASK')
            self.assertEqual(gltf['materials'][0]['alphaCutoff'], 0.5)

            track_ads.patch_gltf(path)
            self.assertEqual(path.read_bytes(), first)


if __name__ == '__main__':
    unittest.main()
