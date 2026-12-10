#!/usr/bin/env python3
"""Export GF3044 booster and boosterWave effects from effect.rho to Web GLB.

The effect scenes use the same Object47 graph as tracks. Geometry is baked into
glTF meshes; PRS controllers become one animation clip; alpha and UV controller
keys are carried in material extras for the runtime sampler in exhaust.ts.

Usage:
  python3 scripts/gf3044/export_effects.py \
    --data /path/to/Data \
    --out-dir public/assets/effects/gf3044 \
    --manifest public/assets/effects/gf3044/manifest.json
"""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import struct
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import kt_s1_parse as S
from rho_extract import RhoArchive
from export_karts import (
    clean_float_list,
    decode_float_curve,
    decode_rotation_curve,
    decode_vec3_curve,
    eval_float_curve,
    mat3_to_quat,
)
from export_characters import build_glb_bytes

REPO_ROOT = HERE.parents[1]
DEFAULT_OUT = REPO_ROOT / "public" / "assets" / "effects" / "gf3044"
DEFAULT_MANIFEST = DEFAULT_OUT / "manifest.json"

BOOSTER_STYLES = (
    "8soon",
    "8main",
    "8sub",
    "85main",
    "85sub",
    "9soon",
    "9main",
    "9sub",
    "10soon1",
    "10main1",
    "10main",
    "10sub1",
    "11soon",
    "11main1",
    "11main2",
    "11sub",
    "12soon",
    "12main1",
    "12main2",
)
WAVE_STYLES = ("boost8", "driftBoost9")


def unwrap(value):
    return value["value"] if isinstance(value, dict) and "value" in value else value


def sha256_bytes(data: bytes) -> str:
    return sha256(data).hexdigest()


def read_entry(archive: RhoArchive, entries: dict[str, dict], path: str) -> bytes:
    entry = entries[path]
    return archive.read_entry(entry["index"], entry["key"], entry["size"])


def find_texture(folder: Path, name: str) -> Path:
    direct = folder / f"{name}.png"
    if direct.is_file():
        return direct
    wanted = name.casefold()
    matches = [path for path in folder.glob("*.png") if path.stem.casefold() == wanted]
    if len(matches) != 1:
        raise FileNotFoundError(f"texture {name!r} not found in {folder} (matches={len(matches)})")
    return matches[0]


def slot_value(node: dict, index: int) -> dict | None:
    slots = node.get("slots") or []
    if index >= len(slots) or not slots[index]:
        return None
    return unwrap(slots[index])


def find_slot(node: dict, kind: str | None = None, class_name: str | None = None) -> dict | None:
    for slot in node.get("slots") or []:
        if not slot:
            continue
        value = unwrap(slot)
        if kind is not None and value.get("kind") != kind:
            continue
        if class_name is not None and value.get("className") != class_name:
            continue
        return value
    return None


def controller_cycle_mode(controller: dict | None) -> int:
    if not controller:
        return 0
    base = controller.get("base") or {}
    return int(base.get("cycleMode") or 0)


def controller_stop(controller: dict | None) -> float:
    if not controller:
        return 0.0
    base = controller.get("base") or {}
    stop = int(base.get("stop") or 0)
    if stop > 0x7FFFFFFF:
        stop -= 0x100000000
    return float(max(0, stop))


def valid_keys(keys: list[tuple[int, object]]) -> list[tuple[int, object]]:
    # Some texture controllers encode a pre-roll key as a wrapped negative
    # u32 time. The effect starts at t=0; those keys are not part of the clip.
    return [(t, value) for t, value in keys if 0 <= t <= 10_000_000]


def opacity_frames(controller: dict | None) -> list[list[float]] | None:
    if not controller:
        return None
    keys = valid_keys(decode_float_curve(unwrap(controller.get("keys"))))
    if not keys:
        return None
    return [[float(t), float(min(1.0, max(0.0, v)))] for t, v in keys]


