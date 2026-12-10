"""Rebuild a GF3044 CN interface's PNGs from the archived entries in its manifest."""

import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path
import sys

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_action_art import render_action_art
from rho5_unpack import extract_payload, read_table
from rho_extract import RhoArchive


def package_entries(spec):
    if "packages" in spec:
        return spec["packages"]
    # Instrument inventories also describe unavailable skins and the BML controls.
    packages = {}
    for skin in spec["skins"].values():
        if control := skin.get("control"):
            packages.setdefault(control["archive"], []).append(control)
    for entry in spec["entries"]:
        output = Path(entry["output"]).relative_to("public/assets/ui/gf3044/skins")
        packages.setdefault(entry["archive"], []).append({**entry, "output": str(output)})
    return packages


def archive_reader(path):
    if path.suffix == ".rho":
        archive = RhoArchive(path)
        entries = {entry["path"]: entry for entry in archive.entries()}

        def read(name):
            entry = entries[name]
            return archive.read_entry(entry["index"], entry["key"], entry["size"])

        return read
    data = path.read_bytes()
    entries = {entry["path"]: entry for entry in read_table(data, path.name, "CN")}
    return lambda name: extract_payload(data, entries[name], "CN")


def verify_output_metadata(target, asset):
    """Check optional manifest fields that describe the exported PNG itself."""
    data = target.read_bytes()
    if "outputBytes" in asset and len(data) != asset["outputBytes"]:
        raise ValueError(f"Output byte count differs for {asset['output']}")
    if "outputSha256" in asset and hashlib.sha256(data).hexdigest() != asset["outputSha256"]:
        raise ValueError(f"Output checksum differs for {asset['output']}")
    if "outputWidth" in asset or "outputHeight" in asset:
        with Image.open(BytesIO(data)) as saved:
            saved.load()
            width = asset.get("outputWidth", saved.width)
            height = asset.get("outputHeight", saved.height)
            if saved.size != (width, height):
                raise ValueError(f"Output size differs for {asset['output']}")


