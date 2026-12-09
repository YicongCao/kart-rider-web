#!/usr/bin/env python3
"""Batch-export GF3044 characters (model.1s + textures + driving clips) to Web glTF 2.0.

Reuses verified GF3044 character skinning, dual-bone weights, bone attachment table
(Bw: face/eyebrow/head -> bone5, handL -> bone9, handR -> bone14), body/face Fw/Dw
dye composition, and CharSequence keyframe decoding from kartemu char_gltf.py/char_pose.py
and repository export_karts.py / kt_s1_parse.py / rho5_unpack.py.

Key optimizations over per-character animation baking:
- Driving clips (f40, f41, f42, f45, f46) are deduplicated by content hash into
  shared raw-keyframe GLB files under public/assets/characters/animations/<hash>.glb.
- Composed body and face textures are deduplicated by content SHA-256 into
  public/assets/characters/textures/<hash>.png (no unused raw 0.png/1.png copies).
- Bone rest matrices are decomposed to glTF TRS so animated joint nodes stay
  strictly glTF 2.0 compliant.

Usage:
  python3 -I scripts/gf3044/export_characters.py \
    --character-rho5 ../../work/gf3044-ui/archives/character_00000.rho5 \
    --etc-rho5 ../../work/gf3044-ui/archives/etc_00000.rho5 \
    --zeta-rho5 ../../work/gf3044-ui/archives/zeta_00000.rho5 \
    [--out-dir public/assets/characters] \
    [--manifest docs/character-export/manifest.json] \
    [--only dao,dizni,bazzi]
"""
import argparse
from collections import defaultdict
from hashlib import sha256
import io
import json
import math
from pathlib import Path
import re
import struct
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import kt_s1_parse as S
import rho5_unpack as RHO5

REPO_ROOT = HERE.parents[1]
DEFAULT_OUT = REPO_ROOT / 'public' / 'assets' / 'characters'
DEFAULT_MANIFEST = REPO_ROOT / 'docs' / 'character-export' / 'manifest.json'

# Official Bw() rigid child attachment table:
# top_idx 1 (face), 2 (eyebrow/Relement), 3 (head) -> bone5; 4 (handL) -> bone9; 5 (handR) -> bone14
BONE_OF_CHILD = {1: 5, 2: 5, 3: 5, 4: 9, 5: 14}
DRIVING_CLIPS = ('f40', 'f41', 'f42', 'f45', 'f46')
ZUP_QUAT = [-0.7071067811865476, 0.0, 0.0, 0.7071067811865476]
EXPORTER_VERSION = 1
CLASSIC_BASE_MAX_ITEM_ID = 16


def dump_json(path: Path, obj, pretty: bool = False):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    text = json.dumps(
        obj,
        ensure_ascii=False,
        allow_nan=False,
        indent=2 if pretty else None,
        separators=None if pretty else (',', ':'),
    )
    tmp.write_text(text + '\n', encoding='utf-8')
    tmp.replace(path)


def unwrap(x):
    return x['value'] if isinstance(x, dict) and 'value' in x else x


def decode_xml_bytes(raw: bytes) -> str:
    if raw[:2] in (b'\xff\xfe', b'\xfe\xff'):
        return raw.decode('utf-16', errors='replace')
    return raw.decode('utf-8-sig', errors='replace')


def coerce_int(val) -> int | None:
    if val is None or val == '':
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def parse_argb_rgb(val: str | None) -> tuple[int, int, int] | None:
    if not val:
        return None
    parts = [int(x) for x in re.findall(r'-?\d+', val)]
    if len(parts) >= 4:
        return (parts[1] & 255, parts[2] & 255, parts[3] & 255)
    if len(parts) == 3:
        return (parts[0] & 255, parts[1] & 255, parts[2] & 255)
    return None


def rgb_to_hex(rgb: tuple[int, int, int] | None) -> str | None:
    if rgb is None:
        return None
    return f'#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}'


def parse_bml(data: bytes) -> dict:
    pos = 0

    def r_u32() -> int:
        nonlocal pos
        v = struct.unpack_from('<I', data, pos)[0]
        pos += 4
        return v

    def r_str() -> str:
        nonlocal pos
        n = r_u32()
        s = data[pos:pos + n * 2].decode('utf-16-le')
        pos += n * 2
        return s

    def r_node() -> dict:
        tag = r_str()
        text = r_str()
        ac = r_u32()
        attrs = {}
        for _ in range(ac):
            k = r_str()
            v = r_str()
            attrs[k] = v
        cc = r_u32()
        children = [r_node() for _ in range(cc)]
        return {'tag': tag, 'text': text, 'attrs': attrs, 'children': children}

    root = r_node()
    if pos != len(data):
        raise ValueError(f'BML trailing bytes: {len(data) - pos}')
    return root


def parse_s1_strict(data: bytes):
    r = S.Reader(data)
    g = S.Graph()
    root = g.read_object(r)
    if r.pos != len(data):
        raise ValueError(f'.1s trailing data @ {r.pos:#x} ({len(data) - r.pos} bytes)')
    return root


# ---- Math helpers ----
def mat3_to_quat(R: np.ndarray) -> np.ndarray:
    """Convert 3x3 right-handed orthogonal rotation matrix to unit quaternion [x, y, z, w]."""
    tr = R[0, 0] + R[1, 1] + R[2, 2]
    if tr > 0.0:
        s = math.sqrt(tr + 1.0) * 2.0
        w = 0.25 * s
        x = (R[2, 1] - R[1, 2]) / s
        y = (R[0, 2] - R[2, 0]) / s
        z = (R[1, 0] - R[0, 1]) / s
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = math.sqrt(max(1e-12, 1.0 + R[0, 0] - R[1, 1] - R[2, 2])) * 2.0
        w = (R[2, 1] - R[1, 2]) / s
        x = 0.25 * s
        y = (R[0, 1] + R[1, 0]) / s
        z = (R[0, 2] + R[2, 0]) / s
    elif R[1, 1] > R[2, 2]:
        s = math.sqrt(max(1e-12, 1.0 + R[1, 1] - R[0, 0] - R[2, 2])) * 2.0
        w = (R[0, 2] - R[2, 0]) / s
        x = (R[0, 1] + R[1, 0]) / s
        y = 0.25 * s
        z = (R[1, 2] + R[2, 1]) / s
    else:
        s = math.sqrt(max(1e-12, 1.0 + R[2, 2] - R[0, 0] - R[1, 1])) * 2.0
        w = (R[1, 0] - R[0, 1]) / s
        x = (R[0, 2] + R[2, 0]) / s
        y = (R[1, 2] + R[2, 1]) / s
        z = 0.25 * s
    q = np.array([x, y, z, w], dtype=np.float64)
    n = np.linalg.norm(q)
    return q / n if n > 1e-12 else np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)


def clean_floats(vals) -> list[float]:
    out = []
    for v in vals:
        fv = float(v)
        if not math.isfinite(fv):
            raise ValueError(f'Non-finite float encountered: {fv}')
        out.append(0.0 if abs(fv) < 1e-12 else fv)
    return out


def compose_transform(basis, pos, scale) -> np.ndarray:
    m = np.eye(4, dtype=np.float64)
    for i in range(3):
        for j in range(3):
            m[i, j] = basis[i][j] * scale[j]
    m[:3, 3] = pos
    return m


