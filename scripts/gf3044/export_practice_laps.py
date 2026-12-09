#!/usr/bin/env python3
"""Match the extracted GF3044 CN track table to the playable Web catalog."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

from sources import LEGACY, track_table

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "src/game/gf3044-practice-laps.json"
SOURCE_SHA256 = "d7e955bd2a2dcca2a97cfee3577bb5f4d5c4467c36bec99f70a230b994bd8616"


def export_laps(table_path):
    digest = sha256(table_path.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        raise ValueError(f"Unexpected GF3044 CN track table SHA-256: {digest}")

    table = track_table(table_path)
    tracks = json.loads((ROOT / "public/assets/tracks.json").read_text())
    manifest = json.loads((ROOT / "docs/track-export/manifest.json").read_text())
    aliases = {web: native for native, web in LEGACY.items()}
    laps = {}
    for track in tracks:
        web_id = track["id"]
        native_id = aliases.get(web_id, web_id)
        entry = table.get(native_id)
        if entry is None and native_id == "mine_S03":
            laps[web_id] = None
            continue
        if entry is None or entry.get("laps") not in {"1", "2", "3"}:
            raise ValueError(f"{native_id}: no supported lap count")
        if web_id not in aliases:
            folder = entry.get("folder", native_id)
            route = manifest["tracks"][web_id]
            if route["source"] != folder or route["route"]["status"] != "ok":
                raise ValueError(f"{native_id}: source folder or closed route mismatch")
        laps[web_id] = int(entry["laps"])

    return {
        "source": "track_00000.rho5/track/common/track@zz.bml",
        "sha256": digest,
        "lapsByTrack": dict(sorted(laps.items())),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = export_laps(args.table)
    text = json.dumps(data, indent=2) + "\n"
    if args.check:
        if OUTPUT.read_text() != text:
            raise SystemExit("Playable lap rules differ from the GF3044 CN source")
    else:
        OUTPUT.write_text(text)
    counts = Counter(data["lapsByTrack"].values())
    print(f"GF3044 CN: {counts[1]} one-lap, {counts[2]} two-lap, {counts[3]} three-lap, {counts[None]} unknown")
