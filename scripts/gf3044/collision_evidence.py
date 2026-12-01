"""Bind GF3044 authored surface and movable declarations to a published static scene."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np

# Allow isolated (-I) execution with data directories outside the import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import kt_s1_parse as s
from scene import collect_parts


class SourceGraph(s.Graph):
    PARSERS = s.TRACK_PARSERS

    def __init__(self):
        super().__init__()
        self.spans = {}

    def read_object(self, reader):
        start = reader.pos
        obj = super().read_object(reader)
        if 'id' in obj:
            self.spans[id(obj['value'])] = [obj['id'], start, reader.pos - start]
        return obj

    def source(self, obj):
        return self.spans[id(obj)]


def properties(wire):
    return wire['value']['children'] if wire else []


def effective_texture(path):
    # A replacement texture also replaces its metadata, even for the same file name.
    for node in reversed(path):
        for slot in reversed(node['slots']):
            if slot and slot['value'].get('kind') == 'texture' and slot['value']['name']:
                return slot['value']
    return None


def movable(obj, graph):
    def describe(node):
        controllers = [graph.source(slot['value'])[0] for slot in node['slots'] if slot and
                       'base' in slot['value']]
        return {'source': graph.source(node), 'name': node['name'], 'basis': node['transform'],
                'position': node['position'], 'scale': node['scale'], 'enabled': node['nodeEnabled'],
                'controllers': controllers, 'properties': properties(node['additionalProperty']),
                'children': [describe(child['value']) for child in node['children']]}

    props = properties(obj['property'])
    types = [a['value'] for p in props if p['name'] == 'object' for a in p['attributes'] if a['name'] == 'type']
    return {'source': graph.source(obj), 'name': obj['name'], 'declaredTypes': types,
            'instanceOrdinal': obj['instanceOrdinal'], 'transform': obj['transform'],
            'properties': props, 'child': describe(obj['child']['value'])}


def accessor(gl, blob, index, kind):
    acc = gl['accessors'][index]
    view = gl['bufferViews'][acc['bufferView']]
    formats = {('VEC2', 5126): '<f4', ('VEC3', 5126): '<f4', ('SCALAR', 5123): '<u2', ('SCALAR', 5125): '<u4'}
    if (acc['type'] != kind or view['buffer'] != 0 or 'byteStride' in view or 'sparse' in acc):
        raise ValueError(f'unsupported GF3044 accessor {index}')
    width = {'VEC2': 2, 'VEC3': 3, 'SCALAR': 1}[kind]
    dtype = np.dtype(formats[(kind, acc['componentType'])])
    start, offset = view.get('byteOffset', 0), acc.get('byteOffset', 0)
    count = width * acc['count']
    if (min(start, offset, count, view['byteLength']) < 0 or start + view['byteLength'] > len(blob) or
            offset + count * dtype.itemsize > view['byteLength']):
        raise ValueError(f'GF3044 accessor {index} exceeds bufferView')
    values = np.frombuffer(blob, dtype=dtype, count=count, offset=start + offset)
    return values.reshape(-1, width) if width > 1 else values


def export(src, gltf, *, visit_part=None):
    data = src.read_bytes()
    rd = s.Reader(data)
    graph = SourceGraph()
    root = graph.read_object(rd)['value']
    if root.get('kind') != 'track' or rd.pos != len(data):
        raise ValueError('expected one complete TrackContainer')
    movable_nodes = set()
    if visit_part is not None:
        pending = [o['child']['value'] for o in root['trackObjects'] if o['kind'] == 'ToMovableObject']
        while pending:
            child = pending.pop()
            if id(child) not in movable_nodes:
                movable_nodes.add(id(child))
                pending.extend(c['value'] for c in child['children'])
    instances = defaultdict(list)
    groups, stats = collect_parts(root, src, 'track', trace=lambda key, path, owner: instances[key].append((path, owner)))
    document = gltf.read_bytes()
    gl = json.loads(document)
    blob = gltf.with_name('track.bin').read_bytes()
    if (len(groups) != len(gl['meshes']) or gl['buffers'] != [{'uri': 'track.bin', 'byteLength': len(blob)}]
            or gl['nodes'][0].get('rotation') != [-2**-.5, 0, 0, 2**-.5]):
        raise ValueError('expected matching GF3044 static scene')
    ranges = []
    for mesh, (key, parts) in enumerate(groups.items()):
        prim, = gl['meshes'][mesh]['primitives']
        pos = accessor(gl, blob, prim['attributes']['POSITION'], 'VEC3')
        indices = accessor(gl, blob, prim['indices'], 'SCALAR')
        if gl['materials'][prim['material']]['name'] != (key[0] or '__default__'):
            raise ValueError(f'material mismatch at mesh {mesh}')
        vertex = first = 0
        for part, (path, owner) in zip(parts, instances[key], strict=True):
            points, _, _, _, ix, _ = part
            count = len(ix)
            if (not np.array_equal(pos[vertex:vertex+len(points)], points.astype('<f4')) or
                    not np.array_equal(indices[first:first+count], ix + vertex)):
                raise ValueError(f'geometry mismatch at mesh {mesh}, index {first}')
            tex = effective_texture(path)
            prop = tex['property'] if tex else None
            roads = [p for p in properties(prop) if p['name'] == 'road']
            n = path[-1]
            geometry = n.get('geometry') or n['vertexData']
            ranges.append({'mesh': mesh, 'firstIndex': first, 'indexCount': count,
                           'node': graph.source(n), 'class': n['className'], 'path': [p['name'] for p in path],
                           'geometryId': geometry.get('id', geometry.get('ref')),
                           'texture': tex['name'] if tex else None, 'textureObject': graph.source(tex) if tex else None,
                           'propertyId': prop.get('id', prop.get('ref')) if prop else None,
                           'road': roads, 'movableId': graph.source(owner)[0] if owner else None})
            if visit_part is not None:
                visit_part(ranges[-1], path, pos, indices[first:first+count], gl['materials'][prim['material']],
                           id(n) in movable_nodes, gl, blob)
            vertex += len(points)
            first += count
        if vertex != len(pos) or first != len(indices):
            raise ValueError(f'incomplete mesh {mesh}')
    return {'version': 1, 'track': gltf.parent.name, 'containerName': root['name'], 'sourceSha256': sha256(data).hexdigest(),
            'gltfSha256': sha256(document).hexdigest(), 'bufferSha256': sha256(blob).hexdigest(),
            'renderStats': stats, 'movables': [movable(o, graph) for o in root['trackObjects']
                                              if o['kind'] == 'ToMovableObject'], 'ranges': ranges}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='unpacked track.1s')
    parser.add_argument('gltf', type=Path, help='published track.gltf next to track.bin')
    parser.add_argument('sidecar', type=Path)
    parser.add_argument('--check', action='store_true', help='compare evidence with the existing sidecar')
    args = parser.parse_args()
    result = export(args.source, args.gltf)
    # Keep each source range on its own line for review and reproducible diffs.
    def dump(value):
        return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))

    rows = result.pop('ranges')
    objects = result.pop('movables')
    text = (dump(result)[:-1] + ',\n"movables":[\n' + ',\n'.join(map(dump, objects)) +
            '\n],\n"ranges":[\n' + ',\n'.join(map(dump, rows)) + '\n]}\n')
    if args.check:
        if text != args.sidecar.read_text(encoding='utf-8'):
            raise SystemExit('source evidence differs from the sidecar')
    else:
        args.sidecar.write_text(text, encoding='utf-8')
    print(f'{len(objects)} movable declarations, {len(rows)} source ranges, verified all published positions and indices')


if __name__ == '__main__':
    main()
