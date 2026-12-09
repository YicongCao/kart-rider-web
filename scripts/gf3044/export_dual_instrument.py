#!/usr/bin/env python3
"""Export the three GF3044 X-generation dashboard scenes as Canvas layers."""
import argparse
import hashlib
import json
from pathlib import Path
import struct

import numpy as np

from kt_s1_parse import Graph, Reader, TRACK_PARSERS, parse_sa
from rho5_unpack import extract_payload, read_table
from scene import matrix

FOLDER = "gui/tachometer/dual"
TEXTURE_OUTPUT = Path("public/assets/ui/gf3044/skins/dual")
SCENE_OUTPUT = Path("src/ui/kart-instrument-dual.scene.json")
PANEL_NAMES = {"idle": "xgen_bg1", "engage": "xgen_bg2", "release": "xgen_bg3"}


def integers(attributes, key):
    return [int(value) for value in attributes[key].split()]


def vector(attributes, key):
    return [float(value) for value in attributes[key].split()]


def proof(archive, entry, blob):
    return {"archive": archive, "entry": entry, "bytes": len(blob),
            "sha256": hashlib.sha256(blob).hexdigest()}


def keyframes(controller, field, components):
    curve = controller[field]["value"]
    base = controller["base"]
    if (curve["keyType"] != 0 or curve["kind"] != "fixed"
            or (base["frequency"], base["phase"], base["cycleMode"]) != (1.0, 0, 2)):
        raise ValueError(f"Unsupported {field} controller")
    result = []
    for record in curve["records"]:
        tick, *values = struct.unpack(f"<I{3 * components}f", record)
        result.append([tick, *[values[i:i + components] for i in range(0, len(values), components)]])
    times = [key[0] for key in result]
    if not times or times != sorted(set(times)) or [times[0], times[-1]] != [base["start"], base["stop"]]:
        raise ValueError(f"{field} keys do not match the controller interval")
    return result


def position_nodes(chain, points, override=None):
    transform = np.eye(4)
    for node in chain:
        local = matrix(node)
        if override is not None and node is override[0]:
            local[:3, :3] = np.asarray(node["transform"]) * override[1]
        transform = transform @ local
    return points @ transform[:3, :3].T + transform[:3, 3]


def decode_layers(blob):
    graph = Graph()
    graph.PARSERS = TRACK_PARSERS
    reader = Reader(blob)
    root = graph.read_object(reader)["value"]
    if reader.pos != len(blob) or root["className"] != "Relement":
        raise ValueError("Expected a complete Relement dashboard scene")
    layers = []

    def visit(node, parents):
        chain = (*parents, node)
        slots = [slot["value"] for slot in node["slots"] if slot]
        if node["nodeEnabled"] != 1:
            raise ValueError(f"Unexpected disabled layer {node['name']}")
        for child in node["children"]:
            visit(child["value"], chain)
        if node["className"] == "Relement":
            return
        if node["className"] != "ReTriList" or node["children"]:
            raise ValueError(f"Unsupported dashboard mesh {node['className']}")

        mesh = node["vertexData"]["value"]
        uv = {tuple(coords[0]): index for index, coords in enumerate(mesh["uvs"])}
        corners = [(0, 0), (1, 0), (0, 1), (1, 1)]
        if (mesh["vertexCount"] != 4 or mesh["uvSets"] != 1 or mesh["colors"] is not None
                or set(uv) != set(corners) or len(mesh["indices"]) != 6):
            raise ValueError(f"Expected a full-texture quad for {node['name']}")
        corner_ids = [uv[corner] for corner in corners]
        a, b = set(mesh["indices"][:3]), set(mesh["indices"][3:])
        if (len(a) != 3 or len(b) != 3 or a | b != set(corner_ids)
                or a & b not in [{corner_ids[0], corner_ids[3]}, {corner_ids[1], corner_ids[2]}]):
            raise ValueError(f"Expected both triangles of the quad for {node['name']}")
        points = np.asarray(mesh["positions"])[corner_ids]
        world = position_nodes(chain, points)
        top_left, top_right, bottom_left, bottom_right = world
        # The source camera faces +Y. These three scene files contain parallel,
        # axis-aligned quads, so their whole-texture UVs can use drawImage.
        if (not np.allclose(top_right - top_left, (bottom_right[0] - top_left[0], 0, 0), atol=1e-5)
                or not np.allclose(bottom_left - top_left, (0, 0, bottom_right[2] - top_left[2]), atol=1e-5)
                or bottom_right[0] <= top_left[0] or bottom_right[2] >= top_left[2]):
            raise ValueError(f"Cannot project {node['name']} as a rectangular Canvas layer")

        texture, = (slot for slot in slots if slot.get("kind") == "texture")
        alpha, = (slot for slot in slots if slot.get("className") == "AlphaProperty")
        if ([alpha[key] for key in ("blendEnable", "srcBlend", "dstBlend", "alphaTestEnable")] != [1, 5, 6, 0]
                or texture["textureOp"] != 1 or texture["scalar"] != 1.0 or any(texture["uvControllers"])):
            raise ValueError(f"Unsupported compositing for {node['name']}")
        layer = {"node": node["name"], "texture": texture["name"] + ".png",
                 "corners": world[[0, 3]].tolist()}
        if texture["alphaController"]:
            layer["opacity"] = keyframes(texture["alphaController"]["value"], "keys", 1)

        controls = [(parent, slot["value"]) for parent in chain for slot in parent["slots"]
                    if slot and slot["value"].get("className") == "PrsTontroller"]
        if controls:
            (parent, controller), = controls
            if controller["position"] is not None or controller["rotation"] is not None:
                raise ValueError(f"Expected a scale-only PRS controller for {node['name']}")
            points = points[[0, 3]]
            origin = position_nodes(chain, points, (parent, [0, 0, 0]))
            axes = [position_nodes(chain, points, (parent, axis)) - origin for axis in np.eye(3)]
            layer["scale"] = {"origin": origin.tolist(), "axes": np.stack(axes, axis=1).tolist(),
                              "keys": keyframes(controller, "scale", 3)}
        layers.append(layer)

    visit(root, ())
    return sorted(layers, key=lambda layer: layer["corners"][0][1], reverse=True)