def uv_frames(texture: dict, duration_ms: float) -> tuple[list[list[float]] | None, float]:
    controllers = [unwrap(c) if c else None for c in texture.get("uvControllers") or []]
    u = valid_keys(decode_float_curve(unwrap(controllers[0].get("keys")))) if controllers[0] else []
    v = valid_keys(decode_float_curve(unwrap(controllers[1].get("keys")))) if controllers[1] else []
    if not u and not v:
        return None, duration_ms
    times = sorted({t for t, _ in u} | {t for t, _ in v})
    frames = [[float(t), float(eval_float_curve(u, t)), float(eval_float_curve(v, t))] for t in times]
    stops = [
        controller_stop(controllers[0]),
        controller_stop(controllers[1]),
    ]
    period = max([duration_ms, *stops, float(times[-1])])
    return frames, period


def material_extras(
    source: str,
    texture: dict,
    alpha: dict | None,
    prs: dict | None,
) -> dict:
    alpha_controller = unwrap(texture.get("alphaController")) if texture.get("alphaController") else None
    if alpha_controller is None and alpha and alpha.get("alphaController"):
        alpha_controller = unwrap(alpha.get("alphaController"))
    duration = 0.0
    if prs:
        for curve_name, decoder in (
            ("position", decode_vec3_curve),
            ("rotation", decode_rotation_curve),
            ("scale", decode_vec3_curve),
        ):
            curve = unwrap(prs.get(curve_name)) if prs.get(curve_name) else None
            if not curve:
                continue
            keys = decoder(curve)
            if keys:
                duration = max(duration, float(keys[-1][0]))
    alpha_keys = opacity_frames(alpha_controller)
    if alpha_keys:
        duration = max(duration, float(alpha_keys[-1][0]))
    frames, duration = uv_frames(texture, duration)
    alpha_cycle = controller_cycle_mode(alpha_controller)
    uv_cycle = max(
        [controller_cycle_mode(unwrap(c)) for c in texture.get("uvControllers") or [] if c],
        default=0,
    )
    duration = max(
        duration,
        controller_stop(alpha_controller),
    )
    extras: dict = {
        "source": source,
        "texture": texture.get("name"),
        "cycleMode": alpha_cycle if alpha_controller else uv_cycle,
        "durationMs": duration,
    }
    if alpha and int(alpha.get("dstBlend") or 0) == 2:
        extras["additive"] = True
    if alpha:
        extras["srcBlend"] = alpha.get("srcBlend")
        extras["dstBlend"] = alpha.get("dstBlend")
    if frames:
        extras["uvFrames"] = frames
        extras["uvPeriodMs"] = duration
        extras["uvScale"] = [1.0, 1.0]
    if alpha_keys:
        extras["opacityFrames"] = alpha_keys
    return extras


class Bin:
    def __init__(self):
        self.data = bytearray()
        self.buffer_views: list[dict] = []
        self.accessors: list[dict] = []

    def view(self, payload: bytes, target: int | None = None) -> int:
        while len(self.data) % 4:
            self.data.append(0)
        offset = len(self.data)
        self.data.extend(payload)
        view = {"buffer": 0, "byteOffset": offset, "byteLength": len(payload)}
        if target is not None:
            view["target"] = target
        self.buffer_views.append(view)
        return len(self.buffer_views) - 1

    def accessor(
        self,
        view: int,
        component_type: int,
        count: int,
        accessor_type: str,
        minimum=None,
        maximum=None,
    ) -> int:
        accessor = {
            "bufferView": view,
            "componentType": component_type,
            "count": count,
            "type": accessor_type,
        }
        if minimum is not None:
            accessor["min"] = minimum
        if maximum is not None:
            accessor["max"] = maximum
        self.accessors.append(accessor)
        return len(self.accessors) - 1


