"""Read a GF3044 Data directory without modifying the installation."""
import hashlib
import os
import re
import struct
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory

from rho_extract import RhoArchive

LEGACY = {'village_R01': 'village', 'forest_R02': 'forest', 'desert_R01': 'desert', 'ice_R01': 'ice'}


def write_blob(path, data):
    """Install an immutable cache file after its bytes are complete."""
    if path.exists():
        return
    path.parent.mkdir(exist_ok=True, parents=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as output:
        output.write(data)
    os.replace(output.name, path)


def unpack(data, cache, stem):
    """Each archive gets a private empty directory; publish only complete extractions."""
    src = data / (stem + '.rho')
    sig = hashlib.sha256(src.read_bytes()).hexdigest()
    dst = cache / 'unpacked' / stem
    stamp = cache / 'stamps' / stem
    if stamp.exists() and stamp.read_text() == sig and dst.is_dir():
        return dst
    if dst.exists():
        raise ValueError(f'{stem}: stale or incomplete cache, use a fresh --cache directory')
    dst.parent.mkdir(parents=True, exist_ok=True)
    stamp.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dst.parent) as stage:
        root = Path(stage) / 'contents'
        root.mkdir()
        archive = RhoArchive(src)
        for ent in archive.entries():
            rel = Path(ent['path'].replace('\\', '/'))
            if rel.is_absolute() or '..' in rel.parts or not rel.name:
                raise ValueError(f'{stem}: invalid entry {rel!r}')
            dest = root / rel
            dest.parent.mkdir(exist_ok=True, parents=True)
            blob = archive.read_entry(ent['index'], ent['key'], ent['size'])
            if len(blob) != ent['size']:
                raise ValueError(f'{stem}: truncated entry {rel}')
            with dest.open('xb') as f:
                f.write(blob)
        root.rename(dst)
    stamp.write_text(sig)
    return dst


def track_table(path):
    return parse_track_table(path.read_bytes(), path.name)


def parse_track_table(data, name):
    pos = 0

    def word():
        nonlocal pos
        n, = struct.unpack_from('<I', data, pos)
        pos += 4
        return n

    def string():
        nonlocal pos
        length = word()
        end = pos + 2 * length
        if end > len(data):
            raise ValueError('truncated BML string')
        val = data[pos:end].decode('utf-16le')
        pos = end
        return val

    rows = {}

    def node():
        tag, _text = string(), string()
        attrs = {string(): string() for _ in range(word())}
        if tag == 'track' and 'id' in attrs:
            rows[attrs['id']] = attrs
        for _ in range(word()):
            node()

    node()
    if pos != len(data):
        raise ValueError(f'{name}: trailing bytes')
    return rows


def catalog(data, cache):
    common = unpack(data, cache, 'track_common')
    loc = track_table(common / 'trackLocale@cn.bml')
    config = track_table(common / 'track@zz.bml')
    files = sorted(p.stem[6:] for p in data.glob('track_*.rho')
                   if re.fullmatch(r'track_[A-Za-z0-9]+_[A-Za-z0-9_]+', p.stem))
    named = {i: {**config.get(i, {}), 'id': i, 'name': loc[i]['name']} for i in files if loc.get(i, {}).get('name')}
    return named, sorted(set(files) - named.keys())


def prepare(data, cache, selected=None):
    from concurrent.futures import ProcessPoolExecutor
    from itertools import repeat
    named, excluded = catalog(data, cache)
    themes = sorted({i.split('_')[0] for i in named})
    selected = named if selected is None else selected
    folders = {row.get('folder', i) for i, row in selected.items()}
    packs = ['track_' + i for i in sorted(set(selected) | folders) if i not in LEGACY]
    # Fallback texture lookup must be identical in subset and full exports.
    packs += ['theme_common'] + ['theme_' + t for t in themes]
    packs += ['sound_bgm_' + t for t in sorted({i.split('_')[0] for i in selected})]
    with ProcessPoolExecutor(max_workers=4) as pool:
        for _ in pool.map(unpack, repeat(data), repeat(cache), packs):
            pass
    print(f'{len(named)} named, {len(excluded)} unnamed, {len(themes)} themes', flush=True)


if __name__ == '__main__':
    raise SystemExit('Use export_tracks.py --prepare-only')