def export(archive_path):
    archive = archive_path.name
    if archive != "gui_00000.rho5":
        raise ValueError("Use gui_00000.rho5 from the GF3044 CN Classic installation")
    raw = archive_path.read_bytes()
    entries = {row["path"]: row for row in read_table(raw, archive, "CN")}

    def read(name):
        entry = f"{FOLDER}/{name}"
        payload = extract_payload(raw, entries[entry], "CN")
        return proof(archive, entry, payload), payload

    control, bml = read("tacho.bml")
    reader = Reader(bml)
    root = parse_sa(reader)
    if reader.pos != len(bml) or root["name"] != "Container":
        raise ValueError("Expected the complete dual tacho.bml container")
    dashboard, = (child for child in root["children"] if child["name"] == "Window")
    panels = {}
    for child in dashboard["children"]:
        if child["name"] == "Play1SPanel":
            attrs = {a["name"]: a["value"] for a in child["attributes"]}
            panels[attrs["name"]] = attrs

    outputs = {}
    variants = {}
    for state, name in PANEL_NAMES.items():
        panel = panels[name]
        source, scene = read(panel["scene"] + ".1s")
        layers = decode_layers(scene)
        keys = [layer.get("opacity", []) for layer in layers] + [
            layer["scale"]["keys"] for layer in layers if "scale" in layer]
        variants[state] = {"panel": name, "source": source, "attributes": panel,
                           "durationMs": max((curve[-1][0] for curve in keys if curve), default=0),
                           "layers": layers}
        for layer in layers:
            file = layer["texture"]
            dst = TEXTURE_OUTPUT / file
            if dst not in outputs:
                outputs[dst] = read(file)

    view = panels[PANEL_NAMES["idle"]]
    box = integers(view, "leftTopWH")
    camera = vector(view, "defaultCameraPos")
    target = vector(view, "defaultSpotPos")
    if any(integers(v["attributes"], "leftTopWH") != box
           or vector(v["attributes"], "defaultCameraPos") != camera
           or vector(v["attributes"], "defaultSpotPos") != target
           or float(v["attributes"]["zoom"]) != float(view["zoom"])
           or v["attributes"]["align"] != view["align"] for v in variants.values()):
        raise ValueError("Dashboard scenes use different viewports")
    if camera[0] != target[0] or camera[2] != target[2] or camera[1] >= target[1]:
        raise ValueError("Unsupported dashboard camera orientation")
    idle, = variants["idle"]["layers"]
    width = idle["corners"][1][0] - idle["corners"][0][0]
    files = {}
    assets = []
    for dst, (source, png) in outputs.items():
        if png[:8] != b"\x89PNG\r\n\x1a\n" or png[12:16] != b"IHDR":
            raise ValueError(f"Expected a PNG atlas for {dst}")
        width_px, height_px = struct.unpack_from(">II", png, 16)
        assets.append({**source, "output": dst.as_posix(), "width": width_px, "height": height_px})
        files[dst] = png
    other_panels = [{**panels[name], "source": read(panels[name]["scene"] + ".1s")[0]}
                    for name in ("dualBoostReady", "dualboostUse")]
    description = {"control": control, "view": {"box": box, "camera": camera, "target": target,
                                               "zoom": float(view["zoom"]), "basePlaneWidth": width},
                   "variants": variants, "unmappedPanels": other_panels, "textures": assets}
    files[SCENE_OUTPUT] = (json.dumps(description, ensure_ascii=False, indent=2) + "\n").encode()
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--check", action="store_true", help="Compare the generated bytes with existing outputs")
    args = parser.parse_args()
    outputs = export(args.archive)
    for relative, data in outputs.items():
        path = args.output_root / relative
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                parser.exit(1, f"Output differs: {relative}\n")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    print(f"Verified {len(outputs)} outputs" if args.check else f"Generated {len(outputs)} outputs")


if __name__ == "__main__":
    main()
