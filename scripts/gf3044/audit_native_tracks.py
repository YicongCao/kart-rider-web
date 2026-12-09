#!/usr/bin/env python3
"""Audit GF3044 RHO5 track metadata and strict scene parsing, read-only."""
import argparse
from collections import Counter, defaultdict
from contextlib import ExitStack
from hashlib import sha256
import json
from mmap import ACCESS_READ, mmap
from pathlib import Path
import struct
import sys
import zlib

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from kt_s1_parse import Graph, Reader, TRACK_PARSERS
from rho5_unpack import extract_payload, read_table
from route import course_roads
from sources import parse_track_table

PROJECT = HERE.parents[1]
PACKS = tuple(f'track_{index:05}.rho5' for index in range(4))
IMAGE_NAMES = ('xt_trackCard.png', 'xt_trackThumb.png', 'xt_minimap.png')


def entry_receipt(entry):
    return {
        'archive': entry['archive'],
        'path': entry['path'],
        'bytes': entry['decompressedSize'],
        'md5': entry['md5'].hex(),
    }


def verify_inventory(path, entries):
    expected = Counter((row['path'], row['bytes']) for row in json.loads(path.read_bytes()))
    actual = Counter((entry['path'], entry['decompressedSize']) for entry in entries)
    if expected != actual:
        raise ValueError(f'{path.name}: paths or sizes differ from the archive index')


def audit_scene(data, main):
    reader = Reader(data)
    graph = Graph()
    graph.PARSERS = TRACK_PARSERS
    root = graph.read_object(reader)['value']
    if reader.pos != len(data):
        raise ValueError(f'{len(data) - reader.pos} trailing bytes @ {reader.pos:#x}')
    checked = {'objectCount': len(graph.objects)}
    if main:
        if root.get('kind') != 'track':
            raise ValueError('expected TrackContainer root')
        objects = root['trackObjects']
        roads = [obj for obj in objects if obj['kind'] == 'ToRoad']
        road_names = {road['name'].casefold() for road in roads}
        courses = [node for obj in objects
                   if obj['kind'] == 'TrackObject' and obj['name'] == 'track' and obj['property']
                   for node in obj['property']['value']['children'] if node['name'] == 'course']
        course_sections = [section for course in courses for section in course_roads(course, [])]
        checked.update(
            roadRecords=sum(len(road['records']) for road in roads),
            hasCourse=bool(courses),
            missingCourseRoads=sorted({section.get('name', '') for section in course_sections
                                       if section.get('name', '').casefold() not in road_names}),
            hasSeparateFinish=any(section.get('final') and section['final'] != section.get('end')
                                  for section in course_sections),
            startDummies=sorted({obj['name'] for obj in objects
                                 if obj['kind'] == 'ToDummy' and obj['name'].lower().startswith('start')}),
            hasMinimap=any(obj['kind'] == 'ToMinimap' for obj in objects),
        )
    return checked


def inspect_scene(entry, data, main):
    receipt = entry_receipt(entry)
    try:
        receipt.update(audit_scene(extract_payload(data, entry), main))
    except (EOFError, RecursionError, ValueError, struct.error, zlib.error) as error:
        receipt['error'] = str(error)
    return receipt


