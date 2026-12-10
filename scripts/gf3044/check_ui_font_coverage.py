"""Verify the published GF3044 CN WOFF2 faces cover every character the
12 px bitmap UI surfaces can render.

Run with the FontTools environment used to build the fonts, for example:

    /tmp/gf3044-font-venv/bin/python -IB scripts/gf3044/check_ui_font_coverage.py

Checks are offline against public/assets/ui/gf3044/fonts:
- the manifest bytes and SHA-256 match the files on disk;
- both faces' cmap tables contain the manifest character set;
- the pause/launch copy and every Han character written by hud.ts, menu.ts
  and gf-combobox.ts is covered, and every non-ASCII character of the
  project-intro panel copy is covered explicitly, so no PingFang/Songti
  fallback is needed.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
FONT_DIR = ROOT / "public/assets/ui/gf3044/fonts"
MANIFEST_PATH = FONT_DIR / "manifest.json"
PAUSE_COPY = "菜单重新开始退出继续确定取消"
# The room "项目简介" panel title and body must paint with the bitmap faces,
# including 项/介 and the body labels that earlier subsets did not contain.
PROJECT_INTRO_COPY = (
    "项目简介目标用 Web 技术忠实还原 GF3044 单机版画面、车辆、赛道和驾驶手感"
    "技术原版资源解包与溯源、RHO5 赛道导出、Three.js / WebGL 渲染、"
    "原版二进制对齐的车辆物理、原生按键回放与差分测试、位图 UI 字体与原始控件资源"
)
ROOM_HUD_ERA_COPY = "HUD 风格早期后期"
UI_SOURCES = ["src/ui/hud.ts", "src/ui/menu.ts", "src/ui/gf-combobox.ts"]
# Placeholder labels whose glyphs do not exist in the original nsimsun_9
# bitmap; the CN interfaces never paint them.
UNAVAILABLE_IN_SOURCE = {"더", "미"}


def main() -> int:
    spec = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    required = set(spec["characters"]) | set(PAUSE_COPY)
    required |= set(re.findall(r"[^\x00-\x7f]", PROJECT_INTRO_COPY))
    required |= set(ROOM_HUD_ERA_COPY)
    for relative in UI_SOURCES:
        required |= set(re.findall(r"[\u3400-\u9fff]", (ROOT / relative).read_text(encoding="utf-8")))
    required -= UNAVAILABLE_IN_SOURCE
    for face in spec["faces"]:
        path = FONT_DIR / face["file"]
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if len(data) != face["bytes"]:
            raise ValueError(f"{face['file']}: manifest bytes mismatch ({face['bytes']} != {len(data)})")
        if digest != face["sha256"]:
            raise ValueError(f"{face['file']}: manifest sha256 mismatch")
        cmap = TTFont(path).getBestCmap()
        missing = sorted(required - {chr(code) for code in cmap})
        if missing:
            raise ValueError(f"{face['file']} cmap missing {len(missing)} chars: {''.join(missing)}")
        print(f"{face['file']}: {len(data)} bytes, {len(cmap)} cmap entries, "
              f"{len(required)} required chars covered")
    return 0


if __name__ == "__main__":
    sys.exit(main())
