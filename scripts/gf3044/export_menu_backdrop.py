"""Render the GF3044 CN event-garage backdrop at the two recorded menu poses."""

import argparse
import hashlib
import json
import struct
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree

import numpy as np
from PIL import Image

import kt_s1_parse as s1
from rho5_unpack import extract_payload, read_table
from scene import geometry, matrix


def source_payloads(archives, packages):
    result = {}
    for package, sources in packages.items():
        raw = (archives / package).read_bytes()
        entries = {entry['path']: entry for entry in read_table(raw, package, 'CN')}
        for source in sources:
            name = source['entry']
            data = extract_payload(raw, entries[name], 'CN')
            if len(data) != source['bytes'] or hashlib.sha256(data).hexdigest() != source['sha256']:
                raise ValueError(f'Source checksum mismatch for {package}/{name}')
            result[name] = data
    return result


def parse_scene(data):
    reader = s1.Reader(data)
    graph = s1.Graph()
    graph.PARSERS = s1.TRACK_PARSERS
    root = graph.read_object(reader)['value']
    if reader.pos != len(data) or root['className'] != 'Relement':
        raise ValueError('Expected a complete event-garage Relement scene')
    return root


def sample_plane(node, transform, time_ms):
    for slot in node['slots']:
        if not slot or slot['value'].get('className') != 'PrsTontroller':
            continue
        controller = slot['value']
        position = controller['position']['value']
        if position['keyType'] != 1 or controller['rotation'] or controller['scale']:
            raise ValueError(f'Unexpected position controller on {node["name"]}')
        keys = np.array([struct.unpack('<I3f', record) for record in position['records']])
        transform[:3, 3] = [np.interp(time_ms, keys[:, 0], keys[:, axis]) for axis in (1, 2, 3)]


def shot_meshes(root, textures, shot):
    rotation = np.array(shot['rotation'])
    translation = np.array(shot['translation'])
    meshes = []

    def visit(node, parent):
        local = matrix(node)
        if node['name'].startswith('Plane'):
            sample_plane(node, local, shot['planeTimeMs'])
        world = parent @ local
        if 'vertexData' in node:
            positions, _, uv, _, indices = geometry(node)
            vertices = np.array(positions) @ world[:3, :3].T + world[:3, 3]
            vertices = vertices @ rotation.T + translation
            if (vertices[:, 2] <= 0).any():
                raise ValueError(f'Backdrop plane crosses the camera: {node["name"]}')
            texture = next(slot['value']['name'] for slot in node['slots']
                           if slot and slot['value'].get('kind') == 'texture')
            meshes.append((vertices, np.array(uv), indices.reshape(-1, 3), textures[texture]))
        for child in node['children']:
            visit(child['value'], world)

    visit(root, np.eye(4))
    return meshes


def bilinear(texture, uv):
    size = np.array(texture.shape[1::-1])
    texels = np.clip(uv * size - .5, 0, size - 1)
    low = texels.astype(int)
    high = np.minimum(low + 1, size - 1)
    x, y = low.T
    next_x, next_y = high.T
    dx, dy = (texels - low).T[:, :, None]
    top = texture[y, x] * (1 - dx) + texture[y, next_x] * dx
    bottom = texture[next_y, x] * (1 - dx) + texture[next_y, next_x] * dx
    return top * (1 - dy) + bottom * dy


