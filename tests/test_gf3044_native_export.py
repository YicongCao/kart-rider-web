"""Run the local export CLI against generated archives containing an authored oval."""
from base64 import b64decode
from contextlib import ExitStack
from hashlib import md5
from io import BytesIO
import json
from math import cos, sin, tau
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zlib

from PIL import Image
from test_gf3044_parser import node, obj, pack, text, track

PROJECT = Path(__file__).resolve().parents[1]
SCRIPTS = PROJECT / 'scripts/gf3044'
sys.path.insert(0, str(SCRIPTS))
import export_collision
import export_native_tracks as exporter
from export_tracks import dump, publish_one, scene_job, scene_signature
import rho5_unpack as rho5
import rho_extract as rho
from route import RoadSurface

# One locally generated 20 ms silent Ogg FLAC stream.
SILENCE = b64decode(
    'T2dnUwACAAAAAAAAAAABAAAAAAAAANqeYHYBM39GTEFDAQAAAWZMYUMAAAAiEAAQAAAADQAADQrEQPAAAANytSO6L0Q+s'
    'IuEhLoiI0mWaE9nZ1MAAAAAAAAAAAAAAQAAAAEAAAByZf6LASyEAAAoIAAAAHJlZmVyZW5jZSBsaWJGTEFDIDEuNS4wIDIw'
    'MjUwMjExAAAAAE9nZ1MABHIDAAAAAAAAAQAAAAIAAACKS/BOAQ3/+HkIAANxDgAAAAHg'
)
RESET_RANGE = {'first': 192, 'count': 3, 'kind': 'reset', 'node': 6, 'source': 'road:20'}


def bml(tag, attrs=None, children=()):
    attrs = attrs or {}
    return (text(tag) + text('') + pack('I', len(attrs))
            + b''.join(text(name) + text(val) for name, val in attrs.items())
            + pack('I', len(children)) + b''.join(children))


def rho5_encrypt(data, key):
    stream = rho5.Dk(key)
    result = bytearray()
    for offset in range(0, len(data), 4):
        word = data[offset:offset + 4]
        encoded = (int.from_bytes(word, 'little') + stream.next_word()) & rho5.M32
        result.extend(encoded.to_bytes(4, 'little')[:len(word)])
    return result