def export_ui(archives, manifest, check=False, public_root=None, rerender=False):
    spec = json.loads(manifest.read_text(encoding="utf-8"))
    manifest_dir = manifest.parent.resolve()
    if "outputBase" in spec:
        if public_root is None:
            raise ValueError("Manifest outputBase requires --public-root")
        allowed_root = public_root.resolve()
        base = (manifest_dir / spec["outputBase"]).resolve()
        if not base.is_relative_to(allowed_root):
            raise ValueError(f"Manifest outputBase escapes --public-root: {base}")
    else:
        base = manifest_dir
        allowed_root = public_root.resolve() if public_root is not None else base
        if not base.is_relative_to(allowed_root):
            raise ValueError(f"Manifest directory escapes --public-root: {base}")

    outputs = set()

    def output_target(filename):
        relative = Path(filename)
        if (
            relative.is_absolute()
            or ".." in relative.parts
            or relative.suffix != ".png"
            or filename in outputs
        ):
            raise ValueError(f"Invalid or duplicate output {filename!r}")
        target = (base / relative).resolve()
        if not target.is_relative_to(base):
            raise ValueError(f"Output escapes manifest base: {filename!r}")
        outputs.add(filename)
        return target

    for package, assets in package_entries(spec).items():
        if Path(package).name != package or Path(package).suffix not in {".rho", ".rho5"}:
            raise ValueError(f"Invalid archive name {package!r}")
        read = archive_reader(archives / package)
        for asset in assets:
            name = asset["entry"]
            raw = read(name)
            if hashlib.sha256(raw).hexdigest() != asset["sha256"]:
                raise ValueError(f"Source checksum mismatch for {package}/{name}")
            if "bytes" in asset and len(raw) != asset["bytes"]:
                raise ValueError(f"Source byte count mismatch for {package}/{name}")
            if "output" not in asset:
                continue  # Control definitions establish the meaning and coordinates of the images.
            filename = asset["output"]
            target = output_target(filename)
            if not check:
                target.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(BytesIO(raw)) as sheet:
                sheet.load()
                if asset.get("width") is not None and sheet.width != asset["width"]:
                    raise ValueError(f"Source width mismatch for {package}/{name}")
                if asset.get("height") is not None and sheet.height != asset["height"]:
                    raise ValueError(f"Source height mismatch for {package}/{name}")
                rect = asset.get("crop")
                if rect is None:
                    if sheet.format != "PNG":
                        raise ValueError(f"Expected original PNG at {name}")
                    if check:
                        if target.read_bytes() != raw:
                            raise ValueError(f"Original PNG differs for {filename}")
                        verify_output_metadata(target, asset)
                    else:
                        target.write_bytes(raw)
                        verify_output_metadata(target, asset)
                    continue
                left, top, right, bottom = rect
                if not (0 <= left < right <= sheet.width and 0 <= top < bottom <= sheet.height):
                    raise ValueError(f"UV rectangle {rect} outside {name}")
                pixels = sheet.crop(rect).convert("RGBA")
                width = asset.get("outputWidth", pixels.width)
                height = asset.get("outputHeight", pixels.height)
                if pixels.size != (width, height):
                    raise ValueError(f"UV output size mismatch for {filename}")
                if check:
                    with Image.open(BytesIO(target.read_bytes())) as saved:
                        saved.load()
                        if saved.size != pixels.size or saved.convert("RGBA").tobytes() != pixels.tobytes():
                            raise ValueError(f"RGBA pixels differ for {filename}")
                    verify_output_metadata(target, asset)
                else:
                    pixels.save(target)
                    verify_output_metadata(target, asset)

    for asset in spec.get("meshExports", []):
        package = asset["archive"]
        if Path(package).name != package or Path(package).suffix not in {".rho", ".rho5"}:
            raise ValueError(f"Invalid archive name {package!r}")
        read = archive_reader(archives / package)
        action = read(asset["action"])
        texture = read(asset["texture"])
        if hashlib.sha256(action).hexdigest() != asset["actionSha256"]:
            raise ValueError(f"Action checksum mismatch for {package}/{asset['action']}")
        if len(action) != asset["actionBytes"]:
            raise ValueError(f"Action byte count mismatch for {package}/{asset['action']}")
        if hashlib.sha256(texture).hexdigest() != asset["textureSha256"]:
            raise ValueError(f"Texture checksum mismatch for {package}/{asset['texture']}")
        if len(texture) != asset["textureBytes"]:
            raise ValueError(f"Texture byte count mismatch for {package}/{asset['texture']}")
        target = output_target(asset["output"])
        settings = asset.get("render", {})
        render_args = {
            "scale": settings.get("scale", 4),
            "supersample": settings.get("supersample", 3),
            "pad": settings.get("pad", 4),
            "mesh_index": settings.get("mesh_index", 0),
        }
        if check:
            data = target.read_bytes()
            if len(data) != asset["outputBytes"]:
                raise ValueError(f"Output byte count differs for {asset['output']}")
            if hashlib.sha256(data).hexdigest() != asset["outputSha256"]:
                raise ValueError(f"Output checksum differs for {asset['output']}")
            with Image.open(BytesIO(data)) as saved:
                saved.load()
                if (saved.width, saved.height) != (asset["outputWidth"], asset["outputHeight"]):
                    raise ValueError(f"Output size differs for {asset['output']}")
                if rerender:
                    rendered = render_action_art(action, texture, **render_args)
                    if saved.convert("RGBA").tobytes() != rendered.tobytes():
                        raise ValueError(f"Rendered pixels differ for {asset['output']}")
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            rendered = render_action_art(action, texture, **render_args)
            rendered.save(target)
            verify_output_metadata(target, asset)
    return len(outputs)


POLISH_FRAME = "gui_00000.rho5"
POLISH_FRAME_ENTRY = "gui/monocoque/frame01.png"
POLISH_EFFECT = "effect.rho"

