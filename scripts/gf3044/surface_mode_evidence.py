#!/usr/bin/env python3
"""Reproduce GF3044 authored road-surface and native mode evidence.

The exporter validates every source range against the published glTF/bin,
then records two representative ground triangles plus a non-mode control.
Only ``dirt`` and ``slip`` are emitted in the compact non-zero mode ranges.
``jump``, ``pit`` and ``bcharge`` enter event branches in 0xA34B40 and are not
treated as surface-mode tokens.
"""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from collision_evidence import accessor, export


PROJECT = Path(__file__).resolve().parents[2]
EVIDENCE = PROJECT / 'docs/research/gf3044-surface-mode/evidence.json'

MODE_BY_SURFACE = {'dirt': 1, 'slip': 2}
EVENT_BY_SURFACE = {'점프': 'jump', 'pit': 'pit', 'bcharge': 'bcharge'}

NATIVE_CONTRACT = {
    'dumpSha256': '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f',
    'surfacePropertyKey': '0x102afe8',
    'materialReader': '0x969c20',
    'triangleSurfaceSlot': '0x96a420: triangle+0x40 <- surfaceDef',
    'queryResultCopy': '0x9682d0: result+0x1c..0x28 <- triangle+0x40..0x4c',
    'kartSurfaceSlot': '0xa37420: this+0x18c <- queryResult+0x1c',
    'surfaceGetter': '0x956410: this+0x18c ? [surfaceDef+4] : 0',
    'frameModeSwitch': '0xa34b40',
    'modeSetter': '0xa43680: this+0x1d0 <- argument',
    'forceModeIndex': '0xa39040: this+0xc98 + this+0x1d0*0x58',
    'modeBySurface': MODE_BY_SURFACE,
    'eventSurfaces': EVENT_BY_SURFACE,
    'stringAddresses': {
        '점프': '0x102f9dc',
        'dirt': '0x102f9e4',
        'slip': '0x102f9f0',
        'pit': '0x102f9fc',
        'bcharge': '0x102fa04',
    },
}

SAMPLES = (
    {
        'name': 'village_base',
        'track': 'village_R14',
        'source': ('gf3044-ui/native-course-cache/rho5/'
                   'a837f310142e61ddf82977ce14c2920dfcf846e0abba531f80b094641e5c5f4e/'
                   'unpacked/track_village_R14/track.1s'),
        'gltf': 'public/assets/tracks/village_R14/track.gltf',
        'mesh': 41,
        'firstIndex': 0,
        'indexCount': 300,
        'triangleOrdinal': 4,
        'expectedSurface': None,
    },
    {
        'name': 'factory_slip',
        'track': 'factory_I02',
        'source': 'gf-tracks-cache/unpacked/track_factory_I02/track.1s',
        'gltf': 'public/assets/tracks/factory_I02/track.gltf',
        'mesh': 28,
        'firstIndex': 12,
        'indexCount': 63,
        'triangleOrdinal': 0,
        'expectedSurface': 'slip',
    },
    {
        'name': 'village_bcharge_control',
        'track': 'village_R14',
        'source': ('gf3044-ui/native-course-cache/rho5/'
                   'a837f310142e61ddf82977ce14c2920dfcf846e0abba531f80b094641e5c5f4e/'
                   'unpacked/track_village_R14/track.1s'),
        'gltf': 'public/assets/tracks/village_R14/track.gltf',
        'mesh': 105,
        'firstIndex': 0,
        'indexCount': 69,
        'triangleOrdinal': 0,
        'expectedSurface': 'bcharge',
    },
)


def default_work_root():
    for parent in PROJECT.parents:
        candidate = parent / 'work'
        if candidate.is_dir():
            return candidate
    raise FileNotFoundError('could not locate the read-only work/ directory')


def road_surface(range_row):
    for road in range_row['road']:
        for attribute in road['attributes']:
            if attribute['name'] == 'surface':
                return attribute['value']
    return None


def surface_effect(surface):
    if surface in MODE_BY_SURFACE:
        return {'kind': 'mode', 'mode': MODE_BY_SURFACE[surface]}
    if surface in EVENT_BY_SURFACE:
        return {'kind': 'event', 'event': EVENT_BY_SURFACE[surface]}
    if surface in (None, ''):
        return {'kind': 'default', 'directModeWrite': 0}
    # The native switch has a default mode-0 write, but these authored tokens
    # also feed separate rail/reset/landing systems and must not be guessed as
    # mode 1/2. Keep them out of the transportable non-zero ranges.
    return {'kind': 'fallthrough', 'directModeWrite': 0}


