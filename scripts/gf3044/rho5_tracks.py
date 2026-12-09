"""Select and cache local RHO5 track inputs without unpacking unrelated assets."""
from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256
from mmap import ACCESS_READ, mmap
from os import fstat
from pathlib import Path, PurePosixPath
import re

from rho5_unpack import extract_payload, read_table
from sources import parse_track_table, unpack, write_blob

TRACK_PACKS = tuple(f'track_{index:05}.rho5' for index in range(4))
TRACK_ID = re.compile(r'[A-Za-z0-9]+_[A-Za-z0-9_]+')
IMAGE_SUFFIXES = {'.dds', '.tga', '.png', '.jpg', '.jpeg'}


@dataclass(frozen=True)
class Member:
    archive: str
    raw: mmap
    path: PurePosixPath
    record: dict

    def read(self):
        return extract_payload(self.raw, self.record)

    def receipt(self):
        return {
            'archive': self.archive,
            'path': self.record['path'],
            'md5': self.record['md5'].hex(),
        }


def open_members(path, stack, signature):
    with path.open('rb') as source:
        raw = stack.enter_context(mmap(source.fileno(), 0, access=ACCESS_READ))
        stat = fstat(source.fileno())
    signature.update(f'{path.name}\0{stat.st_size}\0{stat.st_mtime_ns}\0'.encode())
    for record in read_table(raw, path.name):
        name = PurePosixPath(record['path'].replace('\\', '/'))
        if name.is_absolute() or '..' in name.parts or not name.name or ':' in name.parts[0]:
            raise ValueError(f'{path.name} has an invalid member path {name}')
        signature.update(f'{name}\0{record["decompressedSize"]}\0'.encode())
        signature.update(record['md5'])
        yield Member(path.name, raw, name, record)


def find_member(entries, names, *, preferred=None, required=False):
    for name in names:
        matches = [entry for entry in entries
                   if '/'.join(entry.path.parts[2:]).casefold() == name.casefold()]
        if preferred:
            matches = [entry for entry in matches if entry.archive == preferred] or matches
        if not matches:
            continue
        if len({entry.record['md5'] for entry in matches}) > 1:
            choices = ', '.join(f'{entry.archive}/{entry.path}' for entry in matches)
            raise ValueError(f'Ambiguous RHO5 member {name} ({choices})')
        return matches[0]
    if required:
        raise FileNotFoundError(f'RHO5 folder lacks {" or ".join(names)}')
    return None


def texture_index(entries, preferred=None):
    index = {}
    for entry in sorted(entries, key=lambda e: (e.archive != preferred, e.path)):
        if entry.path.suffix.lower() in IMAGE_SUFFIXES:
            for key in (entry.path.name, entry.path.stem):
                index.setdefault(key.casefold(), entry)
    return index


class NativeTrackInputs:
    def __init__(self, archives, cache, stack):
        signature = sha256(Path(__file__).read_bytes())
        self.folders = defaultdict(list)
        for name in TRACK_PACKS:
            for entry in open_members(archives / name, stack, signature):
                parts = entry.path.parts
                if len(parts) >= 3 and parts[0] in ('track', 'track_'):
                    self.folders[parts[1].casefold()].append(entry)

        themed = defaultdict(list)
        theme_archive = archives / 'theme_00000.rho5'
        if theme_archive.is_file():
            for entry in open_members(theme_archive, stack, signature):
                parts = entry.path.parts
                if len(parts) >= 4 and parts[0] in ('theme', 'theme_') and parts[2] == 'texture':
                    themed[parts[1].casefold()].append(entry)
        self.themes = {theme: texture_index(entries) for theme, entries in themed.items()}
        self.cache = cache / 'rho5' / signature.hexdigest()
        self.config = self.read_table('track@zz.bml')
        self.locale = self.read_table('trackLocale@cn.bml')

    def read_table(self, name):
        entry = find_member(self.folders['common'], (name,), required=True)
        return parse_track_table(entry.read(), name)

    def cache_member(self, entry, path=None):
        if path is None:
            path = self.cache / 'payloads' / entry.record['md5'].hex() / entry.path.name
        if not path.is_file():
            write_blob(path, entry.read())
        return path

    def prepare_scene(self, row, report):
        source_id = row['folder']
        track = find_member(self.folders[source_id.casefold()], ('track.1s',), required=True)
        report['sceneSource'] = track.receipt()
        entries = [entry for entry in self.folders[source_id.casefold()]
                   if entry.path.parts[:2] == track.path.parts[:2]]
        sky = find_member(entries, ('skydome.1s',), preferred=track.archive, required=True)
        report['skySource'] = sky.receipt()
        stem = f'track_{source_id}'
        self.cache_member(track, self.cache / 'unpacked' / stem / 'track.1s')
        self.cache_member(sky, self.cache / 'unpacked' / stem / 'skydome.1s')
        stamp = f'{track.record["md5"].hex()}{sky.record["md5"].hex()}'
        write_blob(self.cache / 'stamps' / stem, stamp.encode())

        local_texture = [entry for entry in entries if entry.path.parts[2].casefold() == 'texture']
        indexes = [texture_index(local_texture, track.archive), texture_index(entries, track.archive)]
        preferred = row.get('texTheme', '').casefold().split('|') + [row['theme'], 'common']
        for theme in dict.fromkeys(preferred + sorted(self.themes)):
            if theme in self.themes:
                indexes.append(self.themes[theme])

        def resolve_texture(keys):
            entry = next((index[key] for index in indexes for key in keys if key in index), None)
            return self.cache_member(entry) if entry is not None else None

        return track, entries, resolve_texture

    def prepare_media(self, row, track, entries, sound_data, report):
        logical = self.folders[row['id'].casefold()] if row['id'] != row['folder'] else ()
        media = {}
        report['imageSources'] = {}
        for dest, names in (
            ('card.png', ('xt_trackCard.png',)),
            ('thumb.png', ('xt_trackThumb.png',)),
            ('minimap.png', ('single/xt_minimap.png', 'xt_minimap.png')),
        ):
            entry = find_member(logical, names) or find_member(
                entries, names, preferred=track.archive, required=True)
            media[dest] = self.cache_member(entry)
            report['imageSources'][dest] = entry.receipt()

        theme = row['theme']
        stem = f'sound_bgm_{theme}'
        source = sound_data / f'{stem}.rho'
        if not source.is_file():
            raise FileNotFoundError(f'{source.name} is missing from the sound directory')
        sound_cache = self.cache / 'sound' / sha256(source.read_bytes()).hexdigest()
        root = unpack(sound_data, sound_cache, stem)
        tracks = sorted((path for path in root.iterdir() if path.suffix.lower() == '.ogg'),
                        key=lambda path: (not path.name.lower().startswith(theme), path.name))
        if not tracks:
            raise FileNotFoundError(f'{source} has no Ogg track')
        media['music.ogg'] = tracks[0]
        report['musicArchive'] = source.name
        return media