# Crop rectangles are frame01.png pixel coordinates read verbatim from the
# FrameList definitions in work/gf3044-ui/controls/gui/monocoque/frame.xml
# (PIL semantics: right and bottom are exclusive). Slice rectangles are
# crop-local 9-slice parts named after the frame.xml attributes they come from.
POLISH_CONTROLS = [
    {
        "output": "button-normal.png",
        "crop": (79, 161, 93, 190),
        "slice": {
            "caption": (0, 0, 14, 6),
            "left": (0, 6, 6, 22),
            "right": (8, 6, 14, 22),
            "client": (6, 6, 8, 22),
            "bottom": (0, 22, 14, 29),
        },
        "purpose": "TextButton/DefaultStaticButton 普通态九宫格按钮外框",
    },
    {
        "output": "button-hover.png",
        "crop": (93, 161, 107, 190),
        "slice": {
            "caption": (0, 0, 14, 6),
            "left": (0, 6, 6, 22),
            "right": (8, 6, 14, 22),
            "client": (6, 6, 8, 22),
            "bottom": (0, 22, 14, 29),
        },
        "purpose": "TextButton/DefaultStaticButton MouseOn 态九宫格按钮外框",
    },
    {
        "output": "button-active.png",
        "crop": (107, 161, 121, 190),
        "slice": {
            "caption": (0, 0, 14, 6),
            "left": (0, 6, 6, 22),
            "right": (8, 6, 14, 22),
            "client": (6, 6, 8, 22),
            "bottom": (0, 22, 14, 29),
        },
        "purpose": "TextButton/DefaultStaticButton Clicked 态九宫格按钮外框",
    },
    {
        "output": "button-disabled.png",
        "crop": (121, 161, 135, 190),
        "slice": {
            "caption": (0, 0, 14, 6),
            "left": (0, 6, 6, 22),
            "right": (8, 6, 14, 22),
            "client": (6, 6, 8, 22),
            "bottom": (0, 22, 14, 29),
        },
        "purpose": "TextButton/DefaultStaticButton Disabled 态九宫格按钮外框",
    },
    {
        "output": "combobox.png",
        "crop": (151, 50, 162, 61),
        "slice": {
            "caption": (0, 0, 11, 5),
            "left": (0, 5, 5, 6),
            "right": (6, 5, 11, 6),
            "client": (5, 5, 6, 6),
            "bottom": (0, 6, 11, 11),
        },
        "purpose": "ComboBox 九宫格面板；原包 Normal 与 Disabled 使用同一 UV 区域",
    },
    {
        "output": "combo-list.png",
        "crop": (37, 102, 54, 120),
        "slice": {
            "caption": (0, 0, 17, 8),
            "left": (0, 8, 8, 9),
            "right": (9, 8, 17, 9),
            "client": (8, 8, 9, 9),
            "bottom": (0, 9, 17, 18),
        },
        "purpose": "ComboList 下拉列表面板九宫格；原包 Normal 与 Disabled 使用同一 UV 区域",
    },
    {
        "output": "combo-inner-dropdown-normal.png",
        "crop": (61, 0, 81, 20),
        "slice": {
            "caption": (0, 0, 20, 5),
            "left": (0, 5, 5, 15),
            "right": (15, 5, 20, 15),
            "client": (5, 5, 15, 15),
            "bottom": (0, 15, 20, 20),
        },
        "purpose": "ComboInnerDropDownButton 普通态（含下拉箭头）",
    },
    {
        "output": "combo-inner-dropdown-hover.png",
        "crop": (81, 0, 101, 20),
        "slice": {
            "caption": (0, 0, 20, 5),
            "left": (0, 5, 5, 15),
            "right": (15, 5, 20, 15),
            "client": (5, 5, 15, 15),
            "bottom": (0, 15, 20, 20),
        },
        "purpose": "ComboInnerDropDownButton MouseOn 态（含下拉箭头）",
    },
    {
        "output": "combo-inner-dropdown-active.png",
        "crop": (101, 0, 121, 20),
        "slice": {
            "caption": (0, 0, 20, 5),
            "left": (0, 5, 5, 15),
            "right": (15, 5, 20, 15),
            "client": (5, 5, 15, 15),
            "bottom": (0, 15, 20, 20),
        },
        "purpose": "ComboInnerDropDownButton Clicked 态（含下拉箭头）",
    },
    {
        "output": "combo-inner-dropdown-disabled.png",
        "crop": (121, 0, 141, 20),
        "slice": {
            "caption": (0, 0, 20, 5),
            "left": (0, 5, 5, 15),
            "right": (15, 5, 20, 15),
            "client": (5, 5, 15, 15),
            "bottom": (0, 15, 20, 20),
        },
        "purpose": "ComboInnerDropDownButton Disabled 态（含下拉箭头）",
    },
    {
        "output": "combo-select-button-hover.png",
        "crop": (26, 52, 37, 63),
        "slice": {
            "caption": (0, 0, 11, 4),
            "left": (0, 4, 5, 6),
            "right": (6, 4, 11, 6),
            "client": (5, 4, 6, 6),
            "bottom": (0, 6, 11, 11),
        },
        "purpose": "ComboSelectButton/SelectBtn 的 MouseOn 与 Clicked 共用视觉；原包 Normal 态为 transFill 0 0 1 1（不绘制）",
    },
    {
        "output": "combo-select-button2-normal.png",
        "crop": (168, 232, 179, 255),
        "slice": {
            "caption": (0, 0, 11, 11),
            "left": (0, 11, 5, 12),
            "right": (6, 11, 11, 12),
            "client": (5, 11, 6, 12),
            "bottom": (0, 12, 11, 23),
        },
        "purpose": "ComboSelectButton2 普通/MouseOn 态九宫格按钮",
    },
    {
        "output": "combo-select-button2-active.png",
        "crop": (179, 232, 190, 255),
        "slice": {
            "caption": (0, 0, 11, 11),
            "left": (0, 11, 5, 12),
            "right": (6, 11, 11, 12),
            "client": (5, 11, 6, 12),
            "bottom": (0, 12, 11, 23),
        },
        "purpose": "ComboSelectButton2 Clicked 态九宫格按钮；Disabled 态复用同一 UV 区域",
    },
    {
        "output": "scroll-up-normal.png",
        "crop": (9, 21, 22, 34),
        "slice": None,
        "purpose": "UpButton 普通态箭头（frame.xml 中 Disabled 拼写为 Diabled，仍取第四段 UV）",
    },
    {
        "output": "scroll-up-hover.png",
        "crop": (22, 21, 35, 34),
        "slice": None,
        "purpose": "UpButton MouseOn 态箭头",
    },
    {
        "output": "scroll-up-active.png",
        "crop": (35, 21, 48, 34),
        "slice": None,
        "purpose": "UpButton Clicked 态箭头",
    },
    {
        "output": "scroll-up-disabled.png",
        "crop": (48, 21, 61, 34),
        "slice": None,
        "purpose": "UpButton Disabled 态箭头",
    },
    {
        "output": "scroll-down-normal.png",
        "crop": (9, 8, 22, 21),
        "slice": None,
        "purpose": "DownButton 普通态箭头",
    },
    {
        "output": "scroll-down-hover.png",
        "crop": (22, 8, 35, 21),
        "slice": None,
        "purpose": "DownButton MouseOn 态箭头",
    },
    {
        "output": "scroll-down-active.png",
        "crop": (35, 8, 48, 21),
        "slice": None,
        "purpose": "DownButton Clicked 态箭头",
    },
    {
        "output": "scroll-down-disabled.png",
        "crop": (48, 8, 61, 21),
        "slice": None,
        "purpose": "DownButton Disabled 态箭头",
    },
]

