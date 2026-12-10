"""Rebuild the shared GF3044 static triangle index for legacy RHO courses."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys
import warnings

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
EXCEPTIONS_PATH = HERE/'collision-exceptions.json'
NATIVE_EXCEPTIONS_PATH = HERE/'native-collision-exceptions.json'
sys.path.insert(0, str(HERE))
from collision_evidence import accessor, export, properties
from collision_alpha import clipped_polygons, texture_alpha, texture_rectangles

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


def alpha_blended(path):
    for node in reversed(path):
        for slot in reversed(node['slots']):
            if slot and slot['value'].get('className') == 'AlphaProperty':
                return bool(slot['value']['blendEnable'])
    return False


def authored_ground(roads):
    return any(not (road['children'] or road['text'].strip()) and
               all(a['name'] == 'surface' and a['value'].strip().casefold() == 'bcharge'
                   for a in road['attributes']) for road in roads)


def reviewed_faces(points, review):
    x0, z0, x1, z1 = review['xz']
    inside = ((points[:, :, 0] >= x0-.11) & (points[:, :, 0] <= x1+.11) &
              (points[:, :, 2] >= z0-.11) & (points[:, :, 2] <= z1+.11)).all(axis=1)
    if 'minY' in review:
        inside &= (points[:, :, 1] >= review['minY']).all(axis=1)
    if 'maxY' in review:
        inside &= (points[:, :, 1] <= review['maxY']).all(axis=1)
    return inside


def nearest_grid_seed(triangles, grid, first_indices):
    # Only admit a reviewed start surface at the route's actual height and XZ.
    relative = triangles - grid
    cross = (relative[:, :, 0] * np.roll(relative[:, :, 2], -1, axis=1) -
             relative[:, :, 2] * np.roll(relative[:, :, 0], -1, axis=1))
    area = cross.sum(axis=1)
    weights = np.roll(cross, 1, axis=1) / np.where(abs(area) > 1e-6, area, 1)[:, None]
    height_error = abs((weights * relative[:, :, 1]).sum(axis=1))
    hits = np.flatnonzero((abs(area) > 1e-6) & (weights.min(axis=1) >= -1e-8) & (height_error < .25))
    if not len(hits):
        return None
    seed = min(hits, key=lambda i: (height_error[i], first_indices[i]))
    return height_error[seed], seed


def connected_faces(triangles, seed):
    admitted = np.zeros(len(triangles), dtype=bool)
    # One seed: stacked decks can both cover the same XZ. Traverse only shared
    # full 3-D edges, including UV seams with duplicated vertex indices.
    edges = defaultdict(list)
    by_face = []
    for i, tri in enumerate(triangles):
        vertices = [tuple(v) for v in tri]
        face_edges = [tuple(sorted((vertices[j-1], vertices[j]))) for j in range(3)]
        by_face.append(face_edges)
        for key in face_edges:
            edges[key].append(i)
    pending = [seed]
    while pending:
        i = pending.pop()
        if not admitted[i]:
            admitted[i] = True
            for key in by_face[i]:
                pending.extend(edges.pop(key, ()))
    return admitted


def build_course(track, source, folder, exceptions, stats, *, source_format='rho'):
    grid = json.loads((folder/'route.json').read_bytes())['points'][0]['p']
    reviewed = {e['node']: e for e in exceptions}
    used = set()
    meshes = defaultdict(list)

    grid_candidate = None

    def emit(row, kind, mask, provenance):
        boundaries = np.flatnonzero(np.diff(np.r_[False, mask, False]))
        for begin, end in boundaries.reshape(-1, 2):
            meshes[row['mesh']].append(dict(first=int(row['firstIndex'] + 3*begin), count=int(3*(end-begin)),
                                            kind=kind, node=row['node'][0], source=provenance))

    def collect(row, path, pos, ix, material, belongs_to_movable, gl, blob):
        nonlocal grid_candidate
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
        opaque = material.get('alphaMode', 'OPAQUE') == 'OPAQUE'
        legacy_material = opaque and not surface and tex in SOLID_TEXTURES | GRID_TEXTURES
        if not (manual or reset or legacy_material):
            # Source blending can be flattened to OPAQUE by the scene exporter.
            if (source_format != 'rho5' or not opaque or surface - {'bcharge'} or
                    not authored_ground(roads) or alpha_blended(path)):
                return
        if not reset and (belongs_to_movable or not static_path(path)):
            return
        points = pos[ix].astype(np.float64).reshape(-1, 3, 3)[:, :, [0, 2, 1]]
        points[:, :, 2] *= -1
        normal = np.cross(points[:, 1] - points[:, 0], points[:, 2] - points[:, 0])
        length = np.linalg.norm(normal, axis=1)
        valid = length > 1e-10
        floor = np.abs(normal[:, 1]) >= 0.65 * length
        masks = {}
        if reset:
            if manual:
                warnings.warn(f"{track} #{node}: reset overrides {manual['issue']} solid exception", stacklevel=2)
                used.add(node)
            emit(row, 'reset', valid, f"road:{row['propertyId']}")
            return
        if manual and 'railDeck' in manual:
            rail_ids = {a['value'] for road in roads for a in road['attributes'] if a['name'] == 'rail'}
            if tex != manual['texture'] or rail_ids != {manual['railDeck']} or not opaque or alpha_blended(path):
                raise ValueError(f'{track} #{node}: source changed for {manual}')
            underside = valid & reviewed_faces(points, manual) & (normal[:, 1] <= -0.65 * length)
            if underside.any():
                emit(row, 'excludeGround', underside, f"{manual['issue']}:road:{row['propertyId']}")
                used.add(node)
            return
        proxy = manual and manual.get('collisionProxy', False)
        if manual:
            if (tex != manual['texture'] or bool(roads) != manual.get('road', False) or surface or
                    material.get('alphaMode', 'OPAQUE') != manual.get('alphaMode', 'OPAQUE')):
                raise ValueError(f'{track} source changed for {manual}')
            if proxy and (source_format != manual.get('sourceFormat', 'rho5') or manual.get('kind') != 'ground' or
                          material.get('alphaMode') != 'MASK' or row['propertyId'] != manual['propertyId'] or
                          not authored_ground(roads) or alpha_blended(path) != manual.get('sourceBlend', False)):
                raise ValueError(f'{track} #{node}: source changed for collision proxy')
            # Bounds only select complete original faces, with tolerance for the
            # audit's one-decimal coordinates. The bounds never become geometry.
            inside = reviewed_faces(points, manual)
            masks = {'ground': valid & inside & floor, 'wall': valid & inside & ~floor}
            if 'kind' in manual:
                masks = {manual['kind']: masks[manual['kind']]}
        elif legacy_material and tex in GRID_TEXTURES:
            eligible = valid & floor
            triangles = points[eligible]
            first_indices = row['firstIndex'] + 3 * np.flatnonzero(eligible)
            candidate = nearest_grid_seed(triangles, grid, first_indices)
            if candidate is not None:
                error, seed = candidate
                key = (error, node, row['mesh'], first_indices[seed])
                if grid_candidate is None or key < grid_candidate[0]:
                    grid_candidate = key, row, eligible, triangles, seed
            return
        else:
            masks = {'ground': valid & floor}
            if legacy_material:
                masks['wall'] = valid & ~floor
        if manual and manual.get('alphaMode') == 'MASK':
            # Never fall back to the full render plane for an unsupported material.
            pbr = material['pbrMetallicRoughness']
            info = pbr['baseColorTexture']
            texture = gl['textures'][info['index']]
            prim, = gl['meshes'][row['mesh']]['primitives']
            if (material.get('extensions') != {'KHR_materials_unlit': {}} or
                    material['alphaMode'] != 'MASK' or set(info) != {'index'} or set(texture) != {'source'}
                    or pbr.get('baseColorFactor', [1]*4)[3] != 1 or 'COLOR_0' in prim['attributes']):
                raise ValueError(f'{track} #{node}: unsupported texture alpha inputs')
            uri = gl['images'][texture['source']]['uri']
            texture_dir = folder.parent/'textures'
            fully_opaque = manual.get('fullyOpaque', False)
            cutoff = material.get('alphaCutoff', .5)
            if fully_opaque and not np.all(texture_alpha(texture_dir, uri) == 255):
                raise ValueError(f'{track} #{node}: expected fully opaque alpha for {uri}')
            if proxy and (cutoff <= 0 or not np.all(texture_alpha(texture_dir, uri) == 0)):
                raise ValueError(f'{track} #{node}: expected fully transparent alpha for collision proxy {uri}')
            full_faces = fully_opaque or proxy
            repeat_uv = manual.get('repeatUv', False)
            rects = () if full_faces else texture_rectangles(texture_dir, uri, cutoff, repeat=repeat_uv)
            uv_id = prim['attributes'].get('TEXCOORD_0')
            location = f"{track} / mesh {row['mesh']} / node {node}"
            try:
                if type(uv_id) is not int or uv_id < 0:
                    raise ValueError('invalid accessor index')
                coords = accessor(gl, blob, uv_id, 'VEC2')
                if coords.shape != (len(pos), 2):
                    raise ValueError('UV and POSITION vertex counts differ')
                uv = coords[ix].reshape(-1, 3, 2)
            except (IndexError, KeyError, TypeError, ValueError) as exc:
                raise ValueError(f"{location} / first {row['firstIndex']} / TEXCOORD_0 accessor {uv_id}: {exc}") from exc
            for kind, mask in masks.items():
                for face in np.flatnonzero(mask):
                    first = int(row['firstIndex'] + 3*face)
                    if not np.isfinite(uv[face]).all():
                        raise ValueError(f'{location} / first {first} / TEXCOORD_0 accessor {uv_id}: non-finite UV')
                    try:
                        polygons = ([[0, 0, 1, 0, 0, 1]] if full_faces else
                                    clipped_polygons(uv[face], rects, repeat=repeat_uv))
                    except ValueError as exc:
                        raise ValueError(f'{location} / first {first} / TEXCOORD_0 accessor {uv_id}: {exc}') from exc
                    if polygons:
                        entry = dict(first=first, count=3,
                            kind=kind, node=node, source=manual['issue'], clips=polygons)
                        if manual.get('overlay', False):
                            if not proxy or kind != 'ground':
                                raise ValueError(f'{track} #{node}: overlay requires a ground collision proxy')
                            entry['overlay'] = True
                        meshes[row['mesh']].append(entry)
                        used.add(node)
            return
        for kind, mask in masks.items():
            emit(row, kind, mask, manual['issue'] if manual else f"road:{row['propertyId']}")
            if manual and mask.any():
                used.add(node)

    evidence = export(source, folder/'track.gltf', visit_part=collect)
    if grid_candidate is not None:
        _, row, eligible, triangles, seed = grid_candidate
        admitted = np.zeros_like(eligible)
        admitted[eligible] = connected_faces(triangles, seed)
        emit(row, 'ground', admitted, f"road:{row['propertyId']}")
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
    other_sources = {track for track, row in tracks.items() if row.get('sourceFormat', 'rho') != 'rho'}
    exceptions = json.loads(EXCEPTIONS_PATH.read_bytes())
    result = {}
    stats = dict(roadParts=0, roadTriangles=0, movables=Counter())
    for track, row in sorted(tracks.items()):
        if track in other_sources or row['status'] != 'exported':
            continue
        source = args.unpacked/('track_'+row['source'])/'track.1s'
        meshes = build_course(track, source, ROOT/'public/assets/tracks'/track, exceptions.get(track, []), stats)
        if meshes:
            result[track] = meshes
    if exceptions.keys() - other_sources - result.keys():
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
