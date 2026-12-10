#!/usr/bin/env python3
"""Export authored GF3044 road-surface labels to the runtime sidecar.

The static scene exporter batches triangles by material state. A material
batch can therefore contain one authored ``surface=slip`` road and ordinary
road triangles at the same time. This script uses the verified source-to-glTF
range evidence from ``collision_evidence.export`` and records only the ranges
whose ``TexProperty.road`` tree names a surface the runtime understands.

Only ``slip`` has evidence for a native A39040 mode (mode 2). ``bcharge`` and
``bcharget`` are boost events, not vehicle surface modes; they are retained as
labels for diagnostics and deliberately carry no ``mode``.
"""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from collision_evidence import export

MODE_BY_SURFACE = {"slip": 2}
EVENT_SURFACES = {"bcharge", "bcharget"}
DEFAULT_TRACKS = ("factory_I02", "factory_I07", "factory_R01", "beach_R03")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def surface_rows(track, source, gltf):
    evidence = export(source, gltf)
    by_mesh = defaultdict(list)
    for row in evidence["ranges"]:
        labels = []
        for road in row.get("road", []):
            for attribute in road.get("attributes", []):
                if attribute.get("name") == "surface":
                    label = attribute.get("value", "").strip().casefold()
                    if label:
                        labels.append(label)
        if not labels:
            continue
        mapped = {label: MODE_BY_SURFACE[label] for label in labels if label in MODE_BY_SURFACE}
        events = sorted({label for label in labels if label in EVENT_SURFACES})
        if len(set(mapped.values())) > 1:
            raise ValueError(f"{track} #{row['node'][0]}: conflicting surface modes {mapped}")
        if not mapped and not events:
            continue
        first, count = row["firstIndex"], row["indexCount"]
        if first % 3 or count % 3 or count <= 0:
            raise ValueError(f"{track} #{row['node'][0]}: invalid triangle range {first}+{count}")
        for label in events:
            by_mesh[str(row["mesh"])].append({
                "first": first,
                "count": count,
                "surface": label,
                "node": row["node"][0],
                "source": f"road.surface={label}",
            })
        for label, mode in mapped.items():
            by_mesh[str(row["mesh"])].append({
                "first": first,
                "count": count,
                "surface": label,
                "mode": mode,
                "node": row["node"][0],
                "source": f"road.surface={label}",
            })
    for mesh, rows in by_mesh.items():
        rows.sort(key=lambda entry: (entry["first"], entry["count"], entry["surface"]))
        end = 0
        for entry in rows:
            if entry["first"] < end:
                raise ValueError(f"{track} mesh {mesh}: overlapping surface ranges at {entry['first']}")
            end = entry["first"] + entry["count"]
    return {mesh: rows for mesh, rows in sorted(by_mesh.items(), key=lambda item: int(item[0]))}


def build(unpacked, assets, tracks):
    manifest_path = ROOT / "docs/track-export/manifest.json"
    manifest = load(manifest_path)["tracks"] if manifest_path.is_file() else {}
    result = {}
    for track in tracks:
        row = manifest.get(track, {})
        source_id = row.get("source", track)
        source = unpacked / f"track_{source_id}" / "track.1s"
        gltf = assets / "tracks" / track / "track.gltf"
        if not source.is_file() or not gltf.is_file():
            raise FileNotFoundError(f"{track}: missing {source} or {gltf}")
        meshes = surface_rows(track, source, gltf)
        if not meshes:
            raise ValueError(f"{track}: no mapped surface ranges")
        result[track] = meshes
    return result


def render(result):
    lines = []
    for track, meshes in result.items():
        entries = []
        for mesh, rows in meshes.items():
            entries.append(f'    "{mesh}":[' + ",".join(dump(row) for row in rows) + "]")
        lines.append("  " + dump(track) + ":{\n" + ",\n".join(entries) + "\n  }")
    return "{\n" + ",\n".join(lines) + "\n}\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unpacked", type=Path,
                        default=Path("/Volumes/INTEL/Projects/kart-rider-remake/work/gf-tracks-cache/unpacked"))
    parser.add_argument("--assets", type=Path, default=ROOT / "public/assets")
    parser.add_argument("--output", type=Path, default=ROOT / "src/game/surface-mesh-ranges.json")
    parser.add_argument("--tracks", nargs="+", default=DEFAULT_TRACKS)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    result = build(args.unpacked, args.assets, args.tracks)
    text = render(result)
    if args.check:
        if not args.output.is_file() or args.output.read_text(encoding="utf-8") != text:
            raise SystemExit(f"surface sidecar is stale: {args.output}")
    else:
        args.output.write_text(text, encoding="utf-8")
    ranges = sum(len(rows) for meshes in result.values() for rows in meshes.values())
    modes = sorted({
        entry["mode"] for meshes in result.values() for rows in meshes.values()
        for entry in rows if "mode" in entry
    })
    print(f"{len(result)} tracks, {ranges} authored surface ranges, modes {modes}")


if __name__ == "__main__":
    main()