POLISH_LAMPS = [
    ("lamp/front.png", "lampFlare/default/front.png", "起步车灯光晕正面贴图，原包整图字节直出"),
    ("lamp/back.png", "lampFlare/default/back.png", "起步车灯光晕背面贴图，原包整图字节直出"),
    ("lamp/tail-lamp-0.png", "tailLamp/tailLamp0.png", "起步车尾灯贴图，原包整图字节直出"),
]


def _polish_manifest(polish_dir, frame_sha256):
    exports = []
    for control in POLISH_CONTROLS:
        target = polish_dir / control["output"]
        data = target.read_bytes()
        with Image.open(BytesIO(data)) as saved:
            saved.load()
            width, height = saved.size
        item = {
            "archive": POLISH_FRAME,
            "entry": POLISH_FRAME_ENTRY,
            "crop": list(control["crop"]),
            "output": control["output"],
            "bytes": len(data),
            "width": width,
            "height": height,
            "sha256": hashlib.sha256(data).hexdigest(),
            "purpose": control["purpose"],
        }
        if control["slice"]:
            item["slice"] = {key: list(value) for key, value in control["slice"].items()}
        exports.append(item)
    for output, entry, purpose in POLISH_LAMPS:
        target = polish_dir / output
        data = target.read_bytes()
        with Image.open(BytesIO(data)) as saved:
            saved.load()
            width, height = saved.size
        exports.append({
            "archive": POLISH_EFFECT,
            "entry": entry,
            "output": output,
            "bytes": len(data),
            "width": width,
            "height": height,
            "sha256": hashlib.sha256(data).hexdigest(),
            "purpose": purpose,
        })
    return {
        "client": "GF3044 CN",
        "scope": "practice-room combobox, native button, dropdown and scroll chrome plus start lamp textures",
        "generatedBy": "scripts/gf3044/export_ui.py --polish",
        "frameDefinition": "work/gf3044-ui/controls/gui/monocoque/frame.xml",
        "frameTexture": {
            "archive": POLISH_FRAME,
            "entry": POLISH_FRAME_ENTRY,
            "width": 256,
            "height": 256,
            "sha256": frame_sha256,
        },
        "exports": exports,
        "reused": [],
    }


