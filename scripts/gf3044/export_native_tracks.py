#!/usr/bin/env python3
"""Convert locally supplied RHO5 track inputs through the existing track exporter."""
import argparse
from collections import Counter
from contextlib import ExitStack
from filecmp import cmp
from hashlib import sha256
import os
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory, gettempdir
import zlib

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from export_tracks import dump, install, load, publish_one, scene_job, scene_signature
from rho5_tracks import NativeTrackInputs, TRACK_ID
from sources import LEGACY

INPUT_ERRORS = (OSError, ValueError, EOFError, KeyError, struct.error, zlib.error, NotImplementedError, ImportError)
PLAYTEST_PATH = HERE / 'native-course-playtest.json'


def publication_lock(path, stack):
    """Serialize exports to a cache or output directory on this host."""
    digest = sha256(os.path.normcase(str(path)).encode()).hexdigest()
    lock = stack.enter_context((Path(gettempdir()) / f'rho5-track-export-{digest}.lock').open('a+b'))
    try:
        if os.name == 'nt':
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        raise ValueError(f'Another RHO5 export is using {path}') from error


def native_row(track_id, config, locale):
    row = {**locale, **config}
    folder = row.get('folder') or track_id
    if not TRACK_ID.fullmatch(folder):
        raise ValueError(f'Invalid RHO5 source folder {folder!r}')
    laps = int(config['laps']) if 'laps' in config else None
    if laps is not None and laps < 0:
        raise ValueError(f'Invalid lap count {laps}')
    return {**row, 'name': locale['name'], 'folder': folder, 'id': track_id,
            'gameType': config.get('gameType'), 'laps': laps, 'theme': track_id.split('_', 1)[0]}


def embed_collision(track_id, source, course):
    from export_collision import EXCEPTIONS_PATH, NATIVE_EXCEPTIONS_PATH, build_course

    exceptions = [*load(EXCEPTIONS_PATH).get(track_id, []), *load(NATIVE_EXCEPTIONS_PATH).get(track_id, [])]
    stats = dict(roadParts=0, roadTriangles=0, movables=Counter())
    meshes = build_course(track_id, source, course, exceptions, stats, source_format='rho5')
    if not meshes:
        return
    path = course / 'track.gltf'
    gltf = load(path)
    extras = gltf.setdefault('extras', {})
    if not isinstance(extras, dict):
        raise ValueError('track.gltf root extras must be an object to embed collision ranges')
    extras['gf3044Collision'] = meshes
    # publish_one can hard-link the cached glTF into staging. Replace that link.
    dump(path, gltf)


def convert_one(track_id, inputs, signature, sound, staged, report, playtest=None):
    row = native_row(track_id, inputs.config.get(track_id, {}), inputs.locale[track_id])
    report.update(name=row['name'], source=row['folder'], sourceId=row['folder'],
                  gameType=row['gameType'], laps=row['laps'])
    report['stage'] = 'input'
    track, entries, texture_source = inputs.prepare_scene(row, report)
    media = inputs.prepare_media(row, track, entries, sound, report)
    report['stage'] = 'scene'
    _, error = scene_job((track_id, row), inputs.cache, signature, texture_source=texture_source)
    if error:
        raise ValueError(error)
    report['stage'] = 'publish'
    entry = publish_one(track_id, row, inputs.cache, staged, report, media=media)
    if entry is None:
        report.update(status='assets_only', reason=report['route']['explanation'])
    else:
        report['stage'] = 'collision'
        source = inputs.cache / 'unpacked' / f"track_{row['folder']}" / 'track.1s'
        course = staged / 'tracks' / track_id
        embed_collision(track_id, source, course)
        report['status'] = 'exported'
        if playtest is not None:
            report['stage'] = 'playtest'
            if playtest['status'] not in ('exported', 'assets_only'):
                raise ValueError(f'{track_id}: invalid playtest status {playtest["status"]!r}')
            if playtest['sceneMd5'] != report['sceneSource']['md5']:
                playtest = {'status': 'assets_only', 'reviewedSceneMd5': playtest['sceneMd5'],
                            'reason': 'Native scene changed since the keyboard playtest.'}
            report['playtest'] = playtest
            if playtest['status'] == 'assets_only':
                for key in ('route', 'length', 'start', 'startYaw'):
                    entry.pop(key)
                dump(course / 'meta.json', entry, True)
                (course / 'route.json').unlink()
                report.update(status='assets_only', reason=playtest['reason'])
                entry = None
    report.pop('stage')
    return entry


def safe_target(path):
    if path.resolve() != path or (path.exists() and not path.is_file()):
        raise ValueError(f'Unsafe publication path {path}')


def install_updates(updates, backups):
    """Keep existing outputs readable after a failed or interrupted replacement."""
    for destination, _ in updates:
        safe_target(destination)
    changes = []
    try:
        for destination, source in updates:
            previous = None
            if destination.is_file():
                if source is not None and cmp(source, destination, shallow=False):
                    continue
                previous = backups / str(len(changes))
                install(destination, previous)
            changes.append((destination, previous))
            if source is None:
                destination.unlink(missing_ok=True)
            else:
                install(source, destination)
    except (OSError, KeyboardInterrupt):
        for destination, previous in reversed(changes):
            if previous is None:
                destination.unlink(missing_ok=True)
            else:
                install(previous, destination)
        raise