def node_matrix(node):
    translation = np.asarray(node.get('translation', (0.0, 0.0, 0.0)), dtype=np.float64)
    scale = np.asarray(node.get('scale', (1.0, 1.0, 1.0)), dtype=np.float64)
    x, y, z, w = node.get('rotation', (0.0, 0.0, 0.0, 1.0))
    rotation = np.array([
        [1 - 2 * (y*y + z*z), 2 * (x*y - z*w), 2 * (x*z + y*w)],
        [2 * (x*y + z*w), 1 - 2 * (x*x + z*z), 2 * (y*z - x*w)],
        [2 * (x*z - y*w), 2 * (y*z + x*w), 1 - 2 * (x*x + y*y)],
    ])
    matrix = np.eye(4)
    matrix[:3, :3] = rotation * scale
    matrix[:3, 3] = translation
    return matrix


def world_matrix(gl, mesh_index):
    parents = {}
    for node_index, node in enumerate(gl['nodes']):
        for child in node.get('children', ()):
            parents[child] = node_index
    matches = [i for i, node in enumerate(gl['nodes']) if node.get('mesh') == mesh_index]
    if len(matches) != 1:
        raise ValueError(f'expected one node for mesh {mesh_index}, found {len(matches)}')
    chain = []
    node_index = matches[0]
    while True:
        chain.append(node_index)
        if node_index not in parents:
            break
        node_index = parents[node_index]
    matrix = np.eye(4)
    for node_index in reversed(chain):
        matrix = matrix @ node_matrix(gl['nodes'][node_index])
    return matrix


def transformed_triangle(gl, mesh_index, vertices):
    matrix = world_matrix(gl, mesh_index)
    linear = matrix[:3, :3]
    world = np.column_stack((vertices, np.ones(3))) @ matrix.T
    world = world[:, :3]
    normal = np.cross(world[1] - world[0], world[2] - world[0])
    length = np.linalg.norm(normal)
    if length == 0:
        raise ValueError('degenerate sampled triangle')
    normal /= length
    return world, normal


def material_image(gl, mesh_index):
    primitive, = gl['meshes'][mesh_index]['primitives']
    material = gl['materials'][primitive['material']]
    texture_index = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image_index = gl['textures'][texture_index]['source']
    return gl['images'][image_index]['uri']


def capture_triangle(case, range_row, positions, indices, gl, blob):
    primitive, = gl['meshes'][case['mesh']]['primitives']
    uv = accessor(gl, blob, primitive['attributes']['TEXCOORD_0'], 'VEC2')
    offset = case['triangleOrdinal'] * 3
    if offset + 3 > len(indices):
        raise ValueError(f"{case['name']}: triangle ordinal outside selected range")
    triangle_indices = indices[offset:offset + 3]
    local = positions[triangle_indices].astype(np.float64)
    world, normal = transformed_triangle(gl, case['mesh'], local)
    surface = road_surface(range_row)
    if surface != case['expectedSurface']:
        raise ValueError(f"{case['name']}: expected surface {case['expectedSurface']!r}, got {surface!r}")
    return {
        'name': case['name'],
        'track': case['track'],
        'source': case['source'],
        'sourceRange': {
            'mesh': range_row['mesh'],
            'firstIndex': range_row['firstIndex'],
            'indexCount': range_row['indexCount'],
            'node': range_row['node'],
            'class': range_row['class'],
            'path': range_row['path'],
            'geometryId': range_row['geometryId'],
            'texture': range_row['texture'],
            'textureObject': range_row['textureObject'],
            'textureImage': material_image(gl, case['mesh']),
            'propertyId': range_row['propertyId'],
            'road': range_row['road'],
            'surface': surface,
            'effect': surface_effect(surface),
        },
        'triangle': {
            'ordinalInRange': case['triangleOrdinal'],
            'meshTriangleIndex': range_row['firstIndex'] // 3 + case['triangleOrdinal'],
            'indices': triangle_indices.tolist(),
            'uv': uv[triangle_indices].tolist(),
            'localVertices': local.tolist(),
            'worldVertices': world.tolist(),
            'localCentroid': local.mean(axis=0).tolist(),
            'worldCentroid': world.mean(axis=0).tolist(),
            'worldNormal': normal.tolist(),
        },
    }


