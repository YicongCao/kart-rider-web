"""Render a GF3044 3D action mesh and its texture into a transparent PNG.

The source action is a KartRider `.1s` object graph. The first `ReTriList`
contains the glyph mesh; the `.dds` texture supplies the letter colors. Mesh
coverage becomes the PNG alpha channel, so the texture's black background is
not baked into the output.
"""

import argparse
import io
import math
from pathlib import Path
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kt_s1_parse as k


def read_mesh(action_bytes: bytes, mesh_index: int = 0):
    graph = k.Graph()
    graph.PARSERS = k.TRACK_PARSERS
    reader = k.Reader(action_bytes)
    graph.read_object(reader)
    meshes = []
    for obj in graph.objects.values():
        if isinstance(obj, dict) and obj.get("className") == "ReTriList":
            vertex_data = obj["vertexData"]
            meshes.append(vertex_data["value"] if isinstance(vertex_data, dict) and "value" in vertex_data else vertex_data)
    if mesh_index >= len(meshes):
        raise ValueError(f"Action has {len(meshes)} ReTriList meshes; index {mesh_index} is unavailable")
    return meshes[mesh_index]


def _resize_float(array: np.ndarray, width: int, height: int) -> np.ndarray:
    return np.array(Image.fromarray(array.astype(np.float32), mode="F").resize((width, height), Image.LANCZOS))


def render_action_art(
    action_bytes: bytes,
    texture_bytes: bytes,
    scale: int = 4,
    supersample: int = 3,
    pad: int = 4,
    mesh_index: int = 0,
) -> Image.Image:
    if scale < 1 or supersample < 1 or pad < 0:
        raise ValueError("scale and supersample must be positive; pad cannot be negative")
    mesh = read_mesh(action_bytes, mesh_index)
    positions = np.array(mesh["positions"], dtype=np.float64)
    uvs = np.array([point[0] for point in mesh["uvs"]], dtype=np.float64)
    indices = np.array(mesh["indices"], dtype=np.int32)
    with Image.open(io.BytesIO(texture_bytes)) as source:
        texture = np.array(source.convert("RGBA"), dtype=np.float32) / 255.0
    texture_height, texture_width = texture.shape[:2]

    factor = scale * supersample
    margin = pad * supersample
    x_min, x_max = positions[:, 0].min(), positions[:, 0].max()
    z_min, z_max = positions[:, 2].min(), positions[:, 2].max()
    width = int(math.ceil((x_max - x_min) * factor)) + 2 * margin
    height = int(math.ceil((z_max - z_min) * factor)) + 2 * margin
    color = np.zeros((height, width, 4), dtype=np.float32)
    depth = np.full((height, width), -1e18, dtype=np.float32)

    for offset in range(0, len(indices), 3):
        ia, ib, ic = indices[offset : offset + 3]
        triangle = positions[[ia, ib, ic]]
        triangle_uv = uvs[[ia, ib, ic]]
        screen_x = (triangle[:, 0] - x_min) * factor + margin
        screen_y = (z_max - triangle[:, 2]) * factor + margin
        left = max(0, int(math.floor(screen_x.min())))
        right = min(width - 1, int(math.ceil(screen_x.max())))
        top = max(0, int(math.floor(screen_y.min())))
        bottom = min(height - 1, int(math.ceil(screen_y.max())))
        if left > right or top > bottom:
            continue
        area = (
            (screen_x[1] - screen_x[0]) * (screen_y[2] - screen_y[0])
            - (screen_x[2] - screen_x[0]) * (screen_y[1] - screen_y[0])
        )
        if abs(area) < 1e-9:
            continue
        xs = np.arange(left, right + 1, dtype=np.float64) + 0.5
        ys = np.arange(top, bottom + 1, dtype=np.float64) + 0.5
        grid_x, grid_y = np.meshgrid(xs, ys)
        w0 = (
            (screen_x[1] - grid_x) * (screen_y[2] - grid_y)
            - (screen_x[2] - grid_x) * (screen_y[1] - grid_y)
        ) / area
        w1 = (
            (screen_x[2] - grid_x) * (screen_y[0] - grid_y)
            - (screen_x[0] - grid_x) * (screen_y[2] - grid_y)
        ) / area
        w2 = 1 - w0 - w1
        inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not inside.any():
            continue
        triangle_depth = w0 * triangle[0, 1] + w1 * triangle[1, 1] + w2 * triangle[2, 1]
        u = w0 * triangle_uv[0, 0] + w1 * triangle_uv[1, 0] + w2 * triangle_uv[2, 0]
        v = w0 * triangle_uv[0, 1] + w1 * triangle_uv[1, 1] + w2 * triangle_uv[2, 1]
        tex_x = np.floor((u % 1.0) * texture_width).astype(np.int32) % texture_width
        tex_y = np.floor((v % 1.0) * texture_height).astype(np.int32) % texture_height
        sampled = texture[tex_y, tex_x, :3]
        sub_color = color[top : bottom + 1, left : right + 1, :3]
        sub_alpha = color[top : bottom + 1, left : right + 1, 3]
        sub_depth = depth[top : bottom + 1, left : right + 1]
        take = inside & (triangle_depth > sub_depth + 1e-6)
        sub_color[take] = sampled[take]
        sub_alpha[take] = 1.0
        sub_depth[take] = triangle_depth[take]

    alpha = color[:, :, 3]
    premultiplied = color[:, :, :3] * alpha[:, :, None]
    target_width = int(round(width / supersample))
    target_height = int(round(height / supersample))
    alpha = _resize_float(alpha, target_width, target_height)
    premultiplied = np.stack(
        [_resize_float(premultiplied[:, :, channel], target_width, target_height) for channel in range(3)],
        axis=2,
    )
    rgb = np.zeros_like(premultiplied)
    visible = alpha > 1e-8
    rgb[visible] = premultiplied[visible] / alpha[visible, None]
    rgba = np.dstack([np.clip(rgb, 0, 1), np.clip(alpha, 0, 1)])
    image = Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), "RGBA")
    bounds = image.getchannel("A").getbbox()
    if bounds is None:
        raise ValueError("Action mesh produced no visible pixels")
    left = max(0, bounds[0] - pad)
    top = max(0, bounds[1] - pad)
    right = min(image.width, bounds[2] + pad)
    bottom = min(image.height, bounds[3] + pad)
    return image.crop((left, top, right, bottom))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--action", type=Path, required=True)
    parser.add_argument("--texture", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--scale", type=int, default=4)
    parser.add_argument("--supersample", type=int, default=3)
    parser.add_argument("--pad", type=int, default=4)
    parser.add_argument("--mesh-index", type=int, default=0)
    args = parser.parse_args()
    image = render_action_art(
        args.action.read_bytes(),
        args.texture.read_bytes(),
        args.scale,
        args.supersample,
        args.pad,
        args.mesh_index,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    image.save(args.output)
    print(f"Rendered {args.output} ({image.width}×{image.height})")


if __name__ == "__main__":
    main()
