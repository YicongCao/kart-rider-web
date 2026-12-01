"""Build the reviewed GF3044 static triangle index from the race catalog and original scenes."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from collision_evidence import export, properties

# These materials have road-tagged, physically inspected solid examples. Require
# the tag on each instance; the same textures also occur on other render nodes.
SOLID_TEXTURES = {'fact_container1', 'fact_container2'}
GRID_TEXTURES = {'house_oj_t_63'}
RESET = {'리셋', 'reset'}


def static_path(path):
    for n in path:
        if not n['nodeEnabled'] or n['className'] == 'ReBillboard':
            return False
        if any(slot and 'base' in slot['value'] for slot in n['slots']):
            return False
        if any(p['name'] in {'object', 'ob', 'press', 'inv', 'effect'} for p in properties(n['additionalProperty'])):
            return False
    return True


def supports_grid(triangles, grid):
    # Only admit a reviewed start surface at the route's actual height and XZ.
    relative = triangles - grid
    cross = (relative[:, :, 0] * np.roll(relative[:, :, 2], -1, axis=1) -
             relative[:, :, 2] * np.roll(relative[:, :, 0], -1, axis=1))
    inside = (cross.min(axis=1) >= -1e-6) | (cross.max(axis=1) <= 1e-6)
    return np.any(inside & (abs(cross.sum(axis=1)) > 1e-6) & (abs(relative[:, :, 1]).max(axis=1) < 0.25))


def build_course(track, source, folder, exceptions, stats):
    grid = json.loads((folder/'route.json').read_bytes())['points'][0]['p']
    reviewed = {e['node']: e for e in exceptions}
    used = set()
    meshes = defaultdict(list)

    def collect(row, path, pos, ix, material, belongs_to_movable):
        roads = row['road']
        if roads:
            stats['roadParts'] += 1
            stats['roadTriangles'] += len(ix) // 3
        node = row['node'][0]
        manual = reviewed.get(node)
        if not (roads or manual):
            return
        surface = {a['value'].strip().casefold() for r in roads for a in r['attributes'] if a['name'] == 'surface'}
        reset = bool(surface & RESET)
        tex = row['texture']
        if not (manual or reset or tex in SOLID_TEXTURES | GRID_TEXTURES):
            return
        if not reset and (belongs_to_movable or not static_path(path)):
            return
        # Reset is an exclusion even for water/transparent art. Only explicitly
        # reviewed static meshes can opt a masked texture into the solid index.
        if not (reset or manual) and (surface or material.get('alphaMode', 'OPAQUE') != 'OPAQUE'):
            return
        points = pos[ix].astype(np.float64).reshape(-1, 3, 3)[:, :, [0, 2, 1]]
        points[:, :, 2] *= -1
        normal = np.cross(points[:, 1] - points[:, 0], points[:, 2] - points[:, 0])
        length = np.linalg.norm(normal, axis=1)
        valid = length > 1e-10
        floor = np.abs(normal[:, 1]) >= 0.65 * length
        masks = {}
        if reset:
            masks['reset'] = valid
        elif manual:
            if tex != manual['texture'] or roads:
                raise ValueError(f'{track} source changed for {manual}')
            # Bounds only select complete original faces, with tolerance for the
            # audit's one-decimal coordinates. The bounds never become geometry.
            x0,z0,x1,z1 = manual['xz']
            inside = ((points[:,:,0] >= x0-.11) & (points[:,:,0] <= x1+.11) &
                      (points[:,:,2] >= z0-.11) & (points[:,:,2] <= z1+.11)).all(axis=1)
            masks = {'ground': valid & inside & floor, 'wall': valid & inside & ~floor}
        elif tex in GRID_TEXTURES:
            if not supports_grid(points[valid & floor], grid):
                return
            masks['ground'] = valid & floor
        else:
            masks = {'ground': valid & floor, 'wall': valid & ~floor}
        for kind, mask in masks.items():
            # Split runs where a material batch alternates deck, side and holes.
            boundaries = np.flatnonzero(np.diff(np.r_[False, mask, False]))
            for begin, end in boundaries.reshape(-1, 2):
                record = dict(first=int(row['firstIndex'] + 3*begin), count=int(3*(end-begin)), kind=kind,
                              node=node, source=manual['issue'] if manual else f"road:{row['propertyId']}")
                meshes[row['mesh']].append(record)
                if manual:
                    used.add(node)

    evidence = export(source, folder/'track.gltf', visit_part=collect)
    if used != set(reviewed):
        raise ValueError(f'{track}: unmatched audited nodes {set(reviewed)-used}')
    stats['movables'].update(t for o in evidence['movables'] for t in (o['declaredTypes'] or ['unspecified']))
    for ranges in meshes.values():
        ranges.sort(key=lambda r: r['first'])
    return meshes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('unpacked', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT/'src/game/collision-mesh-ranges.json')
    args = parser.parse_args()
    tracks = json.loads((ROOT/'docs/track-export/manifest.json').read_bytes())['tracks']
    exceptions = json.loads((HERE/'collision-exceptions.json').read_bytes())
    result = {}
    stats = dict(roadParts=0, roadTriangles=0, movables=Counter())
    for track, row in sorted(tracks.items()):
        if row['status'] != 'exported':
            continue
        source = args.unpacked/('track_'+row['source'])/'track.1s'
        meshes = build_course(track, source, ROOT/'public/assets/tracks'/track, exceptions.get(track, []), stats)
        if meshes:
            result[track] = meshes
    if exceptions.keys() - result.keys():
        raise ValueError('audit references an unpublished course')
    # One line per mesh, so changes to unrelated tracks remain easy to review.
    lines = []
    for track, meshes in result.items():
        entries = [f'    "{i}":' + json.dumps(rows, separators=(',', ':')) for i,rows in sorted(meshes.items())]
        lines.append('  ' + json.dumps(track) + ':{\n' + ',\n'.join(entries) + '\n  }')
    args.output.write_text('{\n' + ',\n'.join(lines) + '\n}\n')
    print(json.dumps(stats, sort_keys=True))


if __name__ == '__main__':
    main()