def build_evidence(work_root):
    grouped = defaultdict(list)
    for case in SAMPLES:
        grouped[(case['track'], case['source'], case['gltf'])].append(case)

    cases = {}
    mode_ranges = {}
    observed_tokens = {}
    asset_hashes = {}
    for (track, source_name, gltf_name), track_cases in grouped.items():
        source = work_root / source_name
        gltf = PROJECT / gltf_name
        pending = {(c['mesh'], c['firstIndex'], c['indexCount']): c for c in track_cases}
        captured = {}

        def visit(range_row, path, positions, indices, material, movable, gl, blob):
            key = (range_row['mesh'], range_row['firstIndex'], range_row['indexCount'])
            case = pending.get(key)
            if case is not None:
                if case['name'] in captured:
                    raise ValueError(f"duplicate source range for {case['name']}")
                captured[case['name']] = capture_triangle(
                    case, range_row, positions, indices, gl, blob,
                )

        result = export(source, gltf, visit_part=visit)
        missing = set(c['name'] for c in track_cases) - set(captured)
        if missing:
            raise ValueError(f'{track}: source ranges not found for {sorted(missing)}')
        for case in track_cases:
            item = captured[case['name']]
            item['sourceSha256'] = result['sourceSha256']
            item['gltfSha256'] = result['gltfSha256']
            item['bufferSha256'] = result['bufferSha256']
            cases[case['name']] = item

        rows = []
        tokens = Counter()
        for range_row in result['ranges']:
            surface = road_surface(range_row)
            if surface is not None:
                tokens[surface] += 1
            if surface in MODE_BY_SURFACE:
                rows.append({
                    'mesh': range_row['mesh'],
                    'firstIndex': range_row['firstIndex'],
                    'indexCount': range_row['indexCount'],
                    'surface': surface,
                    'mode': MODE_BY_SURFACE[surface],
                })
        mode_ranges[track] = sorted(rows, key=lambda row: (
            row['mesh'], row['firstIndex'], row['indexCount'],
        ))
        observed_tokens[track] = dict(sorted(tokens.items()))
        asset_hashes[track] = {
            'source': source_name,
            'sourceSha256': result['sourceSha256'],
            'gltf': gltf_name,
            'gltfSha256': result['gltfSha256'],
            'bufferSha256': result['bufferSha256'],
        }

    return {
        'formatVersion': 1,
        'nativeContract': NATIVE_CONTRACT,
        'assetHashes': dict(sorted(asset_hashes.items())),
        'cases': [cases[case['name']] for case in SAMPLES],
        'modeRanges': dict(sorted(mode_ranges.items())),
        'observedSurfaceTokens': dict(sorted(observed_tokens.items())),
        'missingEvidence': {
            'dynamicQueryPriority': (
                '0x969720 can replace a first spatial hit with a nearer second hit; '
                'that path zeroes queryResult+0x1c. No GF3044 live trace yet proves '
                'which hit wins at the sampled village/factory contact points.'
            ),
            'routeLocation': (
                'The face locations are source-space centroids. A normal-race replay '
                'has not yet been matched to these exact triangles.'
            ),
            'defaultPhysics': (
                'This artifact is evidence only. No runtime sampler or force kernel '
                'was changed.'
            ),
        },
    }


def format_evidence(document):
    return json.dumps(document, ensure_ascii=False, allow_nan=False, indent=2) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work-root', type=Path, help='directory containing the read-only caches')
    parser.add_argument('--out', type=Path, default=EVIDENCE)
    parser.add_argument('--check', action='store_true', help='compare with the checked-in evidence')
    args = parser.parse_args()
    work_root = (args.work_root or default_work_root()).resolve()
    text = format_evidence(build_evidence(work_root))
    if args.check:
        if text != args.out.read_text(encoding='utf-8'):
            raise SystemExit(f'evidence differs from {args.out}')
    else:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, encoding='utf-8')
    document = json.loads(text)
    print(f'{len(document["cases"])} face samples, '
          f'{sum(map(len, document["modeRanges"].values()))} non-zero mode ranges, '
          f'all source positions/indices verified for {len(document["assetHashes"])} tracks')


if __name__ == '__main__':
    main()