def draw_mesh(frame, depth, mesh, focal_pixels, opaque):
    vertices, uv, indices, texture = mesh
    height, width = depth.shape
    screen = vertices[:, :2] / vertices[:, 2:] * focal_pixels + (width / 2, height / 2)
    # Triangles share edges. Blend a translucent plane's shared pixel only once.
    written = np.zeros_like(depth, dtype=bool) if not opaque else None
    for tri in indices:
        corners = screen[tri]
        x0, y0 = np.maximum(np.ceil(corners.min(axis=0) - .5).astype(int), 0)
        x1, y1 = np.minimum(np.floor(corners.max(axis=0) - .5).astype(int) + 1, (width, height))
        if x0 >= x1 or y0 >= y1:
            continue
        y, x = np.mgrid[y0:y1, x0:x1]
        points = np.stack((x + .5, y + .5, np.ones_like(x)), axis=-1)
        barycentric = points @ np.linalg.inv(np.column_stack((corners, np.ones(3))))
        inside = np.all(barycentric >= -1e-7, axis=-1)
        rows, cols = y[inside], x[inside]
        weighted = barycentric[inside] / vertices[tri, 2]
        z = 1 / weighted.sum(axis=-1)
        visible = z < depth[rows, cols]
        if written is not None:
            visible &= ~written[rows, cols]
        rows, cols = rows[visible], cols[visible]
        z = z[visible]
        rgba = bilinear(texture, (weighted[visible] @ uv[tri]) * z[:, None])
        if opaque:
            depth[rows, cols] = z
            frame[rows, cols] = rgba[:, :3]
        else:
            written[rows, cols] = True
            alpha = rgba[:, 3:] / 255
            frame[rows, cols] = rgba[:, :3] * alpha + frame[rows, cols] * (1 - alpha)


def render(root, textures, shot, viewport, vignette):
    width, height = viewport
    frame = np.zeros((height, width, 3), dtype=np.float32)
    depth = np.full((height, width), np.inf, dtype=np.float32)
    meshes = shot_meshes(root, textures, shot)
    opaque, transparent = [], []
    for mesh in meshes:
        (opaque if mesh[3][:, :, 3].min() == 255 else transparent).append(mesh)
    for mesh in opaque:
        draw_mesh(frame, depth, mesh, shot['focalPixels'], True)
    for mesh in sorted(transparent, key=lambda mesh: -mesh[0][:, 2].mean()):
        draw_mesh(frame, depth, mesh, shot['focalPixels'], False)
    if shot['vignette']:
        layer = np.asarray(vignette.resize((width, height), Image.Resampling.BILINEAR))
        alpha = layer[:, :, 3:] / 255
        frame = frame * (1 - alpha) + layer[:, :, :3] * alpha
    return Image.fromarray(np.floor(frame + .5).astype(np.uint8))


def export(archives, manifest, check):
    spec = json.loads(manifest.read_text())
    data = source_payloads(archives, spec['packages'])
    selector = spec['selection']
    config = ElementTree.fromstring(data[selector['entry']])
    event = config.find(f'content[@name="{selector["name"]}"]')
    if event is None or event.get('value') != selector['value'] or event.get('openPeriod') != '*~*':
        raise ValueError('GF3044 CN event-garage selector differs from the recorded scene')
    scene_path = Path(spec['scene'])
    root = parse_scene(data[spec['scene']])
    textures = {Path(name).stem: np.array(Image.open(BytesIO(raw)).convert('RGBA'))
                for name, raw in data.items() if Path(name).parent == scene_path.parent and name.endswith('.png')}
    vignette = Image.open(BytesIO(data[spec['vignette']])).convert('RGBA')
    for shot in spec['shots'].values():
        frame = render(root, textures, shot, spec['viewport'], vignette)
        target = manifest.with_name(shot['image'])
        pixels = frame.tobytes()
        if hashlib.sha256(pixels).hexdigest() != shot['rgbSha256']:
            raise ValueError(f'Rebuilt scanlines differ for {target.name}')
        if check:
            with Image.open(target) as saved:
                if saved.size != frame.size or saved.convert('RGB').tobytes() != pixels:
                    raise ValueError(f'Saved image differs for {target.name}')
        else:
            frame.save(target, lossless=True)
        print(f'{"Verified" if check else "Exported"} {target.name} {frame.width}×{frame.height}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archives', type=Path, required=True, help='GF3044 CN Data or archive directory')
    parser.add_argument('--manifest', type=Path, default=Path(__file__).resolve().parents[2] /
                        'public/assets/ui/gf3044/menu-backdrop/manifest.json')
    parser.add_argument('--check', action='store_true', help='Compare rebuilt and shipped RGB pixels')
    args = parser.parse_args()
    export(args.archives, args.manifest, args.check)
