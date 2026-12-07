#!/usr/bin/env python3
"""Batch-export GF3044 karts (.1s + param*.xml + textures + f00..f06) to Web glTF 2.0.

Usage:
  python3 -I scripts/gf3044/export_karts.py \
    --kart-cache /path/to/kart_ \
    --meta-dir /path/to/etc_ \
    --rho-index /path/to/kart-rho-index.json \
    [--data-dir /path/to/Data] \
    [--out-dir public/assets/karts] \
    [--manifest docs/kart-export/manifest.json] \
    [--only cotton1,cotton19,megabox1,bike1,GstormXUN] \
    [--resume] [--workers 8]
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from collections import defaultdict
from hashlib import sha256
import io
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import sys
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import kt_s1_parse as S
import rho5_unpack as RHO5

REPO_ROOT = HERE.parents[1]
DEFAULT_OUT = REPO_ROOT / 'public' / 'assets' / 'karts'
DEFAULT_MANIFEST = REPO_ROOT / 'docs' / 'kart-export' / 'manifest.json'

# Fixed 55-channel KartSequence mapping (verified against 585 transform karts / 11,868 PRS channels).
MOD_NAMES = (
    'mod0',
    'mod1', 'mod1a', 'mod1a1', 'mod1a2', 'mod1a3', 'mod1a4',
    'mod1b', 'mod1b1', 'mod1b2', 'mod1b3', 'mod1b4',
    'mod1c', 'mod1c1', 'mod1c2',
    'mod1d', 'mod1d1', 'mod1d2',
    'mod2', 'mod2a', 'mod2a1', 'mod2a2', 'mod2a3', 'mod2a4',
    'mod2b', 'mod2b1', 'mod2b2', 'mod2b3', 'mod2b4',
    'mod2c', 'mod2c1', 'mod2c2',
    'mod2d', 'mod2d1', 'mod2d2',
    'mod3', 'mod3a', 'mod3a1', 'mod3b', 'mod3b1',
    'mod4', 'mod4a', 'mod4a1', 'mod4b', 'mod4b1',
    'mod5', 'mod5a', 'mod5a1', 'mod5b', 'mod5b1',
    'mod6', 'mod6a', 'mod6a1', 'mod6b', 'mod6b1',
)
assert len(MOD_NAMES) == 55

SEQ_NAMES = ('f00', 'f01', 'f02', 'f03', 'f04', 'f05', 'f06')
PRIMARY_STATES = {
    'idle': 'f00',
    'transformIn': 'f01',
    'boost': 'f02',
    'transformOut': 'f03',
}
SKIP_DIRS = {'common', 'level'}
ZUP_QUAT = [-0.7071067811865476, 0.0, 0.0, 0.7071067811865476]
EXPORTER_VERSION = 1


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


def read_xml_text(path: Path) -> str:
    raw = path.read_bytes()
    if raw[:2] in (b'\xff\xfe', b'\xfe\xff'):
        return raw.decode('utf-16', errors='replace')
    return raw.decode('utf-8-sig', errors='replace')


def parse_xml_attrs(path: Path) -> dict:
    txt = read_xml_text(path)
    try:
        return dict(ET.fromstring(txt).attrib)
    except ET.ParseError:
        return dict(re.findall(r"([A-Za-z0-9_]+)\s*=\s*['\"]([^'\"]*)['\"]", txt))


def parse_argb_rgb(val: str | None) -> tuple[int, int, int] | None:
    if not val:
        return None
    parts = [int(x) for x in re.findall(r'-?\d+', val)]
    if len(parts) >= 4:
        return (parts[1] & 255, parts[2] & 255, parts[3] & 255)
    if len(parts) == 3:
        return (parts[0] & 255, parts[1] & 255, parts[2] & 255)
    return None


def coerce_param_value(val: str):
    low = val.strip().lower()
    if low == 'true':
        return True
    if low == 'false':
        return False
    if re.fullmatch(r'-?\d+', val.strip()):
        try:
            return int(val.strip())
        except ValueError:
            pass
    if re.fullmatch(r'-?\d+\.\d+', val.strip()):
        try:
            f = float(val.strip())
            if math.isfinite(f):
                return f
        except ValueError:
            pass
    return val.strip()


def coerce_int(val) -> int | None:
    if val is None or val == '':
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def coerce_float(val) -> float | None:
    if val is None or val == '':
        return None
    try:
        f = float(val)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def load_shop_display_names(data_dir: Path | None) -> dict[int, str]:
    """Read official CN kart display names (itemCatId=3) from DataPack4_00000.rho5 if available."""
    if not data_dir:
        return {}
    pack = data_dir / 'DataPack4_00000.rho5'
    if not pack.is_file():
        return {}
    try:
        raw = pack.read_bytes()
        entries = RHO5.read_table(raw, pack.name, 'CN')
        target = next((e for e in entries if e['path'] == 'zeta_/cn/shop/data/item.kml'), None)
        if not target:
            return {}
        payload = RHO5.extract_payload(raw, target, 'CN')
        root = ET.fromstring(payload.decode('utf-16', errors='replace'))
        names = {}
        for el in root.findall('item'):
            if el.attrib.get('itemCatId') == '3':
                iid = coerce_int(el.attrib.get('itemId'))
                nm = (el.attrib.get('itemName') or '').strip()
                if iid is not None and nm:
                    names[iid] = nm
        return names
    except Exception as exc:
        print(f'[warn] Failed to read shop display names from {pack.name}: {exc}', file=sys.stderr)
        return {}


# ---- Math helpers (Z-up local TRS & Z-Y-X Euler -> unit quaternion) ----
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


def euler_zyx_to_quat(rx: float, ry: float, rz: float) -> np.ndarray:
    """Compute unit quaternion [x, y, z, w] for R = Rz(rz) @ Ry(ry) @ Rx(rx)."""
    cx, sx = math.cos(rx * 0.5), math.sin(rx * 0.5)
    cy, sy = math.cos(ry * 0.5), math.sin(ry * 0.5)
    cz, sz = math.cos(rz * 0.5), math.sin(rz * 0.5)
    x = sx * cy * cz - cx * sy * sz
    y = cx * sy * cz + sx * cy * sz
    z = cx * cy * sz - sx * sy * cz
    w = cx * cy * cz + sx * sy * sz
    q = np.array([x, y, z, w], dtype=np.float64)
    n = np.linalg.norm(q)
    return q / n if n > 1e-12 else np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)


def clean_float_list(vals) -> list[float]:
    return [0.0 if abs(float(v)) < 1e-12 else float(v) for v in vals]


# ---- Texture composition (official Dw / CC + optional plate / number) ----
def compose_body_png(
    body_path: Path,
    t1_path: Path | None,
    t2_path: Path | None,
    primary_rgb: tuple[int, int, int],
    high_rgb: tuple[int, int, int],
    second_rgb: tuple[int, int, int] | None,
    second_high_rgb: tuple[int, int, int] | None,
    plate_path: Path | None,
    number_path: Path | None,
    digit: int = 1,
) -> bytes:
    """Vectorized NumPy implementation of GF3044 Dw/CC kart texture composition."""
    body = np.array(Image.open(body_path).convert('RGBA'), dtype=np.int32)
    h, w, _ = body.shape
    br, bg, bb, ba = body[..., 0], body[..., 1], body[..., 2], body[..., 3]

    if t1_path is not None and t1_path.is_file():
        t1 = np.array(Image.open(t1_path).convert('RGBA'), dtype=np.int32)
        if t1.shape[:2] != (h, w):
            t1 = np.array(Image.open(t1_path).convert('RGBA').resize((w, h)), dtype=np.int32)
        hr, hg, hb, ha = t1[..., 0], t1[..., 1], t1[..., 2], t1[..., 3]
        magenta = (hr == 255) & (hg == 0) & (hb == 255)
        cyan = (hr == 0) & (hg == 255) & (hb == 255)
        blue = (hr == 0) & (hg == 0) & (hb == 255) & (ha == 255)
    else:
        hr = hg = hb = ha = np.zeros((h, w), dtype=np.int32)
        magenta = np.zeros((h, w), dtype=bool)
        cyan = np.zeros((h, w), dtype=bool)
        blue = np.zeros((h, w), dtype=bool)

    def tr(a, b, m):
        return np.minimum(255, (a * (255 - m)) // 255 + (b * m) // 255)

    bright0 = (br > 0x7F) | (bg > 0x7F) | (bb > 0x7F)
    r0 = tr(primary_rgb[0], np.where(bright0, high_rgb[0], br), ba)
    g0 = tr(primary_rgb[1], np.where(bright0, high_rgb[1], bg), ba)
    b0 = tr(primary_rgb[2], np.where(bright0, high_rgb[2], bb), ba)

    out_r = tr(r0, hr, ha)
    out_g = tr(g0, hg, ha)
    out_b = tr(b0, hb, ha)

    # Magenta pixels in 1.png bypass tinting and keep raw 0.png RGB.
    out_r = np.where(magenta, br, out_r)
    out_g = np.where(magenta, bg, out_g)
    out_b = np.where(magenta, bb, out_b)

    # Secondary paint layer (2.png): cyan mask in 1.png uses 2.png + secondColor/secondHighColor.
    has_t2 = t2_path is not None and t2_path.is_file()
    if has_t2 and cyan.any():
        t2 = np.array(Image.open(t2_path).convert('RGBA'), dtype=np.int32)
        if t2.shape[:2] != (h, w):
            t2 = np.array(Image.open(t2_path).convert('RGBA').resize((w, h)), dtype=np.int32)
        sr, sg, sb, sa = t2[..., 0], t2[..., 1], t2[..., 2], t2[..., 3]
        sec = second_rgb or primary_rgb
        sec_hi = second_high_rgb or high_rgb
        bright2 = (sr > 0x7F) | (sg > 0x7F) | (sb > 0x7F)
        s_r = tr(sec[0], np.where(bright2, sec_hi[0], sr), sa)
        s_g = tr(sec[1], np.where(bright2, sec_hi[1], sg), sa)
        s_b = tr(sec[2], np.where(bright2, sec_hi[2], sb), sa)
        out_r = np.where(cyan, s_r, out_r)
        out_g = np.where(cyan, s_g, out_g)
        out_b = np.where(cyan, s_b, out_b)

    out = np.stack([out_r, out_g, out_b, np.full((h, w), 255, dtype=np.int32)], axis=-1).astype(np.uint8)

    # License plate overlay on blue (0,0,255,255) marker region (45x20).
    if blue.any() and plate_path is not None and plate_path.is_file():
        ys, xs = np.where(blue)
        y0, x0 = int(ys.min()), int(xs.min())
        pw = min(45, w - x0)
        ph = min(20, h - y0)
        if pw > 0 and ph > 0:
            plate = np.array(Image.open(plate_path).convert('RGBA').resize((45, 20)), dtype=np.uint8)
            out[y0:y0 + ph, x0:x0 + pw, :3] = plate[:ph, :pw, :3]

    # Number badge overlay on cyan (0,255,255,255) anchor pixels when 2.png is absent and anchors are sparse.
    if (not has_t2) and cyan.any():
        cyan_count = int(cyan.sum())
        if cyan_count <= 8 and number_path is not None and number_path.is_file():
            num_sheet = np.array(Image.open(number_path).convert('RGBA'), dtype=np.uint8)
            cell_w = num_sheet.shape[1] // 10
            cell_h = num_sheet.shape[0]
            glyph = num_sheet[:, digit * cell_w:(digit + 1) * cell_w]
            ys, xs = np.where(cyan)
            # Replace raw cyan anchor pixels with surrounding non-cyan color first.
            for ay, ax in zip(ys.tolist(), xs.tolist()):
                out[ay, ax, :3] = out[max(0, ay - 1), ax, :3]
            for ay, ax in zip(ys.tolist(), xs.tolist()):
                y0 = ay - cell_h // 2
                x0 = ax - cell_w // 2
                for gy in range(cell_h):
                    ty = y0 + gy
                    if ty < 0 or ty >= h:
                        continue
                    for gx in range(cell_w):
                        tx = x0 + gx
                        if tx < 0 or tx >= w:
                            continue
                        ga = int(glyph[gy, gx, 3])
                        if ga > 0:
                            # Official PC: tint glyph with primary_rgb using glyph alpha.
                            out[ty, tx, 0] = min(255, (int(out[ty, tx, 0]) * (255 - ga) + primary_rgb[0] * ga) // 255)
                            out[ty, tx, 1] = min(255, (int(out[ty, tx, 1]) * (255 - ga) + primary_rgb[1] * ga) // 255)
                            out[ty, tx, 2] = min(255, (int(out[ty, tx, 2]) * (255 - ga) + primary_rgb[2] * ga) // 255)

    buf = io.BytesIO()
    Image.fromarray(out, mode='RGBA').save(buf, format='PNG', optimize=True)
    return buf.getvalue()


def normalize_png_bytes(path: Path) -> bytes:
    im = Image.open(path)
    if im.mode not in ('RGB', 'RGBA'):
        im = im.convert('RGBA')
    buf = io.BytesIO()
    im.save(buf, format='PNG', optimize=True)
    return buf.getvalue()


def store_dedup_png(png_bytes: bytes, tex_dir: Path) -> str:
    digest = sha256(png_bytes).hexdigest()
    target = tex_dir / f'{digest}.png'
    if not target.is_file():
        tex_dir.mkdir(parents=True, exist_ok=True)
        tmp = tex_dir / f'.{digest}.{os.getpid()}.tmp'
        tmp.write_bytes(png_bytes)
        try:
            tmp.replace(target)
        except OSError:
            if tmp.exists():
                tmp.unlink()
    return digest


# ---- Geometry & animation extraction ----
def extract_rigid_geometry(geo: dict):
    P, N, T = geo['positions'], geo['normals'], geo['texcoords']
    positions, normals, uvs, indices = [], [], [], []
    for f in geo['faces']:
        start = len(positions)
        for k in range(3):
            tc = T[f['texcoord'][k]]
            p = P[f['position'][k]]
            nrm = N[tc['normalIndex']] if tc['normalIndex'] < len(N) else (0.0, 1.0, 0.0)
            positions.append(p)
            normals.append(nrm)
            uvs.append((tc['u'], tc['v']))
        if f.get('winding'):
            indices.extend((start, start + 2, start + 1))
        else:
            indices.extend((start, start + 1, start + 2))
    return positions, normals, uvs, indices


def decode_float_curve(curve: dict) -> list[tuple[int, float]]:
    recs = curve.get('records') or []
    if not recs:
        return []
    out = {}
    for rec in recs:
        t_ms, val = struct.unpack_from('<If', rec, 0)
        out[t_ms] = float(val)
    return sorted(out.items())


def eval_float_curve(keys: list[tuple[int, float]], t_ms: float) -> float:
    if not keys:
        return 0.0
    if t_ms <= keys[0][0]:
        return keys[0][1]
    if t_ms >= keys[-1][0]:
        return keys[-1][1]
    # Binary search / linear scan
    lo, hi = 0, len(keys) - 1
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if keys[mid][0] <= t_ms:
            lo = mid
        else:
            hi = mid
    t0, v0 = keys[lo]
    t1, v1 = keys[hi]
    if t1 == t0:
        return v1
    f = (t_ms - t0) / (t1 - t0)
    return v0 + (v1 - v0) * f


def decode_vec3_curve(curve: dict) -> list[tuple[int, tuple[float, float, float]]]:
    if not curve:
        return []
    if curve['kind'] == 'composite':
        comps = [decode_float_curve(c) for c in curve.get('components', [])]
        times = sorted({t for comp in comps for t, _ in comp})
        if not times:
            return []
        return [
            (t, (eval_float_curve(comps[0], t), eval_float_curve(comps[1], t), eval_float_curve(comps[2], t)))
            for t in times
        ]
    recs = curve.get('records') or []
    if not recs:
        return []
    out = {}
    for rec in recs:
        t_ms, x, y, z = struct.unpack_from('<I3f', rec, 0)
        out[t_ms] = (float(x), float(y), float(z))
    return sorted(out.items())


def decode_rotation_curve(curve: dict) -> list[tuple[int, np.ndarray]]:
    """Decode rotation curve -> [(t_ms, quat[x,y,z,w])] with hemisphere continuity and large-angle subdivision."""
    if not curve:
        return []
    if curve['kind'] == 'composite':
        comps = [decode_float_curve(c) for c in curve.get('components', [])]
        base_times = sorted({t for comp in comps for t, _ in comp})
        if not base_times:
            return []
        # Subdivide intervals where any Euler axis changes by >0.4 rad (~23 deg) so SLERP follows the exact path.
        sample_times = [float(base_times[0])]
        for t0, t1 in zip(base_times, base_times[1:]):
            e0 = [eval_float_curve(c, t0) for c in comps]
            e1 = [eval_float_curve(c, t1) for c in comps]
            max_delta = max(abs(b - a) for a, b in zip(e0, e1))
            steps = max(1, int(math.ceil(max_delta / 0.4)))
            for s in range(1, steps + 1):
                sample_times.append(t0 + (t1 - t0) * (s / steps))
        out = []
        prev_q = None
        for t in sample_times:
            rx = eval_float_curve(comps[0], t)
            ry = eval_float_curve(comps[1], t)
            rz = eval_float_curve(comps[2], t)
            q = euler_zyx_to_quat(rx, ry, rz)
            if prev_q is not None and float(np.dot(prev_q, q)) < 0.0:
                q = -q
            prev_q = q
            out.append((t, q))
        return out
    recs = curve.get('records') or []
    if not recs:
        return []
    raw = {}
    for rec in recs:
        t_ms, w, x, y, z = struct.unpack_from('<I4f', rec, 0)
        q = np.array([x, y, z, w], dtype=np.float64)
        n = np.linalg.norm(q)
        q = q / n if n > 1e-12 else np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)
        raw[float(t_ms)] = q
    out = []
    prev_q = None
    for t, q in sorted(raw.items()):
        if prev_q is not None and float(np.dot(prev_q, q)) < 0.0:
            q = -q
        prev_q = q
        out.append((t, q))
    return out


class KartGltfBuilder:
    def __init__(self):
        self.bin = bytearray()
        self.buffer_views = []
        self.accessors = []
        self.nodes = []
        self.meshes = []
        self.materials = []
        self.textures = []
        self.images = []
        self.animations = []

    def add_bv(self, data: bytes, target: int | None = None) -> int:
        off = len(self.bin)
        self.bin += data
        while len(self.bin) % 4:
            self.bin += b'\x00'
        bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target is not None:
            bv['target'] = target
        self.buffer_views.append(bv)
        return len(self.buffer_views) - 1

    def add_accessor(self, bv: int, component_type: int, count: int, acc_type: str, mins=None, maxs=None) -> int:
        acc = {
            'bufferView': bv,
            'componentType': component_type,
            'count': count,
            'type': acc_type,
        }
        if mins is not None:
            acc['min'] = mins
        if maxs is not None:
            acc['max'] = maxs
        self.accessors.append(acc)
        return len(self.accessors) - 1


def find_file_ci(directory: Path | None, filename: str) -> Path | None:
    if directory is None or not directory.is_dir():
        return None
    direct = directory / filename
    if direct.is_file():
        return direct
    low = filename.lower()
    for p in directory.iterdir():
        if p.is_file() and p.name.lower() == low:
            return p
    return None


def resolve_file(primary_dir: Path | None, fallback_dir: Path | None, filename: str) -> Path | None:
    p = find_file_ci(primary_dir, filename)
    if p is not None:
        return p
    return find_file_ci(fallback_dir, filename)


def load_merged_params(kart_dir: Path | None, fallback_dir: Path | None) -> dict[str, str]:
    merged = {}
    # Inherit fallback dir params first (if addModelFolder), then own param.xml, then param@cn.xml.
    order = []
    if fallback_dir is not None and fallback_dir != kart_dir:
        order.extend([(fallback_dir, 'param.xml'), (fallback_dir, 'param.kml'), (fallback_dir, 'param@cn.xml')])
    if kart_dir is not None:
        order.extend([(kart_dir, 'param.xml'), (kart_dir, 'param.kml'), (kart_dir, 'param@cn.xml')])
    for d, fn in order:
        p = find_file_ci(d, fn)
        if p is not None:
            merged.update(parse_xml_attrs(p))
    return merged


def export_one_kart(job: dict) -> dict:
    """Export a single kart directory into out_dir/<id>/ and return structured manifest record."""
    kart_id = job['id']
    kart_name = job['name']
    kart_dir = Path(job['kart_dir']) if job['kart_dir'] else None
    model_dir = Path(job['model_dir'])
    common_dir = Path(job['common_dir']) if job['common_dir'] else None
    out_dir = Path(job['out_dir'])
    tex_dir = Path(job['tex_dir'])
    primary_rgb = tuple(job['primary_rgb'])
    high_rgb = tuple(job['high_rgb'])
    hide_char = bool(job['hide_char'])
    pack_name = job['pack_name']
    model_source_rel = job['model_source_rel']
    resume = bool(job['resume'])
    signature = job['signature']

    target_dir = out_dir / kart_id
    if (
        resume
        and job.get('prev_sig') == signature
        and (target_dir / 'kart.gltf').is_file()
        and (target_dir / 'kart.bin').is_file()
        and (target_dir / 'kart_meta.json').is_file()
    ):
        meta = json.loads((target_dir / 'kart_meta.json').read_bytes())
        return {
            'id': kart_id,
            'ok': True,
            'skipped': True,
            'signature': signature,
            'meta': meta,
            'stats': job.get('prev_stats') or {},
        }

    try:
        model_path = model_dir / 'model.1s'
        raw_model = model_path.read_bytes()
        g = S.Graph()
        r = S.Reader(raw_model)
        root = g.read_object(r)
        if r.pos != len(raw_model):
            raise ValueError(f'model.1s trailing bytes: {r.pos} != {len(raw_model)}')
        root_val = unwrap(root)
        if root_val.get('className') != 'ReKart':
            raise ValueError(f"Unexpected root className: {root_val.get('className')}")

        # The eight handle faces of this exact archive payload reference only
        # infinite positions. Preserve the node and its transform for the rig.
        omitted_node = None
        omissions = []
        if (model_dir.name == 'lodi2' and sha256(raw_model).hexdigest() ==
                '5c352c773902b49a91d67610f35b3387a72b12364ccd517a50d290765f814717'):
            handle = unwrap(root_val['children'][1])
            omitted_node = unwrap(handle['children'][0])
            omissions.append({
                'node': 'ReKart/handle/ReToonRigid', 'faces': list(range(8)),
                'reason': 'All nine source positions contain IEEE-754 infinity',
            })

        # Load merged parameters (base param.xml + regional param@cn.xml)
        raw_params = load_merged_params(kart_dir, model_dir)
        second_rgb = parse_argb_rgb(raw_params.get('secondColor'))
        second_high_rgb = parse_argb_rgb(raw_params.get('secondHighColor'))

        # Compose body texture (0.png + 1_cn.png/1.png + 2.png + color table + plate/number)
        p0 = resolve_file(kart_dir, model_dir, '0.png')
        p1 = resolve_file(kart_dir, model_dir, '1_cn.png') or resolve_file(kart_dir, model_dir, '1.png')
        p2 = resolve_file(kart_dir, model_dir, '2.png')
        plate_path = find_file_ci(common_dir, 'commonPlate@cn.png') or find_file_ci(common_dir, 'commonPlate@zz.png')
        number_path = find_file_ci(common_dir, 'number.png')

        body_sha = None
        if p0 is not None:
            body_png = compose_body_png(
                p0, p1, p2,
                primary_rgb, high_rgb,
                second_rgb, second_high_rgb,
                plate_path, number_path,
                digit=1,
            )
            body_sha = store_dedup_png(body_png, tex_dir)

        # Shadow & special extra textures (2.png, flame*, stripe*, t012.png, etc.)
        shadow_sha = None
        p_shadow = resolve_file(kart_dir, model_dir, 'shadow.png')
        if p_shadow is not None:
            shadow_sha = store_dedup_png(normalize_png_bytes(p_shadow), tex_dir)

        extra_textures = {}
        seen_extra_lower = set()
        for src_d in (kart_dir, model_dir):
            if src_d is None or not src_d.is_dir():
                continue
            for fp in sorted(src_d.iterdir()):
                if not fp.is_file():
                    continue
                low = fp.name.lower()
                if not low.endswith('.png'):
                    continue
                if low in ('0.png', '1.png', 'shadow.png') or low in seen_extra_lower:
                    continue
                seen_extra_lower.add(low)
                sha = store_dedup_png(normalize_png_bytes(fp), tex_dir)
                extra_textures[fp.name] = f'/assets/karts/textures/{sha}.png'

        # Build glTF 2.0 with TRS nodes
        B = KartGltfBuilder()
        if body_sha is not None:
            B.images.append({'uri': f'../textures/{body_sha}.png'})
            B.textures.append({'source': 0})
            B.materials.append({
                'name': 'kart',
                'doubleSided': True,
                'pbrMetallicRoughness': {
                    'baseColorTexture': {'index': 0},
                    'metallicFactor': 0.0,
                    'roughnessFactor': 1.0,
                },
                'extensions': {'KHR_materials_unlit': {}},
            })
        else:
            B.materials.append({
                'name': 'kart_untextured',
                'doubleSided': True,
                'pbrMetallicRoughness': {
                    'baseColorFactor': [
                        round(primary_rgb[0] / 255.0, 4),
                        round(primary_rgb[1] / 255.0, 4),
                        round(primary_rgb[2] / 255.0, 4),
                        1.0,
                    ],
                    'metallicFactor': 0.0,
                    'roughnessFactor': 1.0,
                },
                'extensions': {'KHR_materials_unlit': {}},
            })

        def add_rigid_mesh(geo: dict, mesh_name: str) -> int | None:
            P, N, UV, I = extract_rigid_geometry(geo)
            if not P or not I:
                return None
            Pd = np.asarray(P, dtype='<f4')
            Nd = np.asarray(N, dtype='<f4')
            Ud = np.asarray(UV, dtype='<f4')
            Id = np.asarray(I, dtype='<u4')
            if not (np.isfinite(Pd).all() and np.isfinite(Nd).all() and np.isfinite(Ud).all()):
                raise ValueError(f'Non-finite vertex data in mesh {mesh_name}')
            bv_p = B.add_bv(Pd.tobytes(), 34962)
            bv_n = B.add_bv(Nd.tobytes(), 34962)
            bv_u = B.add_bv(Ud.tobytes(), 34962)
            bv_i = B.add_bv(Id.tobytes(), 34963)
            a_p = B.add_accessor(bv_p, 5126, len(P), 'VEC3', Pd.min(axis=0).tolist(), Pd.max(axis=0).tolist())
            a_n = B.add_accessor(bv_n, 5126, len(N), 'VEC3')
            a_u = B.add_accessor(bv_u, 5126, len(UV), 'VEC2')
            a_i = B.add_accessor(bv_i, 5125, len(I), 'SCALAR')
            B.meshes.append({
                'name': mesh_name,
                'primitives': [{
                    'attributes': {'POSITION': a_p, 'NORMAL': a_n, 'TEXCOORD_0': a_u},
                    'indices': a_i,
                    'material': 0,
                    'mode': 4,
                }],
            })
            return len(B.meshes) - 1

        node_index_by_name = {}
        all_node_names = set()
        direct_rekart_children = []

        def walk_node(n, depth: int = 0) -> int:
            nv = unwrap(n)
            raw_name = nv.get('name') or ''
            cls_name = nv.get('className') or 'Relement'
            node_name = raw_name if raw_name else cls_name
            node = {'name': node_name}

            tr = nv.get('transform')
            if tr is not None:
                R = np.asarray(tr['basis'], dtype=np.float64)
                pos = tr.get('translation', (0.0, 0.0, 0.0))
                scl = tr.get('scale', (1.0, 1.0, 1.0))
                q = mat3_to_quat(R)
                node['translation'] = clean_float_list(pos)
                node['rotation'] = clean_float_list(q)
                node['scale'] = clean_float_list(scl)

            if nv.get('geometry') and nv is not omitted_node:
                mi = add_rigid_mesh(unwrap(nv['geometry']), raw_name or cls_name)
                if mi is not None:
                    node['mesh'] = mi

            idx = len(B.nodes)
            B.nodes.append(node)
            if raw_name and raw_name not in node_index_by_name:
                node_index_by_name[raw_name] = idx
            all_node_names.add(node_name)
            if depth == 1:
                direct_rekart_children.append((raw_name, cls_name, node_name, idx))

            child_indices = []
            for c in nv.get('children') or []:
                child_indices.append(walk_node(c, depth + 1))
            if child_indices:
                node['children'] = child_indices
            return idx

        kart_root_idx = walk_node(root, 0)
        zup_idx = len(B.nodes)
        B.nodes.append({
            'name': 'zup_root',
            'rotation': ZUP_QUAT,
            'children': [kart_root_idx],
        })

        # Parse all animation sequences (f00..f06.1s)
        parsed_seqs = {}
        vis_active_channels = set()
        for seq_name in SEQ_NAMES:
            fp = resolve_file(kart_dir, model_dir, f'{seq_name}.1s')
            if fp is None:
                continue
            raw_seq = fp.read_bytes()
            sg = S.Graph()
            sr = S.Reader(raw_seq)
            sroot = sg.read_object(sr)
            if sr.pos != len(raw_seq):
                raise ValueError(f'{seq_name}.1s trailing bytes: {sr.pos} != {len(raw_seq)}')
            sval = unwrap(sroot)
            if sval.get('className') != 'KartSequence':
                raise ValueError(f'{seq_name}.1s unexpected className: {sval.get("className")}')
            parsed_seqs[seq_name] = sval
            for ch_idx, (_, vis_w) in enumerate(sval['channels']):
                vis = unwrap(vis_w)
                recs = unwrap(vis['visibility']).get('records') or []
                vals = [struct.unpack_from('<IB', rec, 0) for rec in recs]
                if len(vals) > 1 or any(v == 0 for _, v in vals):
                    vis_active_channels.add(ch_idx)

        # Emit glTF animations (TRS) & kart_animations.json (visibility tracks)
        anim_sequences_json = {}
        state_sequences = []
        bound_prs_channels = 0
        unbound_prs_channels = 0
        bound_vis_channels = 0
        unbound_vis_channels = 0
        unbound_details = []

        for seq_name in SEQ_NAMES:
            sval = parsed_seqs.get(seq_name)
            if sval is None:
                continue
            gltf_channels = []
            gltf_samplers = []
            vis_tracks = []
            max_t_ms = 0
            seq_has_nontrivial_vis = False

            for ch_idx, (prs_w, vis_w) in enumerate(sval['channels']):
                target_name = MOD_NAMES[ch_idx]
                target_node_idx = node_index_by_name.get(target_name)
                prs = unwrap(prs_w)
                vis = unwrap(vis_w)

                # Decode PRS tracks
                pos_keys = decode_vec3_curve(unwrap(prs['position'])) if prs.get('position') else []
                rot_keys = decode_rotation_curve(unwrap(prs['rotation'])) if prs.get('rotation') else []
                scl_keys = decode_vec3_curve(unwrap(prs['scale'])) if prs.get('scale') else []
                has_prs = bool(pos_keys or rot_keys or scl_keys)

                if has_prs:
                    if target_node_idx is None:
                        unbound_prs_channels += 1
                        unbound_details.append({'seq': seq_name, 'channel': ch_idx, 'node': target_name, 'kind': 'prs'})
                    else:
                        bound_prs_channels += 1
                        for path_name, keys, acc_type in (
                            ('translation', pos_keys, 'VEC3'),
                            ('rotation', rot_keys, 'VEC4'),
                            ('scale', scl_keys, 'VEC3'),
                        ):
                            if not keys:
                                continue
                            # Guarantee strictly increasing timestamps in seconds
                            dedup = []
                            last_t = -1.0
                            for t_ms, val in keys:
                                t_sec = float(t_ms) / 1000.0
                                if t_sec <= last_t:
                                    continue
                                last_t = t_sec
                                max_t_ms = max(max_t_ms, int(round(t_ms)))
                                dedup.append((t_sec, val))
                            if not dedup:
                                continue
                            t_arr = np.asarray([k[0] for k in dedup], dtype='<f4')
                            v_arr = np.asarray([k[1] for k in dedup], dtype='<f4')
                            bv_t = B.add_bv(t_arr.tobytes())
                            bv_v = B.add_bv(v_arr.tobytes())
                            a_t = B.add_accessor(
                                bv_t, 5126, len(t_arr), 'SCALAR',
                                [float(t_arr.min())], [float(t_arr.max())],
                            )
                            a_v = B.add_accessor(bv_v, 5126, len(v_arr), acc_type)
                            sampler_idx = len(gltf_samplers)
                            gltf_samplers.append({
                                'input': a_t,
                                'output': a_v,
                                'interpolation': 'LINEAR',
                            })
                            gltf_channels.append({
                                'sampler': sampler_idx,
                                'target': {'node': target_node_idx, 'path': path_name},
                            })

                # Decode VisTontroller track
                v_recs = unwrap(vis['visibility']).get('records') or []
                v_pairs = sorted({struct.unpack_from('<IB', rec, 0)[0]: bool(struct.unpack_from('<IB', rec, 0)[1]) for rec in v_recs}.items())
                is_nontrivial = len(v_pairs) > 1 or any(not v for _, v in v_pairs)
                if is_nontrivial:
                    seq_has_nontrivial_vis = True
                if ch_idx in vis_active_channels:
                    for t_ms, _ in v_pairs:
                        max_t_ms = max(max_t_ms, int(t_ms))
                    if target_node_idx is None:
                        if is_nontrivial:
                            unbound_vis_channels += 1
                            unbound_details.append({'seq': seq_name, 'channel': ch_idx, 'node': target_name, 'kind': 'vis'})
                    else:
                        bound_vis_channels += 1
                        vis_tracks.append({
                            'node': target_name,
                            'keys': [{'t': round(t_ms / 1000.0, 6), 'visible': vis_flag} for t_ms, vis_flag in v_pairs],
                        })

            if gltf_channels:
                B.animations.append({
                    'name': seq_name,
                    'channels': gltf_channels,
                    'samplers': gltf_samplers,
                })
            if vis_tracks or seq_has_nontrivial_vis:
                anim_sequences_json[seq_name] = {
                    'durationMs': int(max_t_ms),
                    'visibility': vis_tracks,
                }
            if gltf_channels or vis_tracks or seq_has_nontrivial_vis:
                state_sequences.append(seq_name)

        # Build rig metadata
        rider_mount = next((nm for raw_nm, cls_nm, nm, _ in direct_rekart_children if raw_nm == '' and cls_nm == 'Relement'), None)
        handle_name = 'handle' if 'handle' in node_index_by_name else None
        wheels = [w for w in ('wheel0', 'wheel1', 'wheel2', 'wheel3') if w in node_index_by_name]

        ports = []
        port_keys = sorted(
            (k for k in raw_params if re.fullmatch(r'Port\d+', k)),
            key=lambda k: int(k[4:]),
        )
        for pk in port_keys:
            pn = raw_params[pk].strip()
            if pn:
                ports.append({'name': pn, 'kind': 'port'})
        if not ports:
            # Legacy fallback (cotton1, megabox1, etc.)
            for legacy_p in ('port0', 'port1'):
                if legacy_p in node_index_by_name:
                    ports.append({'name': legacy_p, 'kind': 'port'})

        fire_ports = []
        fire_keys = sorted(
            (k for k in raw_params if re.fullmatch(r'FirePort\d+', k)),
            key=lambda k: int(k[8:]),
        )
        for fk in fire_keys:
            fn = raw_params[fk].strip()
            if fn:
                fire_ports.append({'name': fn, 'kind': 'fire'})

        transform_enabled = raw_params.get('UseTransformBooster', '').strip().lower() == 'true'
        states_map = {
            state: clip
            for state, clip in PRIMARY_STATES.items()
            if clip in state_sequences
        }

        coerced_params = {k: coerce_param_value(v) for k, v in sorted(raw_params.items())}
        clip_names = [a['name'] for a in B.animations]
        extra_clips = [c for c in clip_names if c not in PRIMARY_STATES.values()]

        gltf_doc = {
            'asset': {'version': '2.0', 'generator': 'kart-rider-web gf3044 export_karts'},
            'extensionsUsed': ['KHR_materials_unlit'],
            'scene': 0,
            'scenes': [{'nodes': [zup_idx]}],
            'nodes': B.nodes,
            'meshes': B.meshes,
            'materials': B.materials,
            'accessors': B.accessors,
            'bufferViews': B.buffer_views,
            'buffers': [{'uri': 'kart.bin', 'byteLength': len(B.bin)}],
        }
        if B.textures:
            gltf_doc['textures'] = B.textures
        if B.images:
            gltf_doc['images'] = B.images
        if B.animations:
            gltf_doc['animations'] = B.animations

        export_stats = {
            'nodes': len(B.nodes),
            'meshes': len(B.meshes),
            'gltfAnimations': clip_names,
            'visibilitySequences': sorted(anim_sequences_json.keys()),
            'extraClips': extra_clips,
            'boundPrsChannels': bound_prs_channels,
            'unboundPrsChannels': unbound_prs_channels,
            'boundVisChannels': bound_vis_channels,
            'unboundVisChannels': unbound_vis_channels,
            'unboundDetails': unbound_details[:32],
            'bodyTextureSha256': body_sha,
            'shadowTextureSha256': shadow_sha,
            'extraTextureCount': len(extra_textures),
            'binBytes': len(B.bin),
        }

        source_obj = {
            'pack': pack_name,
            'path': f'kart_/{kart_name}',
        }
        if model_source_rel and model_source_rel != f'kart_/{kart_name}':
            source_obj['modelPath'] = model_source_rel

        meta_doc = {
            'version': 1,
            'id': kart_id,
            'name': kart_name,
            'source': source_obj,
            'rig': {
                'root': 'ReKart',
                'riderMount': rider_mount,
                'handle': handle_name,
                'wheels': wheels,
                'ports': ports,
                'firePorts': fire_ports,
                'hideCharacter': hide_char,
            },
            'transform': {
                'enabled': transform_enabled,
                'accelFactor': coerce_float(raw_params.get('TransAccelFactor')),
                'timeMs': coerce_int(raw_params.get('TransformTime')),
                'states': states_map,
            },
            'animations': clip_names,
            'textures': {
                'body': f'/assets/karts/textures/{body_sha}.png' if body_sha else None,
                'shadow': f'/assets/karts/textures/{shadow_sha}.png' if shadow_sha else None,
                'extras': extra_textures,
            },
            'parameters': coerced_params,
        }

        if omissions:
            meta_doc['geometryOmissions'] = omissions
            export_stats['geometryOmissions'] = omissions

        # Atomic write to target_dir
        target_dir.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=target_dir.parent) as tmp_str:
            tmp_dir = Path(tmp_str)
            dump_json(tmp_dir / 'kart.gltf', gltf_doc, pretty=False)
            (tmp_dir / 'kart.bin').write_bytes(B.bin)
            dump_json(tmp_dir / 'kart_meta.json', meta_doc, pretty=True)
            has_anim_json = bool(anim_sequences_json)
            if has_anim_json:
                dump_json(tmp_dir / 'kart_animations.json', {
                    'version': 1,
                    'sequences': anim_sequences_json,
                }, pretty=False)

            for fname in ('kart.gltf', 'kart.bin', 'kart_meta.json'):
                (tmp_dir / fname).replace(target_dir / fname)
            if has_anim_json:
                (tmp_dir / 'kart_animations.json').replace(target_dir / 'kart_animations.json')
            elif (target_dir / 'kart_animations.json').exists():
                (target_dir / 'kart_animations.json').unlink()
            if (target_dir / '.export_sig').exists():
                (target_dir / '.export_sig').unlink()
            # Clean legacy cotton1/kart_textures if present so no duplicate texture entities remain.
            legacy_tex = target_dir / 'kart_textures'
            if legacy_tex.is_dir():
                shutil.rmtree(legacy_tex)

        return {
            'id': kart_id,
            'ok': True,
            'skipped': False,
            'signature': signature,
            'meta': meta_doc,
            'stats': export_stats,
        }
    except Exception as exc:
        return {
            'id': kart_id,
            'ok': False,
            'error': f'{type(exc).__name__}: {exc}',
        }


def load_catalog_and_colors(meta_dir: Path, shop_names: dict[int, str]):
    """Load itemTable.kml (primary) + itemTable@cn.xml (attribute overrides) and <color> table."""
    kml_path = meta_dir / 'itemTable.kml'
    root = ET.fromstring(read_xml_text(kml_path))

    colors = {}
    for el in root.findall('.//color'):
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
        }

    # Regional overrides keyed by item id (never mutating base catalog name so 1,513 unique names stay canonical).
    cn_overrides = {}
    cn_path = meta_dir / 'itemTable@cn.xml'
    if cn_path.is_file():
        cn_root = ET.fromstring(read_xml_text(cn_path))
        for el in cn_root.findall('.//kart'):
            iid = coerce_int(el.attrib.get('id'))
            if iid is not None:
                cn_overrides[iid] = dict(el.attrib)

    rows_by_name = defaultdict(list)
    ordered_names = []
    for el in root.findall('.//kart'):
        row = dict(el.attrib)
        iid = coerce_int(row.get('id'))
        if iid in cn_overrides:
            for k, v in cn_overrides[iid].items():
                if k != 'name':
                    row[k] = v
        name = row['name']
        if name not in rows_by_name:
            ordered_names.append(name)
        rows_by_name[name].append(row)

    catalog_entries = []
    for name in ordered_names:
        rows = rows_by_name[name]
        primary = rows[0]
        item_id = coerce_int(primary.get('id'))
        display_name = None
        for r in rows:
            rid = coerce_int(r.get('id'))
            if rid is not None and rid in shop_names:
                display_name = shop_names[rid]
                break
        if not display_name:
            display_name = name
        catalog_entries.append({
            'id': name,
            'name': name,
            'displayName': display_name,
            'itemId': item_id,
            'allItemIds': [coerce_int(r.get('id')) for r in rows if coerce_int(r.get('id')) is not None],
            'grade': coerce_int(primary.get('grade')),
            'engineGrade': coerce_int(primary.get('engineGrade')),
            'kartType': coerce_int(primary.get('kartType')),
            'subCat': coerce_int(primary.get('subCat')),
            'orgColorId': coerce_int(primary.get('orgColorId')),
            'baseKart': coerce_int(primary.get('baseKart')),
            'addonId': coerce_int(primary.get('addonId')),
            'hideChar': (primary.get('hideChar') or '').strip().lower() == 'true',
            'linkCharacterId': coerce_int(primary.get('linkCharacterId')),
        })

    return catalog_entries, colors


def load_pack_map(rho_index_path: Path | None) -> dict[str, str]:
    """Map kart dir name -> DataPack2_*.rho5 pack filename (preferring model.1s pack)."""
    if rho_index_path is None or not rho_index_path.is_file():
        return {}
    raw = json.loads(rho_index_path.read_bytes())
    pack_for_dir = {}
    pack_for_model = {}
    for pack, entries in raw.items():
        for e in entries:
            parts = e.get('path', '').split('/')
            if len(parts) >= 3 and parts[0] == 'kart_':
                dname = parts[1]
                pack_for_dir.setdefault(dname, pack)
                if parts[2].lower() == 'model.1s':
                    pack_for_model[dname] = pack
    pack_for_dir.update(pack_for_model)
    return pack_for_dir


def compute_exporter_signature() -> str:
    h = sha256()
    h.update(f'v{EXPORTER_VERSION}'.encode())
    for p in (HERE / 'export_karts.py', HERE / 'kt_s1_parse.py'):
        h.update(p.read_bytes())
    return h.hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser(description='Export GF3044 karts to Web glTF 2.0')
    ap.add_argument('--kart-cache', required=True, help='Path to unpacked kart_/ directory')
    ap.add_argument('--meta-dir', required=True, help='Path to unpacked etc_/ directory containing itemTable.kml')
    ap.add_argument('--rho-index', default=None, help='Path to kart-rho-index.json')
    ap.add_argument('--data-dir', default=None, help='Optional GF3044 Data/ dir for CN shop display names')
    ap.add_argument('--out-dir', default=str(DEFAULT_OUT), help='Output public/assets/karts directory')
    ap.add_argument('--manifest', default=str(DEFAULT_MANIFEST), help='Output manifest.json path')
    ap.add_argument('--only', default=None, help='Comma-separated list of kart IDs to export')
    ap.add_argument('--resume', action='store_true', help='Skip already-exported karts matching exporter signature')
    ap.add_argument('--workers', type=int, default=min(8, os.cpu_count() or 4), help='Worker process count')
    args = ap.parse_args()

    kart_cache = Path(args.kart_cache).resolve()
    meta_dir = Path(args.meta_dir).resolve()
    rho_index = Path(args.rho_index).resolve() if args.rho_index else None
    data_dir = Path(args.data_dir).resolve() if args.data_dir else None
    out_dir = Path(args.out_dir).resolve()
    manifest_path = Path(args.manifest).resolve()
    tex_dir = out_dir / 'textures'
    common_dir = kart_cache / 'common' if (kart_cache / 'common').is_dir() else None

    only_set = set(x.strip() for x in args.only.split(',') if x.strip()) if args.only else None

    shop_names = load_shop_display_names(data_dir)
    catalog_entries, colors = load_catalog_and_colors(meta_dir, shop_names)
    pack_map = load_pack_map(rho_index)
    default_color = colors.get(1, {'base': (200, 200, 200), 'high': (255, 255, 255)})

    disk_dirs = {p.name: p for p in kart_cache.iterdir() if p.is_dir() and p.name not in SKIP_DIRS}
    catalog_names = {c['name'] for c in catalog_entries}
    extra_model_dirs = sorted(
        dname for dname, dpath in disk_dirs.items()
        if dname not in catalog_names and (dpath / 'model.1s').is_file()
    )

    # Assemble all candidate entries (1,513 catalog + 32 assets_only)
    all_records = []
    for c in catalog_entries:
        rec = dict(c)
        rec['inCatalog'] = True
        all_records.append(rec)
    for dname in extra_model_dirs:
        all_records.append({
            'id': dname,
            'name': dname,
            'displayName': dname,
            'itemId': None,
            'allItemIds': [],
            'grade': None,
            'engineGrade': None,
            'kartType': None,
            'subCat': None,
            'orgColorId': None,
            'baseKart': None,
            'addonId': None,
            'hideChar': False,
            'linkCharacterId': None,
            'inCatalog': False,
        })

    if only_set is not None:
        all_records = [r for r in all_records if r['id'] in only_set]
        found = {r['id'] for r in all_records}
        missing_only = sorted(only_set - found)
        if missing_only:
            raise SystemExit(f'--only contains unknown kart IDs: {missing_only}')

    exporter_sig = compute_exporter_signature()
    prev_manifest_karts = {}
    if args.resume and manifest_path.is_file():
        try:
            prev_manifest_karts = json.loads(manifest_path.read_bytes()).get('karts') or {}
        except Exception:
            prev_manifest_karts = {}
    jobs = []
    resolution_map = {}

    for rec in all_records:
        name = rec['name']
        dpath = disk_dirs.get(name)
        model_dir = None
        model_source_kind = None
        missing_reason = None

        if dpath is not None and (dpath / 'model.1s').is_file():
            model_dir = dpath
            model_source_kind = 'direct'
        elif dpath is not None:
            # Check param.xml / param@cn.xml / param@kr.xml / param@tw.xml for addModelFolder inheritance.
            raw_p = {}
            for pf in ('param.xml', 'param.kml', 'param@cn.xml', 'param@kr.xml', 'param@tw.xml'):
                pp = find_file_ci(dpath, pf)
                if pp is not None:
                    raw_p.update(parse_xml_attrs(pp))
            amf = (raw_p.get('addModelFolder') or '').strip()
            if amf and amf in disk_dirs and (disk_dirs[amf] / 'model.1s').is_file():
                model_dir = disk_dirs[amf]
                model_source_kind = f'addModelFolder:{amf}'
            else:
                files = sorted(f.name for f in dpath.iterdir() if f.is_file())
                missing_reason = f'Directory kart_/{name} exists without model.1s (files: {", ".join(files[:8])})'
        else:
            missing_reason = f'No kart_/{name} directory or model.1s in GF3044 DataPack2 archives'

        resolution_map[rec['id']] = {
            'model_source_kind': model_source_kind,
            'missing_reason': missing_reason,
            'model_dir_name': model_dir.name if model_dir else None,
        }

        if model_dir is not None:
            col = colors.get(rec['orgColorId'], default_color)
            pack_name = pack_map.get(model_dir.name) or pack_map.get(name) or 'DataPack2'
            # Signature depends on exporter + model source + own param/color
            sig_h = sha256()
            sig_h.update(f'{exporter_sig}|{model_dir.name}|{rec["orgColorId"]}|{col["base"]}|{col["high"]}'.encode())
            prev_rec = prev_manifest_karts.get(rec['id']) or {}
            jobs.append({
                'id': rec['id'],
                'name': name,
                'kart_dir': str(dpath) if dpath is not None else None,
                'model_dir': str(model_dir),
                'common_dir': str(common_dir) if common_dir is not None else None,
                'out_dir': str(out_dir),
                'tex_dir': str(tex_dir),
                'primary_rgb': list(col['base']),
                'high_rgb': list(col['high']),
                'hide_char': rec['hideChar'],
                'pack_name': pack_name,
                'model_source_rel': f'kart_/{model_dir.name}',
                'resume': args.resume,
                'signature': sig_h.hexdigest()[:16],
                'prev_sig': prev_rec.get('signature'),
                'prev_stats': prev_rec.get('stats'),
            })

    print(f'Exporting {len(jobs)} karts (of {len(all_records)} total entries) with {args.workers} workers...')
    results_by_id = {}
    if args.workers <= 1 or len(jobs) <= 4:
        for j in jobs:
            res = export_one_kart(j)
            results_by_id[res['id']] = res
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for idx, res in enumerate(pool.map(export_one_kart, jobs), 1):
                results_by_id[res['id']] = res
                if idx % 200 == 0 or idx == len(jobs):
                    print(f'  progress: {idx}/{len(jobs)}')

    # Build index.json & manifest.json
    index_karts = []
    manifest_entries = {}
    stats = {
        'catalog': 0,
        'exported': 0,
        'missingModel': 0,
        'assetsOnly': 0,
        'unsupported': 0,
    }
    agg = {
        'directModels': 0,
        'inheritedAddModelFolder': 0,
        'withAnimations': 0,
        'withTransformBooster': 0,
        'withExtraClipsF04F06': 0,
        'boundPrsChannels': 0,
        'unboundPrsChannels': 0,
        'boundVisChannels': 0,
        'unboundVisChannels': 0,
        'failures': [],
    }

    for rec in all_records:
        kid = rec['id']
        in_cat = rec['inCatalog']
        if in_cat:
            stats['catalog'] += 1
        res = results_by_id.get(kid)
        rinfo = resolution_map[kid]

        if res is None:
            status = 'missing_model'
            reason = rinfo['missing_reason']
            model_url = None
            meta_url = None
            stats['missingModel'] += 1
        elif not res['ok']:
            status = 'unsupported'
            reason = res['error']
            model_url = None
            meta_url = None
            stats['unsupported'] += 1
            agg['failures'].append({'id': kid, 'error': res['error']})
        elif not in_cat:
            status = 'assets_only'
            reason = f'Model directory kart_/{kid} exists in DataPack2 but has no row in etc_/itemTable.kml'
            model_url = None
            meta_url = None
            stats['assetsOnly'] += 1
        else:
            status = 'exported'
            reason = None
            model_url = f'/assets/karts/{kid}/kart.gltf'
            meta_url = f'/assets/karts/{kid}/kart_meta.json'
            stats['exported'] += 1

        if res and res['ok']:
            if rinfo['model_source_kind'] == 'direct':
                agg['directModels'] += 1
            elif (rinfo['model_source_kind'] or '').startswith('addModelFolder:'):
                agg['inheritedAddModelFolder'] += 1
            st = res.get('stats') or {}
            meta = res.get('meta') or {}
            if meta.get('animations'):
                agg['withAnimations'] += 1
            if meta.get('transform', {}).get('enabled'):
                agg['withTransformBooster'] += 1
            if st.get('extraClips'):
                agg['withExtraClipsF04F06'] += 1
            agg['boundPrsChannels'] += st.get('boundPrsChannels', 0)
            agg['unboundPrsChannels'] += st.get('unboundPrsChannels', 0)
            agg['boundVisChannels'] += st.get('boundVisChannels', 0)
            agg['unboundVisChannels'] += st.get('unboundVisChannels', 0)

        index_karts.append({
            'id': kid,
            'name': rec['name'],
            'displayName': rec['displayName'],
            'itemId': rec['itemId'],
            'status': status,
            'reason': reason,
            'grade': rec['grade'],
            'engineGrade': rec['engineGrade'],
            'kartType': rec['kartType'],
            'subCat': rec['subCat'],
            'orgColorId': rec['orgColorId'],
            'baseKart': rec['baseKart'],
            'addonId': rec['addonId'],
            'hideChar': rec['hideChar'],
            'linkCharacterId': rec['linkCharacterId'],
            'modelUrl': model_url,
            'metaUrl': meta_url,
        })

        manifest_entries[kid] = {
            'status': status,
            'inCatalog': in_cat,
            'itemId': rec['itemId'],
            'allItemIds': rec['allItemIds'],
            'displayName': rec['displayName'],
            'modelSource': rinfo['model_source_kind'] or 'missing',
            'reason': reason,
            'hasAssetDir': bool(res and res['ok']),
            'signature': res.get('signature') if (res and res['ok']) else None,
            'stats': res.get('stats') if (res and res['ok']) else None,
        }

    index_doc = {
        'version': 1,
        'source': 'GF3044 DataPack2 + etc_/itemTable.kml',
        'stats': stats,
        'karts': index_karts,
    }
    dump_json(out_dir / 'index.json', index_doc, pretty=True)

    manifest_doc = {
        'version': 1,
        'source': 'GF3044 DataPack2 + etc_/itemTable.kml',
        'partial': only_set is not None,
        'stats': stats,
        'summary': agg,
        'karts': manifest_entries,
    }
    dump_json(manifest_path, manifest_doc, pretty=True)

    print('Done:', json.dumps({'stats': stats, 'summary': agg}, ensure_ascii=False))
    if agg['failures']:
        print('FAILURES:', agg['failures'][:10], file=sys.stderr)


if __name__ == '__main__':
    main()