def staged_updates(staged, assets, published):
    textures = set()
    files = []
    for track_id in published:
        source = staged / 'tracks' / track_id
        directory = assets / 'tracks' / track_id
        for model in ('track.gltf', 'sky.gltf'):
            textures.update(Path(image['uri']).name for image in load(source / model)['images'])
        files.extend((directory / item.name, item) for item in sorted(source.iterdir()))
        if not (source / 'route.json').is_file():
            files.append((directory / 'route.json', None))

    shared = []
    for name in sorted(textures):
        source = staged / 'tracks' / 'textures' / name
        destination = assets / 'tracks' / 'textures' / name
        safe_target(destination)
        if destination.is_file() and not cmp(source, destination, shallow=False):
            raise ValueError(f'Existing shared texture has different content: {name}')
        shared.append((destination, source))
    return shared + files


def output_manifest(assets):
    if assets.parent.name == 'public':
        return assets.parents[1] / 'docs/track-export/manifest.json'
    return assets / 'manifest.json'


def export(inputs, assets, sound, ids):
    index_path = assets / 'tracks.json'
    manifest_path = output_manifest(assets)
    index = load(index_path) if index_path.is_file() else []
    manifest = (load(manifest_path) if manifest_path.is_file()
                else {'legacy': LEGACY, 'excludedUnnamed': [], 'tracks': {}})
    reports = manifest['tracks']
    menu = {entry['id']: entry for entry in index}
    playtests = load(PLAYTEST_PATH) if PLAYTEST_PATH.is_file() else {}
    if len(menu) != len(index):
        raise ValueError(f'{index_path} contains duplicate track IDs')
    owned = {track_id for track_id, row in reports.items() if row.get('sourceFormat') == 'rho5'}
    occupied = (set(menu) | reports.keys()
                | {path.name for path in (assets / 'tracks').glob('*')})
    protected = {track_id.casefold() for track_id in (occupied - owned) | LEGACY.keys() | set(LEGACY.values())}
    occupied_casefolded = {track_id.casefold() for track_id in occupied}
    named = {track_id for track_id, row in inputs.locale.items()
             if row.get('name') and TRACK_ID.fullmatch(track_id)}
    requested = set(ids) if ids is not None else named
    unavailable = {track_id for track_id in requested if track_id.casefold() in protected
                   or (track_id not in occupied and track_id.casefold() in occupied_casefolded)}
    selected = requested - unavailable if ids is None else requested
    if len({track_id.casefold() for track_id in selected}) != len(selected):
        raise ValueError('RHO5 track IDs collide on case-insensitive filesystems')

    signature = scene_signature(inputs.cache)
    errors = False
    published = []
    original_reports = reports.copy()
    assets.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=assets.parent) as temporary:
        staging = Path(temporary)
        staged = staging / 'assets'
        dump(staged / 'tracks.json', [entry for entry in index if entry['id'] in LEGACY.values()], True)
        for track_id in sorted(selected):
            if track_id in unavailable or track_id not in named:
                reason = 'Existing or legacy ID is protected' if track_id in unavailable else 'Unknown native ID'
                print(f'{track_id} failed: {reason}', file=sys.stderr)
                errors = True
                continue
            # A failed retry retains the previous catalog row and its files.
            report = {'sourceFormat': 'rho5', 'stage': 'input'}
            try:
                entry = convert_one(track_id, inputs, signature, sound, staged, report, playtests.get(track_id))
            except INPUT_ERRORS as error:
                failure = {'stage': report['stage'], 'reason': str(error)}
                if reports.get(track_id, {}).get('assets') == 'exported':
                    reports[track_id] = {**reports[track_id], 'lastFailure': failure}
                else:
                    report.pop('assets', None)
                    reports[track_id] = {**report, **failure, 'status': 'failed'}
                print(f"{track_id} failed ({failure['stage']}): {error}", file=sys.stderr)
                errors = True
                continue
            reports[track_id] = report
            published.append(track_id)
            if entry is None:
                menu.pop(track_id, None)
            else:
                menu[track_id] = entry

        updates = staged_updates(staged, assets, published)
        if reports != original_reports:
            dump(staging / 'manifest.json', manifest, True)
            updates.append((manifest_path, staging / 'manifest.json'))
        updated_index = list(menu.values())
        if updated_index != index or (published and not index_path.is_file()):
            dump(staging / 'tracks.json', updated_index, True)
            updates.append((index_path, staging / 'tracks.json'))
        install_updates(updates, staging / 'backups')
        for track_id in published:
            report = reports[track_id]
            print(track_id, report['status'], report.get('reason', ''), flush=True)
    return int(errors)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archives', type=Path, required=True, help='Directory containing the four track RHO5 packs.')
    parser.add_argument('--cache', type=Path, required=True, help='Cache directory separate from inputs and outputs.')
    parser.add_argument('--assets', type=Path, required=True, help='Destination catalog and asset directory.')
    parser.add_argument('--ids', nargs='+', help='Logical IDs to export. Defaults to all available named tracks.')
    parser.add_argument('--sound-data', type=Path, help='Read sound_bgm_*.rho from this directory.')
    args = parser.parse_args()
    archives, cache, assets = (path.resolve() for path in (args.archives, args.cache, args.assets))
    sound = args.sound_data.resolve() if args.sound_data else archives
    for first, second in ((cache, archives), (cache, assets), (assets, archives), (cache, sound), (assets, sound)):
        if first.is_relative_to(second) or second.is_relative_to(first):
            parser.error('Archive, cache and output paths must be separate')
    if any(output_manifest(assets).resolve().is_relative_to(path) for path in (archives, cache, sound)):
        parser.error('The manifest path must be outside the source and cache directories')
    try:
        with ExitStack() as stack:
            for path in sorted((cache, assets)):
                publication_lock(path, stack)
            inputs = NativeTrackInputs(archives, cache, stack)
            return export(inputs, assets, sound, args.ids)
    except INPUT_ERRORS as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    sys.exit(main())