def audit_track(track_id, config, locale, scenes, indexes, archives):
    source_id = config.get('folder', track_id)
    game_type = config.get('gameType')
    laps = int(config['laps']) if 'laps' in config else None
    blocked = config.get('blocked', locale.get('blocked'))
    status = 'scene_checked'
    reasons = []
    if blocked == 'true':
        status = 'blocked'
        reasons.append('Native catalog declares blocked=true.')
    if not game_type or laps is None:
        if status == 'scene_checked':
            status = 'missing_race_config'
        reasons.append('track@zz.bml lacks gameType or laps.')
    elif game_type not in ('speed', 'item') or laps < 1:
        if status == 'scene_checked':
            status = 'unsupported_mode'
        reasons.append(f'track@zz.bml declares gameType={game_type} and laps={laps}.')

    row = {
        'sourceId': source_id,
        'gameType': game_type,
        'laps': laps,
        'blocked': None if blocked is None else blocked == 'true',
        'status': status,
        'reasons': reasons,
    }
    matches = scenes.get(source_id, [])
    if len(matches) != 1:
        reasons.append(f'Found {len(matches)} canonical track.1s entries for {source_id}.')
        row['sceneCandidates'] = [entry_receipt(entry) for entry in matches]
    else:
        scene = matches[0]
        archive = scene['archive']
        siblings = indexes[archive]
        folder = scene['path'].rsplit('/', 1)[0]
        row['scene'] = inspect_scene(scene, archives[archive], main=True)
        sky = siblings.get(f'{folder}/skydome.1s')
        if sky:
            row['sky'] = inspect_scene(sky, archives[archive], main=False)
        else:
            reasons.append(f'{archive} lacks {folder}/skydome.1s.')
        for field in ('scene', 'sky'):
            error = row.get(field, {}).get('error')
            if error:
                reasons.append(f"{row[field]['path']} failed validation. {error}")
        checked = row['scene']
        if 'error' not in checked:
            for field, name in (('roadRecords', 'ToRoad records'), ('hasMinimap', 'ToMinimap')):
                if not checked[field]:
                    reasons.append(f'TrackContainer lacks {name}.')
            if checked['missingCourseRoads']:
                names = ', '.join(name or '<unnamed>' for name in checked['missingCourseRoads'])
                reasons.append(f'track.course references missing ToRoad objects ({names}).')
            if checked['hasSeparateFinish']:
                reasons.append('track.course declares a separate final gate.')
        row['images'] = {}
        for name in IMAGE_NAMES:
            path = f'{folder}/{name}'
            entry = siblings.get(path)
            if entry is None:
                case_matches = [item for candidate, item in siblings.items()
                                if candidate.casefold() == path.casefold()]
                if len(case_matches) > 1:
                    reasons.append(f'{archive} has ambiguous case variants of {path}.')
                    continue
                entry = next(iter(case_matches), None)
            if entry:
                row['images'][name] = entry_receipt(entry)
            else:
                reasons.append(f'{archive} lacks {path}.')
    if reasons and status == 'scene_checked':
        row['status'] = 'source_issue'
    return row


def audit(archive_dir, inventory_dir, ids):
    manifest = json.loads((PROJECT / 'docs/track-export/manifest.json').read_bytes())
    existing = manifest['legacy'].keys() | manifest['tracks'].keys()
    with ExitStack() as files:
        archives = {}
        indexes = {}
        archive_receipts = {}
        scenes = defaultdict(list)
        for name in PACKS:
            with (archive_dir / name).open('rb') as source:
                archives[name] = raw = files.enter_context(mmap(source.fileno(), 0, access=ACCESS_READ))
            entries = read_table(raw, name)
            if inventory_dir is not None:
                verify_inventory(inventory_dir / f'{Path(name).stem}.json', entries)
            indexes[name] = index = {entry['path']: entry for entry in entries}
            if len(index) != len(entries):
                raise ValueError(f'{name}: duplicate archive paths')
            archive_receipts[name] = {
                'bytes': len(raw), 'sha256': sha256(raw).hexdigest(), 'entries': len(entries),
            }
            for path, entry in index.items():
                entry['archive'] = name
                parts = path.split('/')
                if len(parts) == 3 and parts[0] in ('track', 'track_') and parts[2] == 'track.1s':
                    scenes[parts[1]].append(entry)

        common = PACKS[0]
        table_receipts = {}
        tables = {}
        for name in ('track@zz.bml', 'trackLocale@cn.bml'):
            entry = indexes[common].get(f'track/common/{name}')
            if entry is None:
                raise ValueError(f'{common}: missing track/common/{name}')
            data = extract_payload(archives[common], entry)
            tables[name] = parse_track_table(data, name)
            table_receipts[name] = {**entry_receipt(entry), 'sha256': sha256(data).hexdigest()}
        config, locale = tables['track@zz.bml'], tables['trackLocale@cn.bml']
        named = {track_id for track_id, row in locale.items() if row.get('name')}
        if ids is not None and (unknown := set(ids) - named):
            raise ValueError(f"Unknown native track IDs: {', '.join(sorted(unknown))}")
        selected = set(ids) if ids is not None else named - existing
        tracks = {track_id: audit_track(track_id, config.get(track_id, {}), locale[track_id],
                                        scenes, indexes, archives)
                  for track_id in sorted(selected)}
    return {
        'archives': archive_receipts,
        'inventoryVerified': inventory_dir is not None,
        'tables': table_receipts,
        'existingAssets': len(existing),
        'namedNativeIds': len(named),
        'statusCounts': dict(sorted(Counter(row['status'] for row in tracks.values()).items())),
        'tracks': tracks,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archives', required=True, type=Path)
    parser.add_argument('--inventory', type=Path, help='Verify the four existing inventory JSON files.')
    parser.add_argument('--ids', nargs='+', help='Audit explicit native IDs. Default is the Web manifest difference.')
    args = parser.parse_args()
    try:
        report = audit(args.archives, args.inventory, args.ids)
    except (OSError, ValueError, struct.error, zlib.error) as error:
        parser.exit(1, f'{error}\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