class EffectGltfBuilder:
    def __init__(self, source_path: str):
        self.source_path = source_path
        self.bin = Bin()
        self.nodes: list[dict] = []
        self.meshes: list[dict] = []
        self.materials: list[dict] = []
        self.images: list[dict] = []
        self.textures: list[dict] = []
        self.samplers: list[dict] = []
        self.animations: list[dict] = []
        self.animation_tracks: list[tuple[int, str, dict]] = []
        self.texture_cache: dict[str, int] = {}
        self.image_cache: dict[str, int] = {}
        self.material_cache: dict[tuple, int] = {}
        self.scene_folder: Path | None = None

    def add_texture(self, name: str, address_u: int, address_v: int) -> int:
        key = f"{name}|{address_u}|{address_v}"
        if key in self.texture_cache:
            return self.texture_cache[key]
        assert self.scene_folder is not None
        path = find_texture(self.scene_folder, name)
        raw = path.read_bytes()
        digest = sha256_bytes(raw)
        image_index = self.image_cache.get(digest)
        if image_index is None:
            view = self.bin.view(raw)
            self.images.append({"bufferView": view, "mimeType": "image/png", "name": path.name})
            image_index = len(self.images) - 1
            self.image_cache[digest] = image_index
        wrap = lambda value: 10497 if int(value or 0) == 1 else 33071
        self.samplers.append({"wrapS": wrap(address_u), "wrapT": wrap(address_v)})
        self.textures.append({"source": image_index, "sampler": len(self.samplers) - 1})
        index = len(self.textures) - 1
        self.texture_cache[key] = index
        return index

    def add_material(self, texture: dict, alpha: dict | None, prs: dict | None) -> int:
        source = f"{self.source_path}/{texture.get('name')}.png"
        extras = material_extras(self.source_path, texture, alpha, prs)
        texture_index = self.add_texture(
            str(texture.get("name")),
            int(texture.get("addressU") or 0),
            int(texture.get("addressV") or 0),
        )
        key = (
            texture_index,
            bool(extras.get("additive")),
            json.dumps(extras.get("opacityFrames"), separators=(",", ":")),
            json.dumps(extras.get("uvFrames"), separators=(",", ":")),
        )
        if key in self.material_cache:
            return self.material_cache[key]
        material = {
            "name": f"{texture.get('name')}-effect",
            "extensions": {"KHR_materials_unlit": {}},
            "doubleSided": True,
            "alphaMode": "BLEND",
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": texture_index},
                "metallicFactor": 0,
                "roughnessFactor": 1,
            },
            "extras": extras,
        }
        self.materials.append(material)
        index = len(self.materials) - 1
        self.material_cache[key] = index
        return index

    def add_mesh(self, vertex_data: dict, material: int) -> int:
        positions = vertex_data.get("positions") or []
        normals = vertex_data.get("normals") or []
        uvs = vertex_data.get("uvs") or []
        indices = vertex_data.get("indices") or []
        if not positions or not indices:
            raise ValueError("effect mesh is missing positions or indices")
        pos = np.asarray(positions, dtype="<f4")
        uv = np.asarray([entry[0] if entry else (0.0, 0.0) for entry in uvs], dtype="<f4")
        idx = np.asarray(indices, dtype="<u2")
        attributes = {"POSITION": self.bin.accessor(
            self.bin.view(pos.tobytes(), 34962),
            5126,
            len(pos),
            "VEC3",
            clean_float_list(pos.min(axis=0)),
            clean_float_list(pos.max(axis=0)),
        )}
        if len(uv) == len(pos):
            attributes["TEXCOORD_0"] = self.bin.accessor(
                self.bin.view(uv.tobytes(), 34962),
                5126,
                len(uv),
                "VEC2",
            )
        if len(normals) == len(pos):
            normal = np.asarray(normals, dtype="<f4")
            attributes["NORMAL"] = self.bin.accessor(
                self.bin.view(normal.tobytes(), 34962),
                5126,
                len(normal),
                "VEC3",
            )
        index_accessor = self.bin.accessor(
            self.bin.view(idx.tobytes(), 34963),
            5123,
            len(idx),
            "SCALAR",
        )
        self.meshes.append({
            "name": f"effect-mesh-{len(self.meshes)}",
            "primitives": [{
                "attributes": attributes,
                "indices": index_accessor,
                "material": material,
                "mode": 4,
            }],
        })
        return len(self.meshes) - 1

    def build_node(self, wrapped) -> int:
        node = unwrap(wrapped)
        gltf_node: dict = {"name": node.get("name") or node.get("className") or "node"}
        transform = node.get("transform")
        if isinstance(transform, dict):
            basis = np.asarray(transform.get("basis"), dtype=np.float64)
            gltf_node["translation"] = clean_float_list(transform.get("translation") or (0, 0, 0))
            gltf_node["rotation"] = clean_float_list(mat3_to_quat(basis))
            gltf_node["scale"] = clean_float_list(transform.get("scale") or (1, 1, 1))
        elif isinstance(transform, list) and len(transform) == 3:
            basis = np.asarray(transform, dtype=np.float64)
            gltf_node["translation"] = clean_float_list(node.get("position") or (0, 0, 0))
            gltf_node["rotation"] = clean_float_list(mat3_to_quat(basis))
            gltf_node["scale"] = clean_float_list(node.get("scale") or (1, 1, 1))

        geometry = node.get("vertexData")
        if geometry:
            texture = find_slot(node, kind="texture")
            if texture is None:
                raise ValueError(f"{self.source_path}: mesh {gltf_node['name']} has no texture")
            alpha = find_slot(node, class_name="AlphaProperty")
            prs = find_slot(node, class_name="PrsTontroller")
            material = self.add_material(unwrap(texture), alpha, prs)
            gltf_node["mesh"] = self.add_mesh(unwrap(geometry), material)

        prs = find_slot(node, class_name="PrsTontroller")
        node_index = len(self.nodes)
        self.nodes.append(gltf_node)
        if prs:
            for channel, path in (("position", "translation"), ("rotation", "rotation"), ("scale", "scale")):
                curve = unwrap(prs.get(channel)) if prs.get(channel) else None
                if curve:
                    self.animation_tracks.append((node_index, path, curve))

        children = []
        for child in node.get("children") or []:
            children.append(self.build_node(child))
        if children:
            gltf_node["children"] = children
        return node_index

    def add_animation(self) -> None:
        if not self.animation_tracks:
            return
        samplers = []
        channels = []
        for node_index, path, curve in self.animation_tracks:
            if path == "rotation":
                keys = decode_rotation_curve(curve)
                values = np.asarray([q for _, q in keys], dtype="<f4")
                accessor_type = "VEC4"
            else:
                keys = decode_vec3_curve(curve)
                values = np.asarray([v for _, v in keys], dtype="<f4")
                accessor_type = "VEC3"
            if not keys:
                continue
            times = np.asarray([t / 1000.0 for t, _ in keys], dtype="<f4")
            time_accessor = self.bin.accessor(
                self.bin.view(times.tobytes()),
                5126,
                len(times),
                "SCALAR",
                [float(times[0])],
                [float(times[-1])],
            )
            value_accessor = self.bin.accessor(
                self.bin.view(values.tobytes()),
                5126,
                len(values),
                accessor_type,
            )
            samplers.append({
                "input": time_accessor,
                "output": value_accessor,
                "interpolation": "LINEAR",
            })
            channels.append({
                "sampler": len(samplers) - 1,
                "target": {"node": node_index, "path": path},
            })
        if channels:
            self.animations.append({"name": "effect", "channels": channels, "samplers": samplers})

    def finish(self) -> tuple[bytes, dict]:
        self.add_animation()
        gltf = {
            "asset": {"version": "2.0", "generator": "gf3044-effect-exporter"},
            "extensionsUsed": ["KHR_materials_unlit"],
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": self.nodes,
            "meshes": self.meshes,
            "materials": self.materials,
            "images": self.images,
            "textures": self.textures,
            "samplers": self.samplers,
            "accessors": self.bin.accessors,
            "bufferViews": self.bin.buffer_views,
            "buffers": [{"byteLength": len(self.bin.data)}],
        }
        if self.animations:
            gltf["animations"] = self.animations
        stats = {
            "nodes": len(self.nodes),
            "meshNodes": sum(1 for node in self.nodes if "mesh" in node),
            "primitives": sum(len(mesh["primitives"]) for mesh in self.meshes),
            "materialCount": len(self.materials),
            "textureCount": len(self.textures),
            "animations": len(self.animations),
            "animationChannels": sum(len(anim["channels"]) for anim in self.animations),
        }
        return build_glb_bytes(gltf, bytes(self.bin.data)), stats