def node_matrix(n: dict) -> np.ndarray:
    tr = n.get('transform')
    if tr is None:
        return np.eye(4, dtype=np.float64)
    return compose_transform(
        tr['basis'],
        tr.get('translation', (0.0, 0.0, 0.0)),
        tr.get('scale', (1.0, 1.0, 1.0)),
    )


def m34_rows_to_m4(flat) -> np.ndarray:
    m = np.eye(4, dtype=np.float64)
    m[:3, :] = np.array(flat, dtype=np.float64).reshape(3, 4)
    return m


def mat4_to_gltf(m: np.ndarray) -> list[float]:
    return clean_floats(m.T.flatten().tolist())


def decompose_trs(m: np.ndarray) -> tuple[list[float], list[float], list[float]]:
    """Decompose rigid/affine 4x4 matrix (det > 0) into glTF T, R(xyzw), S."""
    t = m[:3, 3].astype(np.float64)
    a = m[:3, :3].astype(np.float64)
    sx = float(np.linalg.norm(a[:, 0]))
    sy = float(np.linalg.norm(a[:, 1]))
    sz = float(np.linalg.norm(a[:, 2]))
    if np.linalg.det(a) < 0:
        sx = -sx
    r = np.eye(3, dtype=np.float64)
    if abs(sx) > 1e-10:
        r[:, 0] = a[:, 0] / sx
    if abs(sy) > 1e-10:
        r[:, 1] = a[:, 1] / sy
    if abs(sz) > 1e-10:
        r[:, 2] = a[:, 2] / sz
    # Re-orthonormalize via SVD to prevent numerical drift
    u, _, vt = np.linalg.svd(r)
    r_ortho = u @ vt
    if np.linalg.det(r_ortho) < 0:
        u[:, -1] *= -1
        r_ortho = u @ vt
    q = mat3_to_quat(r_ortho)
    return clean_floats(t.tolist()), clean_floats(q.tolist()), clean_floats([sx, sy, sz])


def extract_kv(geo: dict):
    """Expand ReToonRigid geometry to per-corner positions, normals, uvs, indices."""
    positions, normals, uvs, indices = [], [], [], []
    P, N, T = geo['positions'], geo['normals'], geo['texcoords']
    for f in geo['faces']:
        start = len(positions)
        for k in range(3):
            tc = T[f['texcoord'][k]]
            p = P[f['position'][k]]
            nrm = N[tc['normalIndex']] if tc['normalIndex'] < len(N) else (0.0, 1.0, 0.0)
            positions.append(p)
            normals.append(nrm)
            uvs.append((tc['u'], tc['v']))
        if not f.get('winding'):
            indices.extend((start, start + 1, start + 2))
        else:
            indices.extend((start, start + 2, start + 1))
    return positions, normals, uvs, indices


