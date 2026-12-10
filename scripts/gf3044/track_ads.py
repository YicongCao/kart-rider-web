#!/usr/bin/env python3
"""Restore legacy track billboard textures from the client PPL archive.

The legacy village glTF predates the RHO5 exporter and has no texture for the
six ad_* materials.  The Chinese client ships those images in zeta_cn_ppl.rho
under ingame/<campaign>/<theme>/.  ppl.bml selects the active campaign; this
tool reads that selection, extracts the same-named PNGs and patches the glTF.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import struct
import sys

from rho_extract import RhoArchive


AD_MATERIALS = (
    'ad_board_a',
    'ad_board_b',
    'ad_board_c',
    'ad_start',
    'ad_fence_a',
    'ad_fence_b',
)
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'


class Reader:
    def __init__(self, data):
        self.data = data
        self.pos = 0

    def take(self, size):
        end = self.pos + size
        if end > len(self.data):
            raise ValueError(f'truncated ppl.bml at {self.pos:#x}')
        value = self.data[self.pos:end]
        self.pos = end
        return value

    def u32(self):
        return struct.unpack('<I', self.take(4))[0]

    def string(self):
        size = self.u32()
        if size > 1_000_000:
            raise ValueError(f'invalid ppl.bml string length {size}')
        return self.take(size * 2).decode('utf-16-le')


def parse_node(reader):
    node = {'tag': reader.string(), 'text': reader.string(), 'attrs': {}, 'children': []}
    for _ in range(reader.u32()):
        key = reader.string()
        node['attrs'][key] = reader.string()
    for _ in range(reader.u32()):
        node['children'].append(parse_node(reader))
    return node


def parse_ppl(data):
    reader = Reader(data)
    root = parse_node(reader)
    if reader.pos != len(data):
        raise ValueError(f'ppl.bml: {len(data) - reader.pos} trailing bytes')
    if root['tag'] != 'pplGeneral':
        raise ValueError(f"ppl.bml: unexpected root {root['tag']!r}")
    return root


def selected_ingame(root):
    groups = [child for child in root['children']
              if child['tag'] == 'pplGroup' and child['attrs'].get('groupName') == 'ingame']
    if len(groups) != 1:
        raise ValueError(f'ppl.bml: expected one ingame group, found {len(groups)}')
    enabled = []
    for child in groups[0]['children']:
        if child['tag'] != 'ppl' or child['attrs'].get('enable', '').casefold() != 'true':
            continue
        folder = child['attrs'].get('folderName')
        if not folder:
            raise ValueError('ppl.bml: enabled ingame entry has no folderName')
        try:
            weight = int(child['attrs'].get('weight', '0'))
        except ValueError as error:
            raise ValueError(f'ppl.bml: invalid weight for {folder}') from error
        enabled.append((weight, folder, child['attrs'].get('pplTitle', folder)))
    if not enabled:
        raise ValueError('ppl.bml: no enabled ingame campaign')
    top = max(weight for weight, _, _ in enabled)
    winners = [(folder, title) for weight, folder, title in enabled if weight == top]
    if len(winners) != 1:
        raise ValueError(f'ppl.bml: ambiguous ingame campaigns at weight {top}: {winners}')
    return winners[0]


def png_size(data, name):
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b'IHDR':
        raise ValueError(f'{name}: not a PNG')
    width, height = struct.unpack('>II', data[16:24])
    if not width or not height:
        raise ValueError(f'{name}: empty PNG')
    return width, height


def extract_ads(archive_path, destination):
    raw = archive_path.read_bytes()
    archive = RhoArchive(archive_path)
    entries = {entry['path'].replace('\\', '/'): entry for entry in archive.entries()}
    if 'ppl.bml' not in entries:
        raise ValueError(f'{archive_path.name}: missing ppl.bml')
    campaign, title = selected_ingame(parse_ppl(
        archive.read_entry(entries['ppl.bml']['index'], entries['ppl.bml']['key'],
                           entries['ppl.bml']['size'])))
    destination.mkdir(parents=True, exist_ok=True)
    result = {}
    for material in AD_MATERIALS:
        member = f'ingame/{campaign}/village/{material}.png'
        entry = entries.get(member)
        if entry is None:
            raise ValueError(f'{archive_path.name}: missing {member}')
        data = archive.read_entry(entry['index'], entry['key'], entry['size'])
        width, height = png_size(data, member)
        (destination / f'{material}.png').write_bytes(data)
        result[material] = {
            'member': member,
            'bytes': len(data),
            'width': width,
            'height': height,
            'sha256': sha256(data).hexdigest(),
        }
    return {
        'archive': str(archive_path),
        'archiveSha256': sha256(raw).hexdigest(),
        'campaign': campaign,
        'campaignTitle': title,
        'materials': result,
    }


def patch_gltf(gltf_path, texture_dir='track_textures'):
    gltf = json.loads(gltf_path.read_bytes())
    images = gltf.setdefault('images', [])
    textures = gltf.setdefault('textures', [])
    samplers = gltf.setdefault('samplers', [])

    def sampler(wrap_s):
        value = {'wrapS': wrap_s, 'wrapT': 33071}
        index = next((i for i, existing in enumerate(samplers) if existing == value), None)
        if index is None:
            index = len(samplers)
            samplers.append(value)
        return index

    clamp = sampler(33071)
    repeat_u = sampler(10497)
    materials = {}
    for index, material in enumerate(gltf.get('materials', [])):
        name = material.get('name')
        if name in AD_MATERIALS:
            if name in materials:
                raise ValueError(f'{gltf_path}: duplicate material {name}')
            materials[name] = (index, material)
    missing = [name for name in AD_MATERIALS if name not in materials]
    if missing:
        raise ValueError(f'{gltf_path}: missing materials {missing}')

    for name in AD_MATERIALS:
        uri = f'{texture_dir}/{name}.png'
        image_index = next((i for i, image in enumerate(images) if image.get('uri') == uri), None)
        if image_index is None:
            image_index = len(images)
            images.append({'uri': uri})
        texture_index = next((i for i, texture in enumerate(textures)
                              if texture.get('source') == image_index), None)
        if texture_index is None:
            texture_index = len(textures)
            textures.append({'source': image_index})
        textures[texture_index]['sampler'] = repeat_u if name.startswith('ad_fence_') else clamp
        material = materials[name][1]
        pbr = material.setdefault('pbrMetallicRoughness', {})
        pbr['baseColorTexture'] = {'index': texture_index}
        pbr['baseColorFactor'] = [1, 1, 1, 1]

    gltf_path.write_text(json.dumps(gltf, ensure_ascii=False, separators=(',', ':')))


def check_output(archive, gltf_path, texture_dir, texture_uri):
    parsed = RhoArchive(archive)
    entries = {entry['path'].replace('\\', '/'): entry for entry in parsed.entries()}
    campaign, title = selected_ingame(parse_ppl(
        parsed.read_entry(entries['ppl.bml']['index'], entries['ppl.bml']['key'],
                          entries['ppl.bml']['size'])))
    gltf = json.loads(gltf_path.read_bytes())
    by_name = {material.get('name'): material for material in gltf.get('materials', [])}
    for name in AD_MATERIALS:
        member = f'ingame/{campaign}/village/{name}.png'
        entry = entries.get(member)
        if entry is None:
            raise ValueError(f'{archive.name}: missing {member}')
        source = parsed.read_entry(entry['index'], entry['key'], entry['size'])
        destination = texture_dir / f'{name}.png'
        if not destination.is_file() or destination.read_bytes() != source:
            raise ValueError(f'{destination} does not match {member}')
        material = by_name.get(name)
        if material is None:
            raise ValueError(f'{gltf_path}: missing material {name}')
        pbr = material.get('pbrMetallicRoughness', {})
        texture = gltf['textures'][pbr['baseColorTexture']['index']]
        image = gltf['images'][texture['source']]
        if image.get('uri') != f'{texture_uri}/{name}.png':
            raise ValueError(f'{gltf_path}: wrong URI for {name}')
        if pbr.get('baseColorFactor') != [1, 1, 1, 1]:
            raise ValueError(f'{gltf_path}: {name} still uses a color tint')
    return campaign, title


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, help='client Data directory')
    parser.add_argument('--archive', type=Path, help='override zeta_cn_ppl.rho path')
    parser.add_argument('--gltf', type=Path, required=True)
    parser.add_argument('--texture-dir', type=Path, required=True)
    parser.add_argument('--texture-uri', default='track_textures',
                        help='glTF URI prefix for the extracted images')
    parser.add_argument('--check', action='store_true',
                        help='verify the archive mapping without writing')
    args = parser.parse_args()
    archive = args.archive or (args.data / 'zeta_cn_ppl.rho' if args.data else None)
    if archive is None:
        parser.error('provide --archive or --data')
    if args.check:
        campaign, title = check_output(archive, args.gltf, args.texture_dir, args.texture_uri)
        print(f'{archive.name} sha256 {sha256(archive.read_bytes()).hexdigest()}')
        print(f'ingame campaign: {campaign} ({title})')
        for material in AD_MATERIALS:
            member = f'ingame/{campaign}/village/{material}.png'
            print(f'{material}: {member}')
        return 0
    report = extract_ads(archive, args.texture_dir)
    patch_gltf(args.gltf, args.texture_uri)
    print(f"{report['archive']} sha256 {report['archiveSha256']}")
    print(f"ingame campaign: {report['campaign']} ({report['campaignTitle']})")
    for material, info in report['materials'].items():
        print(f"{material}: {info['member']} {info['width']}x{info['height']} "
              f"sha256 {info['sha256']}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