def parse_scene(path: Path):
    data = path.read_bytes()
    graph = S.Graph()
    graph.PARSERS = S.TRACK_PARSERS
    reader = S.Reader(data)
    root = graph.read_object(reader)
    if reader.pos != len(data):
        raise ValueError(f"{path}: trailing {len(data) - reader.pos} bytes")
    return root


def export_scene(scene_path: Path, source_path: str) -> tuple[bytes, dict]:
    root = parse_scene(scene_path)
    builder = EffectGltfBuilder(source_path)
    builder.scene_folder = scene_path.parent
    root_index = builder.build_node(root)
    glb, stats = builder.finish()
    stats["root"] = root_index
    return glb, stats


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True, help="Directory containing effect.rho")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    args = parser.parse_args()

    archive_path = args.data / "effect.rho"
    archive = RhoArchive(archive_path)
    entries = {entry["path"]: entry for entry in archive.entries()}
    args.out_dir.mkdir(parents=True, exist_ok=True)

    manifest = {
        "version": 1,
        "archive": {
            "name": archive_path.name,
            "sha256": sha256_bytes(archive_path.read_bytes()),
        },
        "boosters": {},
        "waves": {},
    }

    with np.errstate(all="ignore"):
        for style in BOOSTER_STYLES:
            source = f"booster/{style}/booster.1s"
            if source not in entries:
                raise FileNotFoundError(f"missing {source} in effect.rho")
            temp = args.out_dir / f".{style}.tmp"
            # Parse directly from the archive through a small temporary tree so
            # texture lookup stays next to the source scene.
            source_dir = args.out_dir / ".source" / "booster" / style
            source_dir.mkdir(parents=True, exist_ok=True)
            scene = source_dir / "booster.1s"
            scene.write_bytes(read_entry(archive, entries, source))
            for entry_path in entries:
                if entry_path.startswith(f"booster/{style}/") and entry_path.lower().endswith(".png"):
                    target = source_dir / Path(entry_path).name
                    target.write_bytes(read_entry(archive, entries, entry_path))
            glb, stats = export_scene(scene, f"effect.rho/{source}")
            output = args.out_dir / f"{style}-booster.glb"
            output.write_bytes(glb)
            manifest["boosters"][style] = {
                "glb": output.name,
                "bytes": len(glb),
                "sha256": sha256_bytes(glb),
                "source": f"effect.rho/{source}",
                "sourceSha256": sha256_bytes(scene.read_bytes()),
                **stats,
            }
            for entry_path in sorted(entries):
                if entry_path.startswith(f"booster/{style}/") and entry_path.lower().endswith(".png"):
                    target = source_dir / Path(entry_path).name
                    manifest["boosters"][style].setdefault("textures", {})[target.name] = {
                        "bytes": target.stat().st_size,
                        "sha256": sha256_bytes(target.read_bytes()),
                    }
            temp.unlink(missing_ok=True)

        for style in WAVE_STYLES:
            source = f"boosterWave/{style}.1s"
            if source not in entries:
                raise FileNotFoundError(f"missing {source} in effect.rho")
            source_dir = args.out_dir / ".source" / "boosterWave"
            source_dir.mkdir(parents=True, exist_ok=True)
            scene = source_dir / f"{style}.1s"
            scene.write_bytes(read_entry(archive, entries, source))
            for entry_path in entries:
                if entry_path.startswith("boosterWave/") and entry_path.lower().endswith(".png"):
                    target = source_dir / Path(entry_path).name
                    target.write_bytes(read_entry(archive, entries, entry_path))
            glb, stats = export_scene(scene, f"effect.rho/{source}")
            output = args.out_dir / f"{style}-wave.glb"
            output.write_bytes(glb)
            manifest["waves"][style] = {
                "glb": output.name,
                "bytes": len(glb),
                "sha256": sha256_bytes(glb),
                "source": f"effect.rho/{source}",
                "sourceSha256": sha256_bytes(scene.read_bytes()),
                **stats,
            }

    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    args.manifest.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    shutil.rmtree(args.out_dir / ".source", ignore_errors=True)
    print(f"Exported {len(manifest['boosters'])} booster styles and {len(manifest['waves'])} waves")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