def export_polish_assets(archives, effects, polish_dir, check=False):
    """Export GF3044 combobox/button/scroll crops and start lamp textures.

    Controls are cropped from gui_00000.rho5 frame01.png using the UV
    rectangles in the original monocoque frame.xml. Lamp PNGs are copied from
    effect.rho byte-for-byte. A manifest.json with per-file bytes, size and
    SHA-256 is written beside the outputs; --polish-check verifies it.
    """
    gui_path = archives / POLISH_FRAME
    effect_path = effects / POLISH_EFFECT
    if not gui_path.exists():
        raise FileNotFoundError(f"Missing GUI archive {gui_path}")
    if not effect_path.exists():
        raise FileNotFoundError(f"Missing effect archive {effect_path}")
    gui_read = archive_reader(gui_path)
    effect_read = archive_reader(effect_path)
    frame_raw = gui_read(POLISH_FRAME_ENTRY)
    frame_sha256 = hashlib.sha256(frame_raw).hexdigest()
    manifest_path = polish_dir / "manifest.json"
    if check:
        spec = json.loads(manifest_path.read_text(encoding="utf-8"))
        if spec["frameTexture"]["sha256"] != frame_sha256:
            raise ValueError(f"frame01.png checksum mismatch in {manifest_path}")
        with Image.open(BytesIO(frame_raw)) as sheet:
            sheet.load()
            for item in spec["exports"]:
                target = polish_dir / item["output"]
                data = target.read_bytes()
                if len(data) != item["bytes"]:
                    raise ValueError(f"Byte count differs for {item['output']}")
                if hashlib.sha256(data).hexdigest() != item["sha256"]:
                    raise ValueError(f"SHA-256 differs for {item['output']}")
                with Image.open(BytesIO(data)) as saved:
                    saved.load()
                    if (saved.width, saved.height) != (item["width"], item["height"]):
                        raise ValueError(f"Size differs for {item['output']}")
                    if "crop" in item:
                        expected = sheet.crop(item["crop"]).convert("RGBA")
                        actual = saved.convert("RGBA")
                        if actual.tobytes() != expected.tobytes():
                            raise ValueError(f"RGBA pixels differ for {item['output']}")
                if "crop" not in item:
                    source = effect_read(item["entry"])
                    if data != source:
                        raise ValueError(f"Lamp PNG differs from archive entry for {item['output']}")
        return len(spec["exports"])
    with Image.open(BytesIO(frame_raw)) as sheet:
        sheet.load()
        for control in POLISH_CONTROLS:
            left, top, right, bottom = control["crop"]
            if not (0 <= left < right <= sheet.width and 0 <= top < bottom <= sheet.height):
                raise ValueError(f"UV rectangle {control['crop']} outside {POLISH_FRAME_ENTRY}")
            target = polish_dir / control["output"]
            target.parent.mkdir(parents=True, exist_ok=True)
            sheet.crop(control["crop"]).convert("RGBA").save(target)
    for output, entry, _purpose in POLISH_LAMPS:
        raw = effect_read(entry)
        target = polish_dir / output
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    manifest = _polish_manifest(polish_dir, frame_sha256)
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return len(manifest["exports"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, required=True, help="Directory containing GF3044 CN RHO and RHO5 archives")
    parser.add_argument("--effects", type=Path, help="Directory containing effect.rho (defaults to --archives)")
    parser.add_argument("--manifest", type=Path, help="Recipe stored beside its output PNGs")
    parser.add_argument("--public-root", type=Path, help="Directory that a manifest outputBase may resolve under")
    parser.add_argument("--polish", type=Path, help="Export GF3044 combobox/button/scroll/lamp polish assets into this directory")
    parser.add_argument("--check", action="store_true", help="Compare existing output with the original resources")
    parser.add_argument("--rerender", action="store_true", help="Re-render mesh exports and compare pixels during --check")
    parser.add_argument("--polish-check", action="store_true", help="Verify the polish package against its manifest and source archives")
    args = parser.parse_args()
    if args.polish:
        effects = args.effects or args.archives
        count = export_polish_assets(args.archives, effects, args.polish, args.polish_check)
        print(f"{'Verified' if args.polish_check else 'Exported'} {count} polish images")
    else:
        if args.manifest is None:
            parser.error("--manifest is required unless --polish is used")
        count = export_ui(args.archives, args.manifest, args.check, args.public_root, args.rerender)
        print(f"{'Verified' if args.check else 'Exported'} {count} UI images")