# ---- Texture composition (official Fw/Dw vectorized NumPy) ----
def compose_dyed_png(
    base_bytes: bytes,
    overlay_bytes: bytes | None,
    primary_rgb: tuple[int, int, int],
    high_rgb: tuple[int, int, int],
) -> bytes:
    """Official Fw/Dw tint composition for body (0.png+1.png) and dual-layer face (f00_0+f00_1)."""
    body_img = Image.open(io.BytesIO(base_bytes)).convert('RGBA')
    body = np.array(body_img, dtype=np.int32)
    h, w, _ = body.shape
    br, bg, bb, ba = body[..., 0], body[..., 1], body[..., 2], body[..., 3]

    if overlay_bytes is not None:
        hi_img = Image.open(io.BytesIO(overlay_bytes)).convert('RGBA')
        if hi_img.size != (w, h):
            hi_img = hi_img.resize((w, h))
        hi = np.array(hi_img, dtype=np.int32)
        hr, hg, hb, ha = hi[..., 0], hi[..., 1], hi[..., 2], hi[..., 3]
        magenta = (hr == 255) & (hg == 0) & (hb == 255)
    else:
        hr = hg = hb = ha = np.zeros((h, w), dtype=np.int32)
        magenta = np.zeros((h, w), dtype=bool)

    def tr(a, b, m):
        return np.minimum(255, (a * (255 - m)) // 255 + (b * m) // 255)

    bright = (br > 0x7F) | (bg > 0x7F) | (bb > 0x7F)
    r0 = tr(primary_rgb[0], np.where(bright, high_rgb[0], br), ba)
    g0 = tr(primary_rgb[1], np.where(bright, high_rgb[1], bg), ba)
    b0 = tr(primary_rgb[2], np.where(bright, high_rgb[2], bb), ba)

    out_r = np.where(magenta, br, tr(r0, hr, ha))
    out_g = np.where(magenta, bg, tr(g0, hg, ha))
    out_b = np.where(magenta, bb, tr(b0, hb, ha))

    out = np.stack([out_r, out_g, out_b], axis=-1).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(out, mode='RGB').save(buf, format='PNG', optimize=True)
    return buf.getvalue()


def normalize_opaque_png(raw_bytes: bytes) -> bytes:
    """Convert single-layer face f00.png to clean opaque RGB PNG."""
    img = Image.open(io.BytesIO(raw_bytes)).convert('RGB')
    buf = io.BytesIO()
    img.save(buf, format='PNG', optimize=True)
    return buf.getvalue()


# ---- Minimal glTF 2.0 / GLB buffer builder ----
class BinBuilder:
    def __init__(self):
        self.bin = bytearray()
        self.buffer_views = []
        self.accessors = []

    def add_bv(self, data: bytes, target: int | None = None) -> int:
        while len(self.bin) % 4 != 0:
            self.bin.append(0)
        off = len(self.bin)
        self.bin.extend(data)
        bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target is not None:
            bv['target'] = target
        self.buffer_views.append(bv)
        return len(self.buffer_views) - 1

    def add_accessor(
        self,
        bv: int,
        component_type: int,
        count: int,
        acc_type: str,
        min_v=None,
        max_v=None,
    ) -> int:
        acc = {
            'bufferView': bv,
            'componentType': component_type,
            'count': count,
            'type': acc_type,
        }
        if min_v is not None:
            acc['min'] = min_v
        if max_v is not None:
            acc['max'] = max_v
        self.accessors.append(acc)
        return len(self.accessors) - 1


def build_glb_bytes(gltf_dict: dict, bin_bytes: bytes) -> bytes:
    json_bytes = json.dumps(gltf_dict, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_chunk = json_bytes + (b' ' * json_pad)

    bin_pad = (4 - (len(bin_bytes) % 4)) % 4
    bin_chunk = bytes(bin_bytes) + (b'\x00' * bin_pad)

    total_len = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)
    header = struct.pack('<4sII', b'glTF', 2, total_len)
    c0 = struct.pack('<II', len(json_chunk), 0x4E4F534A) + json_chunk
    c1 = struct.pack('<II', len(bin_chunk), 0x004E4942) + bin_chunk
    return header + c0 + c1


# ---- Shared Animation Bundle GLB Builder ----
def decode_vec3_keys(records: list[bytes]) -> tuple[np.ndarray, np.ndarray]:
    pairs = []
    for rec in records:
        t_ms = struct.unpack_from('<I', rec, 0)[0]
        v = struct.unpack_from('<3f', rec, 4)
        pairs.append((t_ms, v))
    pairs.sort(key=lambda x: x[0])
    # Deduplicate identical timestamps (keep last) so glTF input times are strictly increasing
    dedup = []
    for t_ms, v in pairs:
        if dedup and dedup[-1][0] == t_ms:
            dedup[-1] = (t_ms, v)
        else:
            dedup.append((t_ms, v))
    times = np.array([t / 1000.0 for t, _ in dedup], dtype='<f4')
    vals = np.array([v for _, v in dedup], dtype='<f4')
    return times, vals


def decode_rot_keys(records: list[bytes]) -> tuple[np.ndarray, np.ndarray]:
    # Official R1(): file order (w, x, y, z) -> glTF (x, y, z, w)
    pairs = []
    for rec in records:
        t_ms = struct.unpack_from('<I', rec, 0)[0]
        w, x, y, z = struct.unpack_from('<4f', rec, 4)
        n = math.sqrt(x * x + y * y + z * z + w * w)
        if n > 1e-12:
            x, y, z, w = x / n, y / n, z / n, w / n
        else:
            x, y, z, w = 0.0, 0.0, 0.0, 1.0
        pairs.append((t_ms, (x, y, z, w)))
    pairs.sort(key=lambda x: x[0])
    dedup = []
    for t_ms, q in pairs:
        if dedup and dedup[-1][0] == t_ms:
            dedup[-1] = (t_ms, q)
        else:
            dedup.append((t_ms, q))
    # Enforce hemisphere continuity between consecutive quaternions for clean shortest-arc slerp
    fixed_q = []
    prev = None
    for _, q in dedup:
        arr = np.array(q, dtype=np.float64)
        if prev is not None and float(np.dot(prev, arr)) < 0.0:
            arr = -arr
        prev = arr
        fixed_q.append(arr)
    times = np.array([t / 1000.0 for t, _ in dedup], dtype='<f4')
    vals = np.array(fixed_q, dtype='<f4')
    return times, vals


BONE_PARENTS_24 = (255, 0, 1, 2, 3, 4, 4, 6, 7, 8, 9, 4, 11, 12, 13, 14, 2, 16, 17, 18, 2, 20, 21, 22)


def build_shared_animation_glb(clip_payloads: dict[str, bytes]) -> tuple[bytes, dict]:
    """Build a standard glTF 2.0 GLB containing bone0..bone23 placeholders + raw-keyframe clips."""
    bb = BinBuilder()
    nodes = [{'name': f'bone{i}'} for i in range(24)]
    for i, p in enumerate(BONE_PARENTS_24):
        if i > 0 and p < 24:
            nodes[p].setdefault('children', []).append(i)

    time_accessor_cache: dict[bytes, int] = {}
    animations = []
    clip_meta = {}

    for clip_name in DRIVING_CLIPS:
        raw_clip = clip_payloads[clip_name]
        root = parse_s1_strict(raw_clip)
        seq = unwrap(root)
        if not isinstance(seq, dict) or seq.get('className') != 'CharSequence':
            raise ValueError(f'Clip {clip_name} is not CharSequence')
        channels_in = seq.get('channels') or []
        if len(channels_in) != 24:
            raise ValueError(f'Clip {clip_name} has {len(channels_in)} channels (expected 24)')
        span_ms = int(seq['header'][2]) if len(seq.get('header') or []) > 2 else 0

        gltf_channels = []
        gltf_samplers = []
        keyframe_total = 0

        for bone_idx, ch in enumerate(channels_in):
            prs = unwrap(ch)
            if not isinstance(prs, dict):
                continue
            for axis, path, comp, decoder in (
                ('position', 'translation', 'VEC3', decode_vec3_keys),
                ('rotation', 'rotation', 'VEC4', decode_rot_keys),
            ):
                curve = unwrap(prs.get(axis))
                if not isinstance(curve, dict) or not curve.get('records'):
                    continue
                times, vals = decoder(curve['records'])
                if len(times) == 0:
                    continue
                if not (np.isfinite(times).all() and np.isfinite(vals).all()):
                    raise ValueError(f'Non-finite keyframes in {clip_name} bone{bone_idx} {axis}')
                keyframe_total += len(times)
                t_bytes = times.tobytes()
                a_t = time_accessor_cache.get(t_bytes)
                if a_t is None:
                    bv_t = bb.add_bv(t_bytes)
                    a_t = bb.add_accessor(
                        bv_t, 5126, len(times), 'SCALAR',
                        clean_floats([float(times[0])]),
                        clean_floats([float(times[-1])]),
                    )
                    time_accessor_cache[t_bytes] = a_t
                bv_v = bb.add_bv(vals.tobytes())
                a_v = bb.add_accessor(bv_v, 5126, len(vals), comp)
                sampler_idx = len(gltf_samplers)
                gltf_samplers.append({
                    'input': a_t,
                    'output': a_v,
                    'interpolation': 'LINEAR',
                })
                gltf_channels.append({
                    'sampler': sampler_idx,
                    'target': {'node': bone_idx, 'path': path},
                })

        if not gltf_channels:
            raise ValueError(f'Clip {clip_name} produced 0 channels')
        animations.append({
            'name': clip_name,
            'channels': gltf_channels,
            'samplers': gltf_samplers,
        })
        clip_meta[clip_name] = {
            'spanMs': span_ms,
            'channels': len(gltf_channels),
            'keyframes': keyframe_total,
        }

    gltf = {
        'asset': {'version': '2.0', 'generator': 'gf3044-character-exporter'},
        'scene': 0,
        'scenes': [{'nodes': [0]}],
        'nodes': nodes,
        'animations': animations,
        'accessors': bb.accessors,
        'bufferViews': bb.buffer_views,
        'buffers': [{'byteLength': len(bb.bin)}],
    }
    return build_glb_bytes(gltf, bb.bin), clip_meta


# ---- Character glTF Builder (geometry + skeleton, shared textures & shared animations) ----
def build_character_gltf(
    model_bytes: bytes,
    body_tex_rel_uri: str,
    face_tex_rel_uri: str,
) -> tuple[dict, bytes, dict]:
    """Convert character model.1s -> glTF 2.0 dict + binary buffer + geometry stats."""
    root = parse_s1_strict(model_bytes)
    v = unwrap(root)

    rigid_records = []

    def walk_tree(n, m, top_idx):
        n = unwrap(n)
        m = m @ node_matrix(n)
        rec = {
            'name': n.get('name') or n.get('className') or 'node',
            'top': top_idx,
            'matrix': m,
            'children': [],
            'geo': None,
        }
        if n.get('geometry'):
            geo = unwrap(n['geometry'])
            if 'vertices' in geo:
                rigid_records.append((m, geo, 'skin', top_idx, rec['name']))
            else:
                rigid_records.append((m, geo, 'rigid', top_idx, rec['name']))
                rec['geo'] = geo
        for i, c in enumerate(n.get('children') or []):
            rec['children'].append(walk_tree(c, m, i if top_idx == 0 else top_idx))
        return rec

    tree = walk_tree(v, np.eye(4, dtype=np.float64), 0)
    skins = [r for r in rigid_records if r[2] == 'skin']
    if len(skins) != 1:
        raise ValueError(f'Expected exactly 1 skinned mesh, found {len(skins)}')
    body_geo = skins[0][1]
    bones = body_geo['bones']
    if len(bones) != 24:
        raise ValueError(f'Expected 24 bones, found {len(bones)}')

    bb = BinBuilder()
    gltf_nodes = []
    gltf_meshes = []
    gltf_images = [
        {'uri': body_tex_rel_uri},
        {'uri': face_tex_rel_uri},
    ]
    gltf_textures = [
        {'source': 0},
        {'source': 1},
    ]
    gltf_materials = [
        {
            'name': 'body',
            'pbrMetallicRoughness': {
                'baseColorTexture': {'index': 0},
                'metallicFactor': 0.0,
                'roughnessFactor': 1.0,
            },
            'extensions': {'KHR_materials_unlit': {}},
            'doubleSided': False,
        },
        {
            'name': 'face',
            'pbrMetallicRoughness': {
                'baseColorTexture': {'index': 1},
                'metallicFactor': 0.0,
                'roughnessFactor': 1.0,
            },
            'extensions': {'KHR_materials_unlit': {}},
            'doubleSided': False,
        },
    ]

    # ---- Skeleton nodes (24 bones with TRS so AnimationMixer targets are glTF 2.0 compliant) ----
    world_rest = {i: np.linalg.inv(m34_rows_to_m4(b['inverseBind'])) for i, b in enumerate(bones)}
    joint_nodes = []
    for i, b in enumerate(bones):
        p = b['parentIndex']
        local = world_rest[i] if (i == 0 or p >= 255 or p == i) else np.linalg.inv(world_rest[p]) @ world_rest[i]
        t, q, s = decompose_trs(local)
        node = {'name': f'bone{i}', 'translation': t, 'rotation': q}
        if any(abs(sv - 1.0) > 1e-5 for sv in s):
            node['scale'] = s
        gltf_nodes.append(node)
        joint_nodes.append(len(gltf_nodes) - 1)
    for i, b in enumerate(bones):
        p = b['parentIndex']
        if 0 < i and p < 255 and p != i:
            gltf_nodes[p].setdefault('children', []).append(joint_nodes[i])

    # ---- Skinned body mesh ----
    verts, wedges, tris = body_geo['vertices'], body_geo['wedges'], body_geo['triangles']
    P, N, UV, J, W, I = [], [], [], [], [], []
    for tri in tris:
        start = len(P)
        for k in range(3):
            wi = tri['wedge'][k]
            w = wedges[wi] if wi < len(wedges) else None
            vt = verts[tri['position'][k]]
            P.append(vt['position'])
            N.append(vt.get('normal') or (0.0, 1.0, 0.0))
            UV.append((w['u'], w['v']) if w else (0.0, 0.0))
            b0 = int(vt['bone0'])
            b1_raw = int(vt['bone1'])
            b1 = b1_raw if b1_raw < len(bones) else b0
            if b0 >= len(bones):
                raise ValueError(f'bone0 out of range: {b0}')
            w0 = max(0.0, min(1.0, float(vt['weight0'])))
            w1 = 1.0 - w0
            J.append((b0, b1, 0, 0))
            W.append((w0, w1, 0.0, 0.0))
        I.extend((start, start + 1, start + 2))

    Pdata = np.array(P, dtype='<f4')
    Ndata = np.array(N, dtype='<f4')
    UVdata = np.array(UV, dtype='<f4')
    Jdata = np.array(J, dtype='<u2')
    Wdata = np.array(W, dtype='<f4')
    Idata = np.array(I, dtype='<u4')
    if not (np.isfinite(Pdata).all() and np.isfinite(Ndata).all() and np.isfinite(UVdata).all() and np.isfinite(Wdata).all()):
        raise ValueError('Non-finite vertex data in skinned body mesh')

    bv_p = bb.add_bv(Pdata.tobytes(), 34962)
    bv_n = bb.add_bv(Ndata.tobytes(), 34962)
    bv_u = bb.add_bv(UVdata.tobytes(), 34962)
    bv_j = bb.add_bv(Jdata.tobytes(), 34962)
    bv_w = bb.add_bv(Wdata.tobytes(), 34962)
    bv_i = bb.add_bv(Idata.tobytes(), 34963)
    a_p = bb.add_accessor(bv_p, 5126, len(P), 'VEC3', clean_floats(Pdata.min(axis=0)), clean_floats(Pdata.max(axis=0)))
    a_n = bb.add_accessor(bv_n, 5126, len(N), 'VEC3')
    a_u = bb.add_accessor(bv_u, 5126, len(UV), 'VEC2')
    a_j = bb.add_accessor(bv_j, 5123, len(J), 'VEC4')
    a_w = bb.add_accessor(bv_w, 5126, len(W), 'VEC4')
    a_i = bb.add_accessor(bv_i, 5125, len(I), 'SCALAR', [0], [len(P) - 1])

    ibm = np.array([m34_rows_to_m4(b['inverseBind']).T.flatten() for b in bones], dtype='<f4')
    bv_ib = bb.add_bv(ibm.tobytes())
    a_ib = bb.add_accessor(bv_ib, 5126, len(bones), 'MAT4')

    gltf_meshes.append({
        'name': 'body',
        'primitives': [{
            'attributes': {
                'POSITION': a_p,
                'NORMAL': a_n,
                'TEXCOORD_0': a_u,
                'JOINTS_0': a_j,
                'WEIGHTS_0': a_w,
            },
            'indices': a_i,
            'material': 0,
            'mode': 4,
        }],
    })
    body_node_idx = len(gltf_nodes)
    gltf_nodes.append({'name': 'body', 'mesh': 0, 'skin': 0})

    char_root_idx = len(gltf_nodes)
    gltf_nodes.append({'name': 'char_root', 'children': [joint_nodes[0], body_node_idx]})

    zup_root_idx = len(gltf_nodes)
    gltf_nodes.append({'name': 'zup_root', 'rotation': ZUP_QUAT, 'children': [char_root_idx]})

    # ---- Rigid parts (face + optional eyebrow) and attachment slots ----
    rigid_mesh_names = []
    rigid_tri_count = 0

    def emit_rigid_mesh(geo: dict, name: str, top_idx: int) -> int:
        nonlocal rigid_tri_count
        # top_idx 1 is face (material 1); top_idx 2 is eyebrow (uses composed body texture, material 0)
        mat_idx = 1 if top_idx == 1 else 0
        pp, nn, uuvv, ii = extract_kv(geo)
        if len(pp) == 0 or len(ii) == 0:
            raise ValueError(f'Empty rigid geometry on {name}')
        Pd = np.array(pp, dtype='<f4')
        Nd = np.array(nn, dtype='<f4')
        Ud = np.array(uuvv, dtype='<f4')
        Id = np.array(ii, dtype='<u4')
        if not (np.isfinite(Pd).all() and np.isfinite(Nd).all() and np.isfinite(Ud).all()):
            raise ValueError(f'Non-finite rigid geometry on {name}')
        b1 = bb.add_bv(Pd.tobytes(), 34962)
        b2 = bb.add_bv(Nd.tobytes(), 34962)
        b3 = bb.add_bv(Ud.tobytes(), 34962)
        b4 = bb.add_bv(Id.tobytes(), 34963)
        aa1 = bb.add_accessor(b1, 5126, len(pp), 'VEC3', clean_floats(Pd.min(axis=0)), clean_floats(Pd.max(axis=0)))
        aa2 = bb.add_accessor(b2, 5126, len(nn), 'VEC3')
        aa3 = bb.add_accessor(b3, 5126, len(uuvv), 'VEC2')
        aa4 = bb.add_accessor(b4, 5125, len(ii), 'SCALAR', [0], [len(pp) - 1])
        mesh_name = 'face' if top_idx == 1 else ('eyebrow' if top_idx == 2 else (name or f'rigid_{top_idx}'))
        gltf_meshes.append({
            'name': mesh_name,
            'primitives': [{
                'attributes': {'POSITION': aa1, 'NORMAL': aa2, 'TEXCOORD_0': aa3},
                'indices': aa4,
                'material': mat_idx,
                'mode': 4,
            }],
        })
        rigid_mesh_names.append(mesh_name)
        rigid_tri_count += len(ii) // 3
        return len(gltf_meshes) - 1

    def emit_tree(rec: dict, parent_abs_m: np.ndarray) -> int:
        local_m = np.linalg.inv(parent_abs_m) @ rec['matrix']
        node = {'name': rec['name'], 'matrix': mat4_to_gltf(local_m)}
        if rec.get('geo') is not None:
            node['mesh'] = emit_rigid_mesh(rec['geo'], rec['name'], rec['top'])
        gltf_nodes.append(node)
        idx = len(gltf_nodes) - 1
        for c in rec['children']:
            ci = emit_tree(c, rec['matrix'])
            node.setdefault('children', []).append(ci)
        return idx

    for i, child in enumerate(tree['children']):
        if i == 0:
            continue
        ci = emit_tree(child, np.eye(4, dtype=np.float64))
        bone = BONE_OF_CHILD.get(i)
        parent_idx = joint_nodes[bone] if bone is not None else zup_root_idx
        gltf_nodes[parent_idx].setdefault('children', []).append(ci)

    gltf = {
        'asset': {'version': '2.0', 'generator': 'gf3044-character-exporter'},
        'extensionsUsed': ['KHR_materials_unlit'],
        'scene': 0,
        'scenes': [{'nodes': [zup_root_idx]}],
        'nodes': gltf_nodes,
        'meshes': gltf_meshes,
        'skins': [{
            'joints': joint_nodes,
            'inverseBindMatrices': a_ib,
            'skeleton': joint_nodes[0],
        }],
        'materials': gltf_materials,
        'textures': gltf_textures,
        'images': gltf_images,
        'accessors': bb.accessors,
        'bufferViews': bb.buffer_views,
        'buffers': [{'uri': 'character.bin', 'byteLength': len(bb.bin)}],
    }

    stats = {
        'bones': len(bones),
        'bodyVertices': len(P),
        'bodyTriangles': len(I) // 3,
        'rigidMeshes': rigid_mesh_names,
        'rigidTriangles': rigid_tri_count,
        'bodyBoundsMin': clean_floats(Pdata.min(axis=0)),
        'bodyBoundsMax': clean_floats(Pdata.max(axis=0)),
    }
    return gltf, bytes(bb.bin), stats


# ---- Archive helper ----
class Rho5Reader:
    def __init__(self, path: Path, region: str = 'CN'):
        self.path = path
        self.name = path.name
        self.region = region
        self.raw = path.read_bytes()
        self.sha256 = sha256(self.raw).hexdigest()
        self.entries = RHO5.read_table(self.raw, self.name, region)
        self.by_path = {e['path']: e for e in self.entries}

    def read(self, entry_path: str) -> bytes:
        e = self.by_path[entry_path]
        return RHO5.extract_payload(self.raw, e, self.region)

    def read_optional(self, entry_path: str) -> bytes | None:
        e = self.by_path.get(entry_path)
        if e is None:
            return None
        return RHO5.extract_payload(self.raw, e, self.region)

    def md5_hex(self, entry_path: str) -> str | None:
        e = self.by_path.get(entry_path)
        return e['md5'].hex() if e is not None else None


def load_catalog_sources(etc_rho: Rho5Reader, zeta_rho: Rho5Reader | None):
    """Read itemTable.kml, itemTable@cn.xml, newRiderItem@cn.xml, and CN shop names."""
    kml_bytes = etc_rho.read('etc_/itemTable.kml')
    cn_bytes = etc_rho.read('etc_/itemTable@cn.xml')
    new_rider_bytes = etc_rho.read('etc_/newRiderItem@cn.xml')

    kml_root = ET.fromstring(decode_xml_bytes(kml_bytes))
    cn_root = ET.fromstring(decode_xml_bytes(cn_bytes))
    new_rider_root = ET.fromstring(decode_xml_bytes(new_rider_bytes))

    # Color table
    colors = {}
    for el in kml_root.findall('.//color'):
        cid = coerce_int(el.attrib.get('id'))
        if cid is None:
            continue
        base = parse_argb_rgb(el.attrib.get('base')) or (200, 200, 200)
        high = parse_argb_rgb(el.attrib.get('high')) or (255, 255, 255)
        colors[cid] = {
            'id': cid,
            'name': el.attrib.get('name', ''),
            'base': base,
            'high': high,
            'hex': rgb_to_hex(base),
        }

    # Starter characters from newRiderItem@cn.xml
    default_starter_item_ids = set()
    default_character_item_id = None
    char_section = new_rider_root.find('character')
    if char_section is not None:
        default_character_item_id = coerce_int(
            char_section.attrib.get('defalutId') or char_section.attrib.get('defaultId')
        )
        for item in char_section.findall('item'):
            iid = coerce_int(item.attrib.get('id'))
            if iid is not None:
                default_starter_item_ids.add(iid)

    # CN shop display names (itemCatId=1)
    shop_names: dict[int, str] = {}
    shop_sha256 = None
    if zeta_rho is not None and 'zeta_/cn/shop/data/item.kml' in zeta_rho.by_path:
        shop_bytes = zeta_rho.read('zeta_/cn/shop/data/item.kml')
        shop_sha256 = sha256(shop_bytes).hexdigest()
        shop_root = ET.fromstring(decode_xml_bytes(shop_bytes))
        for el in shop_root.findall('item'):
            if el.attrib.get('itemCatId') == '1':
                iid = coerce_int(el.attrib.get('itemId'))
                nm = (el.attrib.get('itemName') or '').strip()
                if iid is not None and nm:
                    shop_names[iid] = nm

    # CN character overrides
    cn_overrides: dict[int, dict] = {}
    for el in cn_root.findall('.//character'):
        iid = coerce_int(el.attrib.get('id'))
        if iid is not None:
            cn_overrides[iid] = dict(el.attrib)

    rows_by_name: dict[str, list[dict]] = defaultdict(list)
    ordered_names: list[str] = []
    raw_row_count = 0
    for el in kml_root.findall('.//character'):
        raw_row_count += 1
        row = dict(el.attrib)
        iid = coerce_int(row.get('id'))
        if iid in cn_overrides:
            row.update(cn_overrides[iid])
        name = row['name']
        if name not in rows_by_name:
            ordered_names.append(name)
        rows_by_name[name].append(row)

    catalog = []
    default_character_id = 'dao'
    for name in ordered_names:
        rows = rows_by_name[name]
        primary = rows[0]
        all_ids = [coerce_int(r.get('id')) for r in rows if coerce_int(r.get('id')) is not None]
        item_id = all_ids[0] if all_ids else None
        if default_character_item_id in all_ids:
            default_character_id = name
        display_name = next((shop_names[i] for i in all_ids if i in shop_names), None) or name
        org_color_id = coerce_int(primary.get('orgColorId'))
        color_rec = colors.get(org_color_id) if org_color_id is not None else None
        catalog.append({
            'id': name,
            'name': name,
            'displayName': display_name,
            'hasCnShopName': any(i in shop_names for i in all_ids),
            'itemId': item_id,
            'allItemIds': all_ids,
            'orgColorId': org_color_id,
            'primaryColor': color_rec['hex'] if color_rec else None,
            'goggleType': primary.get('goggleType') or None,
            'sound': primary.get('sound') or None,
            'isDefaultStarter': any(i in default_starter_item_ids for i in all_ids),
            'isClassicBase': any(i <= CLASSIC_BASE_MAX_ITEM_ID for i in all_ids),
        })

    source_hashes = {
        'etcRho5': {'archive': etc_rho.name, 'sha256': etc_rho.sha256},
        'itemTableKml': {'path': 'etc_/itemTable.kml', 'sha256': sha256(kml_bytes).hexdigest()},
        'itemTableCnXml': {'path': 'etc_/itemTable@cn.xml', 'sha256': sha256(cn_bytes).hexdigest()},
        'newRiderItemCnXml': {'path': 'etc_/newRiderItem@cn.xml', 'sha256': sha256(new_rider_bytes).hexdigest()},
        'shopItemKml': (
            {'archive': zeta_rho.name, 'path': 'zeta_/cn/shop/data/item.kml', 'sha256': shop_sha256}
            if zeta_rho is not None and shop_sha256
            else None
        ),
    }
    return catalog, colors, default_character_id, raw_row_count, source_hashes


def parse_costume_xml_summary(char_rho: Rho5Reader) -> dict:
    raw = char_rho.read_optional('character/costume.xml')
    if raw is None:
        return {'present': False}
    root = ET.fromstring(decode_xml_bytes(raw))
    by_base = {}
    total_costumes = 0
    for child in root:
        count = len(list(child))
        by_base[child.tag] = count
        total_costumes += count
    return {
        'present': True,
        'path': 'character/costume.xml',
        'sha256': sha256(raw).hexdigest(),
        'baseCharacters': len(by_base),
        'totalCostumeEntries': total_costumes,
        'countsByBase': by_base,
    }


def main():
    ap = argparse.ArgumentParser(description='Export GF3044 characters to Web glTF 2.0')
    ap.add_argument('--character-rho5', required=True, help='Path to character_00000.rho5')
    ap.add_argument('--etc-rho5', required=True, help='Path to etc_00000.rho5')
    ap.add_argument('--zeta-rho5', default=None, help='Optional path to zeta_00000.rho5 for CN shop names')
    ap.add_argument('--out-dir', type=Path, default=DEFAULT_OUT, help='Output model catalog directory')
    ap.add_argument('--manifest', type=Path, help='Manifest path (beside a custom catalog by default)')
    ap.add_argument('--only', help='Export these comma-separated IDs as a standalone sample catalog')
    args = ap.parse_args()

    target = args.out_dir.resolve()
    manifest = args.manifest or (DEFAULT_MANIFEST if target == DEFAULT_OUT else target / 'manifest.json')
    manifest = manifest.resolve()
    if args.only and (target == DEFAULT_OUT or manifest == DEFAULT_MANIFEST):
        ap.error('For a sample catalog, use --out-dir outside the production character catalog')
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as temp:
        stage = Path(temp)
        build_catalog(args, stage / 'models', stage / 'manifest.json')
        models = stage / 'models'
        index = models / 'index.json'
        if args.only and (target / 'index.json').is_file():
            old = json.loads((target / 'index.json').read_bytes())
            selected = {row['id'] for row in json.loads(index.read_bytes())['characters']}
            if any(row['id'] not in selected for row in old['characters']):
                ap.error('This sample would replace a larger catalog; use a separate --out-dir')
        # Publish model assets before the catalog. Only replace files generated by
        # this invocation; the legacy dao/dao.gltf bundle has its own public URLs.
        for source in models.rglob('*'):
            if source.is_file() and source != index:
                publish_file(source, target / source.relative_to(models))
        publish_file(stage / 'manifest.json', manifest)
        publish_file(index, target / 'index.json')


def publish_file(source: Path, target: Path):
    target.parent.mkdir(parents=True, exist_ok=True)
    data = source.read_bytes()
    if target.is_file() and target.read_bytes() == data:
        return
    # The manifest may be on a different filesystem from the staged models.
    tmp = NamedTemporaryFile(dir=target.parent, delete=False)
    spare = Path(tmp.name)
    try:
        with tmp:
            tmp.write(data)
        spare.chmod(0o644)
        spare.replace(target)
    finally:
        spare.unlink(missing_ok=True)


def build_catalog(args, out_dir: Path, manifest_path: Path):
    char_rho = Rho5Reader(Path(args.character_rho5).resolve(), 'CN')
    etc_rho = Rho5Reader(Path(args.etc_rho5).resolve(), 'CN')
    zeta_rho = Rho5Reader(Path(args.zeta_rho5).resolve(), 'CN') if args.zeta_rho5 else None

    textures_dir = out_dir / 'textures'
    anims_dir = out_dir / 'animations'
    only_set = {x.strip() for x in args.only.split(',') if x.strip()} if args.only else None

    # Index character_00000.rho5 directories and parameter.bml addModelFolder links
    dir_files: dict[str, set[str]] = defaultdict(set)
    for e in char_rho.entries:
        parts = e['path'].split('/')
        if len(parts) >= 3 and parts[0] == 'character':
            dir_files[parts[1]].add('/'.join(parts[2:]))

    add_model_folder: dict[str, str] = {}
    for d, fs in dir_files.items():
        if 'parameter.bml' in fs:
            node = parse_bml(char_rho.read(f'character/{d}/parameter.bml'))
            folder = (node['attrs'].get('addModelFolder') or '').strip()
            if folder:
                add_model_folder[d] = folder

    catalog, colors, default_character_id, raw_row_count, source_hashes = load_catalog_sources(etc_rho, zeta_rho)
    source_hashes['characterRho5'] = {
        'archive': char_rho.name,
        'sha256': char_rho.sha256,
        'entryCount': len(char_rho.entries),
        'topLevelDirectoryCount': len(dir_files),
    }
    costume_summary = parse_costume_xml_summary(char_rho)

    if only_set is not None:
        unknown = only_set - {entry['id'] for entry in catalog}
        if unknown or not only_set:
            raise ValueError(f'Unknown or empty character selection: {sorted(unknown)}')
    out_dir.mkdir(parents=True, exist_ok=True)
    textures_dir.mkdir(parents=True, exist_ok=True)
    anims_dir.mkdir(parents=True, exist_ok=True)

    written_textures: dict[str, dict] = {}
    written_anim_bundles: dict[str, dict] = {}
    source_bundles = {}

    def save_shared_texture(png_bytes: bytes) -> tuple[str, str]:
        h = sha256(png_bytes).hexdigest()
        fname = f'{h}.png'
        dest = textures_dir / fname
        if h not in written_textures:
            dest.write_bytes(png_bytes)
            written_textures[h] = {
                'file': f'textures/{fname}',
                'sha256': h,
                'bytes': len(png_bytes),
            }
        return f'../textures/{fname}', f'/assets/characters/textures/{fname}'

    def resolve_file(ch_dir: str, rel_name: str, allow_common: bool = False) -> tuple[str | None, str | None]:
        """Resolve asset inside ch_dir, then addModelFolder chain, then optionally common."""
        seen_dirs = set()
        cur = ch_dir
        while cur and cur not in seen_dirs:
            seen_dirs.add(cur)
            p = f'character/{cur}/{rel_name}'
            if p in char_rho.by_path:
                return p, cur
            cur = add_model_folder.get(cur)
        if allow_common:
            p = f'character/common/{rel_name}'
            if p in char_rho.by_path:
                return p, 'common'
        return None, None

    index_characters = []
    manifest_characters = []
    stats_counts = {'catalog': len(catalog), 'exported': 0, 'missingModel': 0, 'assetsOnly': 0, 'unsupported': 0}

    for entry in catalog:
        cid = entry['id']
        if only_set is not None and cid not in only_set:
            continue
        if not re.fullmatch(r'[A-Za-z0-9_-]+', cid):
            raise ValueError(f'Invalid character directory name: {cid!r}')

        if cid == 'invisible':
            status = 'unsupported'
            reason = 'invisible_placeholder'
            stats_counts['unsupported'] += 1
            rec = {
                **entry,
                'status': status,
                'reason': reason,
                'modelUrl': None,
                'metaUrl': None,
                'animationsUrl': None,
                'previewUrl': None,
            }
            index_characters.append({k: rec[k] for k in (
                'id', 'name', 'displayName', 'itemId', 'status', 'reason', 'orgColorId',
                'primaryColor', 'goggleType', 'sound', 'isDefaultStarter', 'isClassicBase',
                'modelUrl', 'metaUrl', 'animationsUrl', 'previewUrl',
            )})
            manifest_characters.append({
                **rec,
                'source': {'dir': f'character/{cid}', 'addModelFolder': add_model_folder.get(cid)},
            })
            continue

        if cid not in dir_files:
            status = 'missing_model'
            reason = 'missing_archive_dir'
            stats_counts['missingModel'] += 1
            rec = {
                **entry,
                'status': status,
                'reason': reason,
                'modelUrl': None,
                'metaUrl': None,
                'animationsUrl': None,
                'previewUrl': None,
            }
            index_characters.append({k: rec[k] for k in (
                'id', 'name', 'displayName', 'itemId', 'status', 'reason', 'orgColorId',
                'primaryColor', 'goggleType', 'sound', 'isDefaultStarter', 'isClassicBase',
                'modelUrl', 'metaUrl', 'animationsUrl', 'previewUrl',
            )})
            manifest_characters.append({
                **rec,
                'source': {'dir': None},
            })
            continue

        model_path, model_owner = resolve_file(cid, 'model.1s')
        if model_path is None:
            status = 'missing_model'
            reason = 'missing_model_1s'
            stats_counts['missingModel'] += 1
            rec = {
                **entry,
                'status': status,
                'reason': reason,
                'modelUrl': None,
                'metaUrl': None,
                'animationsUrl': None,
                'previewUrl': None,
            }
            index_characters.append({k: rec[k] for k in (
                'id', 'name', 'displayName', 'itemId', 'status', 'reason', 'orgColorId',
                'primaryColor', 'goggleType', 'sound', 'isDefaultStarter', 'isClassicBase',
                'modelUrl', 'metaUrl', 'animationsUrl', 'previewUrl',
            )})
            manifest_characters.append({
                **rec,
                'source': {'dir': f'character/{cid}', 'addModelFolder': add_model_folder.get(cid)},
            })
            continue

        # Color lookup
        color_rec = colors.get(entry['orgColorId']) if entry['orgColorId'] is not None else None
        primary_rgb = color_rec['base'] if color_rec else (200, 200, 200)
        high_rgb = color_rec['high'] if color_rec else (255, 255, 255)

        # Body textures: 0.png + 1.png (with addModelFolder fallback)
        tex0_path, _ = resolve_file(cid, '0.png')
        tex1_path, _ = resolve_file(cid, '1.png')
        if tex0_path is None:
            raise ValueError(f'{cid}: missing 0.png even after addModelFolder fallback')
        body_png = compose_dyed_png(
            char_rho.read(tex0_path),
            char_rho.read(tex1_path) if tex1_path else None,
            primary_rgb,
            high_rgb,
        )
        body_rel_uri, body_pub_url = save_shared_texture(body_png)

        # Face textures: prefer dual-layer f00_0.png + f00_1.png if present in own dir,
        # else f00.png in own dir, else fallback via addModelFolder.
        own_f00_0 = f'character/{cid}/f00_0.png' if f'character/{cid}/f00_0.png' in char_rho.by_path else None
        own_f00_1 = f'character/{cid}/f00_1.png' if f'character/{cid}/f00_1.png' in char_rho.by_path else None
        own_f00 = f'character/{cid}/f00.png' if f'character/{cid}/f00.png' in char_rho.by_path else None

        face_sources = []
        if own_f00_0 and own_f00_1:
            face_png = compose_dyed_png(char_rho.read(own_f00_0), char_rho.read(own_f00_1), primary_rgb, high_rgb)
            face_sources = [own_f00_0, own_f00_1]
            face_mode = 'composed_f00_0_1'
        elif own_f00:
            face_png = normalize_opaque_png(char_rho.read(own_f00))
            face_sources = [own_f00]
            face_mode = 'single_f00'
        else:
            fb_f00_0, _ = resolve_file(cid, 'f00_0.png')
            fb_f00_1, _ = resolve_file(cid, 'f00_1.png')
            fb_f00, _ = resolve_file(cid, 'f00.png')
            if fb_f00_0 and fb_f00_1:
                face_png = compose_dyed_png(char_rho.read(fb_f00_0), char_rho.read(fb_f00_1), primary_rgb, high_rgb)
                face_sources = [fb_f00_0, fb_f00_1]
                face_mode = 'composed_f00_0_1_inherited'
            elif fb_f00:
                face_png = normalize_opaque_png(char_rho.read(fb_f00))
                face_sources = [fb_f00]
                face_mode = 'single_f00_inherited'
            else:
                raise ValueError(f'{cid}: missing face texture even after addModelFolder fallback')

        face_rel_uri, face_pub_url = save_shared_texture(face_png)

        # Driving animation bundle (f40, f41, f42, f45, f46)
        clip_paths = {}
        clip_md5s = []
        clip_owners = {}
        for clip_name in DRIVING_CLIPS:
            cpath, cowner = resolve_file(cid, f'{clip_name}.1s', allow_common=True)
            if cpath is None:
                raise ValueError(f'{cid}: missing driving clip {clip_name}.1s')
            clip_paths[clip_name] = cpath
            clip_owners[clip_name] = cowner
            clip_md5s.append(f'{clip_name}:{char_rho.md5_hex(cpath)}')
        source_signature = tuple(clip_md5s)
        if source_signature not in source_bundles:
            clip_payloads = {cn: char_rho.read(cp) for cn, cp in clip_paths.items()}
            glb_bytes, clip_meta = build_shared_animation_glb(clip_payloads)
            bundle_hash = sha256(glb_bytes).hexdigest()
            source_bundles[source_signature] = bundle_hash
            if bundle_hash not in written_anim_bundles:
                anim_filename = f'{bundle_hash}.glb'
                (anims_dir / anim_filename).write_bytes(glb_bytes)
                written_anim_bundles[bundle_hash] = {
                    'file': f'animations/{anim_filename}',
                    'sha256': bundle_hash,
                    'bytes': len(glb_bytes),
                    'clips': clip_meta,
                    'sourceMd5s': {cn: char_rho.md5_hex(cp) for cn, cp in clip_paths.items()},
                    'sampleSourcePaths': clip_paths,
                    'sharedByCount': 0,
                }
        bundle_hash = source_bundles[source_signature]
        anim_pub_url = f'/assets/characters/animations/{bundle_hash}.glb'
        written_anim_bundles[bundle_hash]['sharedByCount'] += 1

        # Build character glTF + bin
        model_bytes = char_rho.read(model_path)
        gltf_obj, bin_bytes, geo_stats = build_character_gltf(model_bytes, body_rel_uri, face_rel_uri)

        char_dir = out_dir / cid
        char_dir.mkdir(parents=True, exist_ok=True)
        (char_dir / 'character.bin').write_bytes(bin_bytes)
        dump_json(char_dir / 'character.gltf', gltf_obj, pretty=False)

        model_url = f'/assets/characters/{cid}/character.gltf'
        meta_url = f'/assets/characters/{cid}/character_meta.json'
        char_meta = {
            'version': EXPORTER_VERSION,
            'id': cid,
            'name': entry['name'],
            'displayName': entry['displayName'],
            'itemId': entry['itemId'],
            'allItemIds': entry['allItemIds'],
            'orgColorId': entry['orgColorId'],
            'primaryColor': entry['primaryColor'],
            'goggleType': entry['goggleType'],
            'sound': entry['sound'],
            'rig': {
                'root': 'char_root',
                'skeletonRoot': 'bone0',
                'bones': geo_stats['bones'],
                'meshes': ['body', *geo_stats['rigidMeshes']],
                'boundsMin': geo_stats['bodyBoundsMin'],
                'boundsMax': geo_stats['bodyBoundsMax'],
            },
            'textures': {
                'body': body_pub_url,
                'face': face_pub_url,
                'faceMode': face_mode,
            },
            'animations': {
                'bundleHash': bundle_hash,
                'url': anim_pub_url,
                'clips': list(DRIVING_CLIPS),
                'owners': clip_owners,
            },
            'source': {
                'archive': char_rho.name,
                'dir': f'character/{cid}',
                'addModelFolder': add_model_folder.get(cid),
                'modelPath': model_path,
                'modelOwner': model_owner,
                'modelMd5': char_rho.md5_hex(model_path),
                'bodyTexturePaths': [p for p in (tex0_path, tex1_path) if p],
                'faceTexturePaths': face_sources,
            },
        }
        dump_json(char_dir / 'character_meta.json', char_meta, pretty=False)

        stats_counts['exported'] += 1
        index_characters.append({
            'id': cid,
            'name': entry['name'],
            'displayName': entry['displayName'],
            'itemId': entry['itemId'],
            'status': 'exported',
            'reason': None,
            'orgColorId': entry['orgColorId'],
            'primaryColor': entry['primaryColor'],
            'goggleType': entry['goggleType'],
            'sound': entry['sound'],
            'isDefaultStarter': entry['isDefaultStarter'],
            'isClassicBase': entry['isClassicBase'],
            'modelUrl': model_url,
            'metaUrl': meta_url,
            'animationsUrl': anim_pub_url,
            'previewUrl': face_pub_url,
        })
        manifest_characters.append({
            **index_characters[-1],
            'allItemIds': entry['allItemIds'],
            'hasCnShopName': entry['hasCnShopName'],
            'geometry': geo_stats,
            'source': char_meta['source'],
            'animationBundle': bundle_hash,
            'animationOwners': clip_owners,
        })

    # Classify auxiliary directories in character_00000.rho5 not directly referenced as playable <character>
    catalog_names = {e['id'] for e in catalog}
    auxiliary_dirs = []
    for d in sorted(dir_files):
        if d in catalog_names:
            continue
        if d == 'common':
            role = 'shared_animations'
            note = 'Shared 24-bone CharSequence animation clips used as fallback by 71+ classic characters.'
        elif d.endswith('_org'):
            role = 'base_model_inheritance'
            note = 'Original base character assets referenced by parameter.bml addModelFolder and costume overlays.'
        else:
            role = 'regional_or_inherited_variant'
            note = 'Regional base or inherited folder superseded/referenced by itemTable@cn.xml overrides.'
        auxiliary_dirs.append({
            'dir': f'character/{d}',
            'name': d,
            'role': role,
            'fileCount': len(dir_files[d]),
            'hasModel': 'model.1s' in dir_files[d],
            'note': note,
        })

    if only_set is not None:
        stats_counts['catalog'] = len(index_characters)

    index_doc = {
        'version': EXPORTER_VERSION,
        'source': 'GF3044 character_00000.rho5 + etc_/itemTable.kml + itemTable@cn.xml',
        'defaultCharacterId': default_character_id,
        'stats': stats_counts,
        'characters': index_characters,
    }
    dump_json(out_dir / 'index.json', index_doc, pretty=True)

    manifest_doc = {
        'version': EXPORTER_VERSION,
        'exporterVersion': EXPORTER_VERSION,
        'defaultCharacterId': default_character_id,
        'sources': source_hashes,
        'rawItemTableCharacterRows': raw_row_count,
        'stats': {
            **stats_counts,
            'uniqueSharedTextures': len(written_textures),
            'uniqueAnimationBundles': len(written_anim_bundles),
            'auxiliaryDirectories': len(auxiliary_dirs),
        },
        'costumeCatalog': costume_summary,
        'auxiliaryDirectories': auxiliary_dirs,
        'animationBundles': written_anim_bundles,
        'characters': manifest_characters,
    }
    dump_json(manifest_path, manifest_doc, pretty=True)

    tex_mb = sum(v['bytes'] for v in written_textures.values()) / 1048576
    anim_mb = sum(v['bytes'] for v in written_anim_bundles.values()) / 1048576
    print(
        f'Exported {stats_counts["exported"]}/{stats_counts["catalog"]} characters '
        f'(missing_model={stats_counts["missingModel"]}, unsupported={stats_counts["unsupported"]}); '
        f'shared textures={len(written_textures)} ({tex_mb:.2f} MB), '
        f'shared anim bundles={len(written_anim_bundles)} ({anim_mb:.2f} MB)'
    )


if __name__ == '__main__':
    main()