def rho5_fixture(path, files):
    name = path.name
    header_offset, table_offset = rho5.ok(name)
    entries, payloads = bytearray(), bytearray()
    for member, data in files.items():
        stored = zlib.compress(data)
        entries.extend(text(member) + pack('5I', 0, 1, len(payloads) // 1024, len(data), len(stored))
                       + md5(data).digest())
        payloads.extend(stored)
        payloads.extend(bytes(-len(payloads) % 1024))
    region_key = rho5.RU['CN']
    header = pack('IBI', 2 + len(files), 2, len(files))
    output = bytearray(table_offset)
    output[header_offset:header_offset + len(header)] = rho5_encrypt(header, rho5.ak(name, region_key))
    output.extend(rho5_encrypt(entries, rho5.ck(name, region_key)))
    output.extend(bytes(-len(output) % 1024))
    path.write_bytes(output + payloads)


def rho_encrypt(data, key):
    result = bytearray()
    total = 0
    for offset in range(0, len(data), 4):
        word = rho.u32(data, offset)
        result.extend(pack('I', word ^ rho.get_vector(key) ^ total))
        total = (total + word) & rho.M32
        key = (key + 1) & rho.M32
    return result


def audio_fixture(path):
    files = ('other', 'shape_loop')
    folder = pack('ii', 0, len(files)) + b''.join(
        (name + '\0').encode('utf-16le') + b'ogg\0' + pack('iIi', 0, index, len(SILENCE))
        for index, name in enumerate(files))
    blocks = [(0xFFFFFFFF, folder), *((index, SILENCE) for index in range(len(files)))]
    key = rho.rho_key(path.stem)
    info = bytearray(128)
    info[8:16] = pack('II', len(blocks), key)
    info[28:32] = pack('I', 0xFC1F9778)
    info[:4] = pack('I', rho.adler32(info[4:]))
    output = bytearray(256)
    label = 'Rh layer spec 1.1'.encode('utf-16le')
    output[:len(label)] = label
    output[128:256] = rho_encrypt(info, key)
    offset = (256 + 32 * len(blocks) + 255) // 256
    for number, (index, payload) in enumerate(blocks):
        block = pack('IIiiIIII', index, offset + number, len(payload), len(payload), 0, 0, 0, 0)
        output.extend(rho_encrypt(block, number))
    output.extend(bytes(-len(output) % 256))
    for _, payload in blocks:
        output.extend(payload + bytes(-len(payload) % 256))
    path.write_bytes(output)


def png(color):
    result = BytesIO()
    Image.new('RGB', (32, 32), color).save(result, format='PNG')
    return result.getvalue()


def mesh(name, texture, positions, indices, *, node_id=1, road=None):
    typed_id = 3 * node_id
    road_property = b'\0'
    if road is not None:
        road_property = (pack('BHH', 1, 0x27AA, typed_id + 2)
                         + bml('properties', children=(bml('road', road),)))
    texture_slot = obj(0x1A790496, node_id + 1, pack('IBHH', 0, 1, 0x27AA, typed_id)
                       + text(texture) + bytes(6 * 4 + 5 + 4 + 1) + road_property)
    vertex_data = (
        pack('HB', len(positions), 1) + b''.join(pack('3f', *p) for p in positions)
        + pack('B3f', 1, 0, 0, 1)
        + pack('3f', 0, 0, 1) * (len(positions) - 1)
        + pack('BH', 0, 1) + pack('2f', 0.5, 0.5) * len(positions) + b'\0'
        + pack('H', len(indices)) + pack(f'{len(indices)}H', *indices)
    )
    return obj(0x10D40382, node_id, node(name)[:-12] + b'\1' + texture_slot + bytes(11)
               + pack('fHH', 0, 0x27AA, typed_id + 1) + vertex_data)


def original_course(separate_finish=False, *, include_reset=False, include_bridge=False):
    angles = [index * tau / 32 for index in range(32)]
    positions = [(radius * cos(angle), radius * sin(angle), 0)
                 for angle in angles for radius in (56, 24)]
    indices = []
    for index in range(len(angles)):
        outer = 2 * index
        outer_next = 2 * ((index + 1) % len(angles))
        indices.extend((outer, outer_next, outer + 1, outer + 1, outer_next, outer_next + 1))
    frames = b''.join(pack('9f', 40 * cos(a), 40 * sin(a), 0, -sin(a), cos(a), 0, 0, 0, 1)
                      for a in [*angles, 0])
    gate = pack('I9fI3H', 3, 24, 0, 0, 56, 0, 0, 40, 1, 0, 1, 0, 1, 2)
    road = obj(0x07DE0249, 3, text('RoadOval') + pack('BBI', 0, 1, 1) + text('start')
               + gate + text('') + pack('II', 0, len(angles) + 1) + frames)
    minimap = obj(0x1140038E, 4, text('map') + pack('B3f3I', 0, 0, 0, 1, 256, 256, 0))
    bounds = {'name': 'RoadOval', 'start': 'start', 'end': 'start'}
    if separate_finish:
        bounds['final'] = 'detour_finish'
    course = bml('config', children=(bml('course', children=(bml('road', bounds),)),))
    rule = obj(0x1953044C, 5, text('track') + pack('BHH', 1, 0x27AA, 2) + course)
    children = [mesh('RoadOval', 'local road', positions, indices)]
    if include_reset:
        children.append(mesh('ResetEdge', 'local road', ((-53, 0, 0), (-49, -3, 0), (-49, 3, 0)),
                             (0, 1, 2), node_id=6, road={'surface': 'reset'}))
    if include_bridge:
        children.append(mesh('BridgeDeck', 'local deck', ((58, 0, 0), (66, 0, 0), (58, 8, 0), (58, 0, 4)),
                             (0, 1, 2, 0, 3, 1), node_id=9, road={}))
        children.append(mesh('DeckTrim', 'local deck', ((58, 0, 2), (66, 0, 2), (58, 8, 2)),
                             (0, 1, 2), node_id=11))
    scene = children[0] if len(children) == 1 else obj(0x0E07033C, 8, node('scene', children))
    return track(scene, (road, minimap, rule))


class NativeExportTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.archives = self.root / 'archives'
        self.audio = self.root / 'audio'
        self.assets = self.root / 'stage/public/assets'
        self.manifest = self.root / 'stage/docs/track-export/manifest.json'
        self.archives.mkdir()
        self.audio.mkdir()
        self.local = png('green')
        self.sky = png('blue')
        self.localized = png('red')
        audio_fixture(self.audio / 'sound_bgm_shape.rho')
        self.write_archives()

    def write_archives(self, damaged=False, *, include_reset=True, include_bridge=False):
        rows = [
            {'id': 'shape_R01', 'folder': 'shape_Source', 'gameType': 'speed',
             'laps': '2', 'texTheme': 'absent|warm'},
            {'id': 'shape_I02', 'gameType': 'item', 'laps': '3'},
            {'id': 'shape_Old', 'gameType': 'speed', 'laps': '4'},
        ]
        rho5_fixture(self.archives / 'track_00000.rho5', {
            'track/common/track@zz.bml': bml('config', children=tuple(bml('track', r) for r in rows)),
            'track/common/trackLocale@cn.bml': bml('locale', children=tuple(
                bml('track', {'id': row['id'], 'name': f"Local {row['id']}"}) for row in rows)),
        })
        rho5_fixture(self.archives / 'track_00001.rho5', {'track/shape_R01/xt_trackCard.PNG': self.localized})
        contents = {}
        for prefix, separate in (('track_/shape_Source', False), ('track/shape_I02', True)):
            course = original_course(separate, include_reset=include_reset, include_bridge=include_bridge)
            contents.update({
                f'{prefix}/track.1s': course + (b'\0' if damaged and not separate else b''),
                f'{prefix}/skydome.1s': mesh('Sky', 'local sky', ((0, 0, 0), (12, 0, 0), (0, 12, 0)), (0, 1, 2)),
                f'{prefix}/xt_trackCard.png': self.local,
                f'{prefix}/xt_trackThumb.png': self.local,
                f'{prefix}/xt_minimap.png': self.local,
                f'{prefix}/texture/local_road.png': self.local,
                f'{prefix}/texture/local_deck.png': self.local,
            })
        rho5_fixture(self.archives / 'track_00002.rho5', contents)
        rho5_fixture(self.archives / 'track_00003.rho5', {})
        rho5_fixture(self.archives / 'theme_00000.rho5', {
            'theme/warm/texture/local_sky.png': self.sky,
            'theme/common/texture/local_sky.png': self.localized,
            'theme/common/texture/local_road.png': self.localized,
            'theme/common/texture/unused.png': self.localized,
        })

    def cli(self, *ids, assets=None):
        command = [sys.executable, '-B', str(SCRIPTS / 'export_native_tracks.py'),
                   '--archives', str(self.archives), '--sound-data', str(self.audio),
                   '--cache', str(self.root / 'cache'), '--assets', str(assets or self.assets)]
        if ids:
            command.extend(('--ids', *ids))
        return subprocess.run(command, text=True, capture_output=True, timeout=30)

    def test_cli_exports_alias_and_retains_separate_finish_as_assets_only(self):
        result = self.cli('shape_R01', 'shape_I02')
        self.assertEqual(result.returncode, 0, result.stderr)
        index_path = self.assets / 'tracks.json'
        track_dir = self.assets / 'tracks/shape_R01'
        entry, = json.loads(index_path.read_text())
        self.assertEqual((entry['id'], entry['sourceId'], entry['laps']), ('shape_R01', 'shape_Source', 2))
        self.assertEqual(json.loads((track_dir / 'meta.json').read_text()), entry)
        self.assertEqual((track_dir / 'card.png').read_bytes(), self.localized)
        self.assertEqual((track_dir / 'music.ogg').read_bytes(), SILENCE)
        visual_only = self.assets / 'tracks/shape_I02'
        self.assertFalse((visual_only / 'route.json').exists())
        self.assertNotIn('gf3044Collision', exporter.load(visual_only / 'track.gltf').get('extras', {}))
        track_gltf = track_dir / 'track.gltf'
        self.assertEqual(exporter.load(track_gltf)['extras']['gf3044Collision'], {'0': [RESET_RANGE]})
        cached, = (self.root / 'cache/rho5').glob('*/scenes/shape_R01/track.gltf')
        self.assertFalse(track_gltf.samefile(cached))
        self.assertNotIn('gf3044Collision', exporter.load(cached).get('extras', {}))
        surface = RoadSurface(track_dir / 'track.gltf')
        route_points = json.loads((track_dir / 'route.json').read_text())['points']
        self.assertTrue(all(surface.contact(point['p']) is not None for point in route_points))
        for model, color in (('track.gltf', self.local), ('sky.gltf', self.sky)):
            gltf = json.loads((track_dir / model).read_text())
            image, = gltf['images']
            self.assertEqual((track_dir / image['uri']).read_bytes(), color)
        rows = json.loads(self.manifest.read_text())['tracks']
        self.assertEqual(rows['shape_R01']['sceneSource']['path'], 'track_/shape_Source/track.1s')
        self.assertEqual(rows['shape_R01']['musicSource'], 'shape_loop.ogg')
        self.assertEqual(rows['shape_I02']['route']['status'], 'separate_finish')
        self.assertEqual(rows['shape_I02']['status'], 'assets_only')
        self.assertFalse(any((self.root / 'cache').rglob('unused.png')))
        if shutil.which('node'):
            audit = subprocess.run(['node', str(PROJECT / 'scripts/audit-tracks.mjs'), str(self.assets)],
                                   text=True, capture_output=True, timeout=30)
            self.assertEqual(audit.returncode, 0, audit.stdout + audit.stderr)
        published = (index_path, self.manifest, track_gltf, track_dir / 'track.bin', track_dir / 'route.json')
        previous = [path.read_bytes() for path in published]
        repeat = self.cli('shape_I02', 'shape_R01')
        self.assertEqual(repeat.returncode, 0, repeat.stderr)
        self.assertEqual([path.read_bytes() for path in published], previous)

    def test_cli_indexes_only_the_authored_deck_face_within_a_shared_material(self):
        self.write_archives(include_bridge=True)
        result = self.cli('shape_R01')
        self.assertEqual(result.returncode, 0, result.stderr)
        course = self.assets / 'tracks/shape_R01'
        gltf = exporter.load(course / 'track.gltf')
        deck = gltf['meshes'][1]
        primitive, = deck['primitives']
        self.assertEqual(gltf['materials'][primitive['material']]['name'], 'local deck')
        self.assertEqual(gltf['accessors'][primitive['indices']]['count'], 9)
        expected = {'first': 0, 'count': 3, 'kind': 'ground', 'node': 9, 'source': 'road:29'}
        self.assertEqual(gltf['extras']['gf3044Collision'], {'0': [RESET_RANGE], '1': [expected]})

    def test_collision_preserves_other_root_extras_and_omits_an_empty_index(self):
        initial = self.cli('shape_R01')
        self.assertEqual(initial.returncode, 0, initial.stderr)
        target = self.assets / 'tracks/shape_R01/track.gltf'
        cached, = (self.root / 'cache/rho5').glob('*/scenes/shape_R01/track.gltf')
        source = exporter.load(cached)
        source['extras'] = {'fixture': ['original']}
        dump(cached, source)
        previous = cached.read_bytes()
        repeat = self.cli('shape_R01')
        self.assertEqual(repeat.returncode, 0, repeat.stderr)
        self.assertEqual(exporter.load(target)['extras'],
                         {'fixture': ['original'], 'gf3044Collision': {'0': [RESET_RANGE]}})
        self.assertEqual(cached.read_bytes(), previous)

        self.write_archives(include_reset=False)
        empty = self.cli('shape_R01')
        self.assertEqual(empty.returncode, 0, empty.stderr)
        self.assertNotIn('gf3044Collision', exporter.load(target).get('extras', {}))
        self.assertTrue((target.parent / 'route.json').is_file())

    def test_collision_uses_logical_id_exceptions_and_keeps_outputs_on_failed_retry(self):
        reviews = self.root / 'exceptions.json'
        reviewed = {'issue': 'COL-fixture', 'node': 1, 'texture': 'local road',
                    'xz': [-56, -56, 56, 56], 'kind': 'ground'}
        dump(reviews, {'shape_R01': [reviewed]})
        track_dir = self.assets / 'tracks/shape_R01'
        published = [track_dir / name for name in ('track.gltf', 'track.bin', 'route.json')]
        published.append(self.assets / 'tracks.json')
        with ExitStack() as stack, patch.object(export_collision, 'EXCEPTIONS_PATH', reviews):
            inputs = exporter.NativeTrackInputs(self.archives, self.root / 'cache', stack)
            self.assertEqual(exporter.export(inputs, self.assets, self.audio, ['shape_R01']), 0)
            ground = {'first': 0, 'count': 192, 'kind': 'ground', 'node': 1, 'source': 'COL-fixture'}
            self.assertEqual(exporter.load(published[0])['extras']['gf3044Collision'],
                             {'0': [ground, RESET_RANGE]})
            previous = [path.read_bytes() for path in published]
            dump(reviews, {'shape_R01': [{**reviewed, 'texture': 'wrong texture'}]})
            self.assertEqual(exporter.export(inputs, self.assets, self.audio, ['shape_R01']), 1)
        self.assertEqual([path.read_bytes() for path in published], previous)
        row = exporter.load(self.manifest)['tracks']['shape_R01']
        self.assertEqual(row['status'], 'exported')
        self.assertEqual(row['lastFailure']['stage'], 'collision')
        self.assertIn('source changed', row['lastFailure']['reason'])

    def test_failed_playtest_withholds_the_route_and_keeps_original_assets(self):
        initial = self.cli('shape_R01')
        self.assertEqual(initial.returncode, 0, initial.stderr)
        row = exporter.load(self.manifest)['tracks']['shape_R01']
        playtest = {'sceneMd5': row['sceneSource']['md5'], 'status': 'assets_only',
                    'reason': 'Fixture did not pass the rail gate'}
        path = self.root / 'playtest.json'
        dump(path, {'shape_R01': playtest})
        course = self.assets / 'tracks/shape_R01'
        gltf_before = (course / 'track.gltf').read_bytes()
        with ExitStack() as stack, patch.object(exporter, 'PLAYTEST_PATH', path):
            inputs = exporter.NativeTrackInputs(self.archives, self.root / 'cache', stack)
            self.assertEqual(exporter.export(inputs, self.assets, self.audio, ['shape_R01']), 0)
            manifest_bytes = self.manifest.read_bytes()
            self.assertEqual(exporter.export(inputs, self.assets, self.audio, ['shape_R01']), 0)
            self.assertEqual(self.manifest.read_bytes(), manifest_bytes)
        row = exporter.load(self.manifest)['tracks']['shape_R01']
        self.assertEqual(row['status'], 'assets_only')
        self.assertEqual(row['playtest'], playtest)
        self.assertEqual(row['reason'], playtest['reason'])
        self.assertEqual(row['route']['status'], 'ok')
        self.assertFalse((course / 'route.json').exists())
        self.assertEqual(exporter.load(self.assets / 'tracks.json'), [])
        meta = exporter.load(course / 'meta.json')
        self.assertNotIn('route', meta)
        self.assertEqual((meta['sourceId'], meta['laps']), ('shape_Source', 2))
        self.assertEqual((course / 'track.gltf').read_bytes(), gltf_before)

    def test_review_from_another_scene_cannot_admit_a_course(self):
        path = self.root / 'playtest.json'
        old_digest = '0' * 32
        dump(path, {'shape_R01': {'sceneMd5': old_digest, 'status': 'exported'}})
        with ExitStack() as stack, patch.object(exporter, 'PLAYTEST_PATH', path):
            inputs = exporter.NativeTrackInputs(self.archives, self.root / 'cache', stack)
            self.assertEqual(exporter.export(inputs, self.assets, self.audio, ['shape_R01']), 0)
        row = exporter.load(self.manifest)['tracks']['shape_R01']
        self.assertEqual(row['status'], 'assets_only')
        self.assertEqual(row['playtest']['reviewedSceneMd5'], old_digest)
        self.assertIn('scene changed', row['reason'])
        self.assertEqual(exporter.load(self.assets / 'tracks.json'), [])

    def test_failed_retry_retains_good_outputs_and_protects_legacy_entries(self):
        result = self.cli('shape_R01')
        self.assertEqual(result.returncode, 0, result.stderr)
        index_path = self.assets / 'tracks.json'
        old_list = json.loads(index_path.read_text())
        index_path.write_text(json.dumps([{'id': 'shape_Old', 'name': 'Existing'}, *old_list]))
        before = index_path.read_bytes()
        manifest = json.loads(self.manifest.read_text())
        protected = {'assets': 'exported', 'status': 'assets_only', 'reason': 'Original status'}
        manifest['tracks']['shape_Old'] = protected
        self.manifest.write_text(json.dumps(manifest))
        track_path = self.assets / 'tracks/shape_R01/track.bin'
        expected = track_path.read_bytes()
        self.write_archives(damaged=True)
        failed = self.cli('shape_R01', 'shape_Old')
        self.assertEqual(failed.returncode, 1)
        self.assertIn('trailing bytes', failed.stderr)
        self.assertIn('Existing or legacy ID is protected', failed.stderr)
        self.assertEqual(before, index_path.read_bytes())
        self.assertEqual(expected, track_path.read_bytes())
        rows = json.loads(self.manifest.read_text())['tracks']
        self.assertEqual(rows['shape_Old'], protected)
        self.assertEqual(rows['shape_R01']['status'], 'exported')
        self.assertEqual(rows['shape_R01']['lastFailure']['stage'], 'scene')
        self.write_archives()
        recovered = self.cli('shape_R01')
        self.assertEqual(recovered.returncode, 0, recovered.stderr)
        self.assertNotIn('lastFailure', json.loads(self.manifest.read_text())['tracks']['shape_R01'])

    def test_standalone_failure_is_recorded_without_publishing_partial_files(self):
        standalone = self.root / 'standalone'
        self.write_archives(damaged=True)
        failed = self.cli('shape_R01', 'shape_I02', assets=standalone)
        self.assertEqual(failed.returncode, 1)
        self.assertFalse((standalone / 'tracks/shape_R01').exists())
        self.assertEqual(json.loads((standalone / 'tracks.json').read_text()), [])
        manifest = json.loads((standalone / 'manifest.json').read_text())
        self.assertEqual(manifest['tracks']['shape_R01']['status'], 'failed')
        self.assertEqual(manifest['tracks']['shape_I02']['status'], 'assets_only')
        self.write_archives()
        recovered = self.cli('shape_R01', assets=standalone)
        self.assertEqual(recovered.returncode, 0, recovered.stderr)
        if shutil.which('node'):
            audit = subprocess.run(['node', str(PROJECT / 'scripts/audit-tracks.mjs'), str(standalone)],
                                   text=True, capture_output=True, timeout=30)
            self.assertEqual(audit.returncode, 0, audit.stdout + audit.stderr)
            self.assertIn('Race 1/1, visual-only 1/1', audit.stdout)

    def test_publication_rolls_back_prior_writes(self):
        first, second, candidate = (self.root / name for name in ('first', 'second', 'candidate'))
        first.write_bytes(b'previous')
        candidate.write_bytes(b'new')
        install = exporter.install

        def fail_on_second(source, target):
            if target == second:
                raise OSError('injected write failure')
            install(source, target)

        with patch.object(exporter, 'install', side_effect=fail_on_second):
            with self.assertRaisesRegex(OSError, 'injected write failure'):
                exporter.install_updates([(first, candidate), (second, candidate)], self.root / 'backup')
        self.assertEqual(first.read_bytes(), b'previous')
        self.assertFalse(second.exists())

    def test_legacy_scene_and_publish_use_existing_cache_layout(self):
        track_id = 'forest_TestOval'
        cache = self.root / 'legacy-cache'
        track_dir = cache / 'unpacked' / f'track_{track_id}'
        music_dir = cache / 'unpacked/sound_bgm_forest'
        track_dir.mkdir(parents=True)
        music_dir.mkdir(parents=True)
        (track_dir / 'track.1s').write_bytes(original_course(include_reset=True))
        (track_dir / 'skydome.1s').write_bytes(
            mesh('Sky', 'local sky', ((0, 0, 0), (12, 0, 0), (0, 12, 0)), (0, 1, 2)))
        for name in ('xt_trackCard.png', 'xt_trackThumb.png', 'xt_minimap.png', 'local_road.png', 'local_sky.png'):
            (track_dir / name).write_bytes(self.local)
        (music_dir / 'forest_loop.ogg').write_bytes(SILENCE)
        (cache / 'stamps').mkdir()
        (cache / 'stamps' / f'track_{track_id}').write_text('synthetic')
        dump(self.assets / 'tracks.json', [])
        row = {'name': 'Local oval', 'gameType': 'speed'}
        _, error = scene_job((track_id, row), cache, scene_signature(cache))
        self.assertIsNone(error)
        entry = publish_one(track_id, row, cache, self.assets, {})
        self.assertEqual(entry['route'], f'tracks/{track_id}/route.json')
        self.assertNotIn('sourceId', entry)
        self.assertNotIn('laps', entry)
        self.assertNotIn('gf3044Collision', exporter.load(self.assets / entry['scene']).get('extras', {}))

        dump(self.manifest, {'tracks': {
            track_id: {'source': track_id, 'status': 'exported'},
            'shape_R01': {'source': 'shape_Source', 'sourceFormat': 'rho5', 'status': 'exported'},
        }})
        reviews = self.root / 'mixed-exceptions.json'
        dump(reviews, {'shape_R01': [{'node': 6}]})
        output = self.root / 'legacy-ranges.json'
        args = ['export_collision.py', str(cache / 'unpacked'), '--output', str(output)]
        with (patch.object(sys, 'argv', args), patch.object(export_collision, 'ROOT', self.assets.parents[1]),
              patch.object(export_collision, 'EXCEPTIONS_PATH', reviews)):
            export_collision.main()
        self.assertEqual(exporter.load(output), {track_id: {'0': [RESET_RANGE]}})
