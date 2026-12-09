#!/usr/bin/env python3
"""Export GF3044 standing card animations for the published CN rider catalog."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

from export_characters import REPO_ROOT, Rho5Reader, build_shared_animation_glb, dump_json, parse_bml


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--character-rho5', type=Path, required=True)
    parser.add_argument('--out-dir', type=Path, default=REPO_ROOT / 'public/assets/characters/inventory')
    args = parser.parse_args()
    catalog = json.loads((REPO_ROOT / 'public/assets/characters/index.json').read_text())
    source = Rho5Reader(args.character_rho5, 'CN')
    parents = {}
    for path in source.by_path:
        parts = path.split('/')
        if len(parts) == 3 and parts[0] == 'character' and parts[2] == 'parameter.bml':
            parent = parse_bml(source.read(path))['attrs'].get('addModelFolder', '').strip()
            if parent:
                parents[parts[1]] = parent

    def standing_path(rider_id):
        seen = set()
        while rider_id and rider_id not in seen:
            path = f'character/{rider_id}/f00.1s'
            if path in source.by_path:
                return path
            seen.add(rider_id)
            rider_id = parents.get(rider_id)
        return 'character/common/f00.1s'

    args.out_dir.mkdir(parents=True, exist_ok=True)
    bundles = {}
    riders = {}
    by_signature = {}
    for rider in catalog['characters']:
        if rider['status'] != 'exported':
            continue
        rider_id = rider['id']
        clips = {'f00': standing_path(rider_id)}
        selected_clip = 'f00'
        if rider_id == 'bongyeom':
            # Use the authored jump for the Web card. The native trigger is unconfirmed.
            clips['f02'] = 'character/bongyeom/f02.1s'
            selected_clip = 'f02'
        payloads = {name: source.read(path) for name, path in clips.items()}
        hashes = {name: sha256(raw).hexdigest() for name, raw in payloads.items()}
        signature = tuple(hashes.items())
        if signature not in by_signature:
            glb, clip_meta = build_shared_animation_glb(payloads)
            digest = sha256(glb).hexdigest()
            filename = f'{digest[:20]}.glb'
            by_signature[signature] = filename
            (args.out_dir / filename).write_bytes(glb)
            bundles[filename] = {
                'sha256': digest,
                'bytes': len(glb),
                'clips': {name: {**meta, 'sha256': hashes[name]} for name, meta in clip_meta.items()},
            }
        riders[rider_id] = {
            'file': by_signature[signature],
            'sources': clips,
            'selectedClip': selected_clip,
        }
    dump_json(args.out_dir / 'index.json', {
        'archive': source.name,
        'sha256': source.sha256,
        'riders': riders,
        'bundles': bundles,
    })
    print(f'{len(riders)} riders, {len(bundles)} bundles, {sum(row["bytes"] for row in bundles.values()):,} GLB bytes')


if __name__ == '__main__':
    main()
