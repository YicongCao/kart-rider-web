#!/usr/bin/env python3
"""Audit GF3044 kart support half extents from the original model archives.

Native rule from GF3044 (image base 0x400000, 0xA2E533-0xA2E59A):

    halfWidth  = min(f32((max.x - min.x) * 0.5), f32(0.98))
    halfLength = f32((max.y - min.y) * 0.5)

The model's local X is right and local Y is forward.  The setup reads
`ReKart.rootBounds` directly and applies no extra scale or axis swap before
the half extents reach the four support probes.  The lateral clamp constant
is the float32 value at VA 0x102FC44 (0.9800000190734863).

The lookup is generated from the `DataPack2_*.rho5` model mirror.  An optional
GF3044 reference directory resolves the same karts from `kart_00000.rho5` /
`kart_00001.rho5` and records byte-identical, P3563-only, and missing evidence
per kart.  The script resolves direct `kart_/<name>/model.1s` payloads and the
single-level `addModelFolder` inheritance used by the exporter.  It writes:

  - a generated TypeScript lookup consumed by `kart-tuning.ts`;
  - a per-kart CSV including missing/parse-failure classifications;
  - a deterministic summary JSON with source pack hashes.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import struct
import sys
from pathlib import Path
from xml.etree import ElementTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import kt_s1_parse as S1  # noqa: E402
import rho5_unpack as RHO5  # noqa: E402

IMAGE_BASE = 0x400000
F32_HALF = struct.unpack("<f", struct.pack("<f", 0.5))[0]
F32_WIDTH_LIMIT = struct.unpack("<f", struct.pack("<f", 0.98))[0]
PARAM_ORDER = ("param.xml", "param.kml", "param@cn.xml", "param@kr.xml", "param@tw.xml")


def f32(value: float) -> float:
    return struct.unpack("<f", struct.pack("<f", float(value)))[0]


def model_rule(min_x: float, max_x: float, min_y: float, max_y: float):
    min_x, max_x = f32(min_x), f32(max_x)
    min_y, max_y = f32(min_y), f32(max_y)
    raw_width = f32(f32(max_x - min_x) * F32_HALF)
    half_width = F32_WIDTH_LIMIT if raw_width > F32_WIDTH_LIMIT else raw_width
    half_length = f32(f32(max_y - min_y) * F32_HALF)
    return raw_width, half_width, half_length, raw_width > F32_WIDTH_LIMIT


def read_xml_attrs(payload: bytes) -> dict[str, str]:
    if payload[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = payload.decode("utf-16", errors="replace")
    else:
        text = payload.decode("utf-8-sig", errors="replace")
    try:
        return dict(ElementTree.fromstring(text).attrib)
    except ElementTree.ParseError:
        return dict(re.findall(r"([A-Za-z0-9_]+)\s*=\s*['\"]([^'\"]*)['\"]", text))


def split_kart_path(path: str):
    parts = path.split("/")
    if len(parts) < 3 or parts[0].lower() != "kart_":
        return None
    return parts[1], parts[2]


def load_packs(data_dir: Path, pattern: str):
    packs: dict[str, dict] = {}
    dirs: dict[str, dict[str, tuple[str, dict]]] = {}
    paths = sorted(data_dir.glob(pattern))
    if not paths:
        raise FileNotFoundError(f"no {pattern} under {data_dir}")
    for path in paths:
        raw = path.read_bytes()
        entries = RHO5.read_table(raw, path.name, "CN")
        files: dict[str, tuple[str, dict]] = {}
        for entry in entries:
            split = split_kart_path(entry["path"])
            if split is None:
                continue
            dir_name, file_name = split
            files[file_name.lower()] = (path.name, entry)
            dirs.setdefault(dir_name.lower(), {})[file_name.lower()] = (path.name, entry)
        packs[path.name] = {
            "raw": raw,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "entries": files,
        }
    return packs, dirs


def read_payload(packs: dict[str, dict], pack_name: str, entry: dict) -> bytes:
    return RHO5.extract_payload(packs[pack_name]["raw"], entry, "CN")


def resolve_model(name: str, packs: dict[str, dict], dirs: dict[str, dict]):
    own_files = dirs.get(name.lower())
    if not own_files:
        return {
            "kind": "missing",
            "reason": f"no kart_/{name} directory in model archives",
        }
    direct = own_files.get("model.1s")
    if direct is not None:
        pack_name, entry = direct
        return {
            "kind": "direct",
            "pack": pack_name,
            "path": entry["path"],
            "entry": entry,
        }

    attrs: dict[str, str] = {}
    for param_name in PARAM_ORDER:
        found = own_files.get(param_name)
        if found is None:
            continue
        pack_name, entry = found
        try:
            attrs.update(read_xml_attrs(read_payload(packs, pack_name, entry)))
        except Exception as error:  # keep classifying the model, not the param file
            attrs[f"_error_{param_name}"] = str(error)
    inherited = (attrs.get("addModelFolder") or "").strip()
    if inherited:
        inherited_files = dirs.get(inherited.lower())
        inherited_model = inherited_files.get("model.1s") if inherited_files else None
        if inherited_model is not None:
            pack_name, entry = inherited_model
            return {
                "kind": f"addModelFolder:{inherited}",
                "pack": pack_name,
                "path": entry["path"],
                "entry": entry,
            }
    files = ", ".join(sorted(own_files.keys())[:8])
    return {
        "kind": "missing",
        "reason": f"kart_/{name} has no model.1s (files: {files})",
    }


def resolve_model_payload(
    name: str,
    packs: dict[str, dict],
    dirs: dict[str, dict],
    cache: dict[tuple[str, str], dict],
):
    model = resolve_model(name, packs, dirs)
    if model["kind"] == "missing":
        return model, None
    cache_key = (model["pack"], model["path"])
    result = cache.get(cache_key)
    if result is None:
        try:
            payload = read_payload(packs, model["pack"], model["entry"])
            bounds, error = parse_model(payload)
            result = {
                "payload": payload,
                "bounds": bounds,
                "error": error,
            }
        except Exception as exc:
            result = {
                "payload": b"",
                "bounds": None,
                "error": f"{type(exc).__name__}: {exc}",
            }
        cache[cache_key] = result
    return model, result


def parse_model(payload: bytes):
    graph = S1.Graph()
    reader = S1.Reader(payload)
    root = graph.read_object(reader)
    value = root.get("value", {})
    if value.get("className") != "ReKart":
        return None, f"root class is {value.get('className')}, not ReKart"
    bounds = value.get("rootBounds")
    if not isinstance(bounds, dict) or "min" not in bounds or "max" not in bounds:
        return None, "ReKart.rootBounds missing"
    if reader.pos != len(payload):
        return None, f"trailing bytes: {reader.pos} != {len(payload)}"
    return bounds, None


def fmt(value: float) -> str:
    return repr(float(value))


def support_evidence(
    classification: str,
    reference_match: str,
) -> str:
    if classification == "missing_model":
        if reference_match == "reference-only":
            return "reference-only"
        return "no-model"
    if classification == "parse_error":
        return "data-parse-error"
    if classification == "invalid_bounds":
        return "data-invalid-bounds"
    if reference_match == "byte-identical":
        return "gf3044-byte-identical"
    if reference_match in {"missing", "reference-missing"}:
        return "p3563-only"
    if reference_match == "hash-differs":
        return "model-hash-differs"
    if reference_match == "reference-parse-error":
        return "reference-parse-error"
    return "data-only"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data-dir",
        required=True,
        type=Path,
        help="Directory containing the DataPack2 model mirror",
    )
    parser.add_argument(
        "--pack-glob",
        default="DataPack2_*.rho5",
        help="Model pack glob under --data-dir",
    )
    parser.add_argument(
        "--reference-dir",
        type=Path,
        help="GF3044 Data directory with kart_00000.rho5 and kart_00001.rho5",
    )
    parser.add_argument(
        "--reference-glob",
        default="kart_*.rho5",
        help="Reference pack glob under --reference-dir",
    )
    parser.add_argument(
        "--catalog",
        default=str(HERE.parent.parent / "public/assets/karts/index.json"),
        type=Path,
    )
    parser.add_argument(
        "--out-ts",
        default=str(HERE.parent.parent / "src/game/gf3044-support-geometry.ts"),
        type=Path,
    )
    parser.add_argument(
        "--out-csv",
        default=str(HERE.parent.parent / "docs/gf3044-support-inventory.csv"),
        type=Path,
    )
    parser.add_argument(
        "--out-summary",
        default=str(HERE.parent.parent / "docs/gf3044-support-geometry.json"),
        type=Path,
    )
    args = parser.parse_args()

    catalog = json.loads(args.catalog.read_bytes())
    karts = catalog["karts"]
    packs, dirs = load_packs(args.data_dir, args.pack_glob)
    reference_packs = reference_dirs = None
    if args.reference_dir is not None:
        reference_packs, reference_dirs = load_packs(
            args.reference_dir, args.reference_glob
        )
    model_cache: dict[tuple[str, str], dict] = {}
    reference_cache: dict[tuple[str, str], dict] = {}
    rows = []

    for kart in karts:
        model, result = resolve_model_payload(kart["name"], packs, dirs, model_cache)
        reference_model = None
        reference_result = None
        if reference_packs is not None:
            reference_model, reference_result = resolve_model_payload(
                kart["name"], reference_packs, reference_dirs, reference_cache
            )
        row = {
            "id": kart["id"],
            "displayName": kart.get("displayName") or kart["name"],
            "status": kart.get("status", ""),
            "selectable": "yes" if kart.get("status") == "exported" else "no",
            "modelSource": model["kind"],
            "modelPack": "",
            "modelPath": "",
            "modelSha256": "",
            "minX": "",
            "minY": "",
            "minZ": "",
            "maxX": "",
            "maxY": "",
            "maxZ": "",
            "rawHalfWidth": "",
            "halfWidth": "",
            "halfLength": "",
            "widthClamped": "",
            "classification": "",
            "sourceEvidence": "",
            "referenceModelSource": (
                reference_model["kind"] if reference_model is not None else ""
            ),
            "referenceModelPack": "",
            "referenceModelPath": "",
            "referenceModelSha256": "",
            "referenceMatch": "",
            "note": model.get("reason", ""),
        }
        row["modelPack"] = model.get("pack", "")
        row["modelPath"] = model.get("path", "")
        if result is not None and result["payload"]:
            row["modelSha256"] = hashlib.sha256(result["payload"]).hexdigest()
        if reference_model is not None:
            row["referenceModelPack"] = reference_model.get("pack", "")
            row["referenceModelPath"] = reference_model.get("path", "")
            if reference_result is not None and reference_result["payload"]:
                row["referenceModelSha256"] = hashlib.sha256(
                    reference_result["payload"]
                ).hexdigest()
            if reference_model["kind"] == "missing":
                row["referenceMatch"] = "reference-missing"
            elif reference_result["bounds"] is None:
                row["referenceMatch"] = "reference-parse-error"
            elif model["kind"] == "missing":
                row["referenceMatch"] = "reference-only"
            elif result["bounds"] is None:
                row["referenceMatch"] = "data-parse-error"
            elif row["modelSha256"] == row["referenceModelSha256"]:
                row["referenceMatch"] = "byte-identical"
            else:
                row["referenceMatch"] = "hash-differs"

        if model["kind"] == "missing":
            row["classification"] = "missing_model"
            row["sourceEvidence"] = support_evidence(
                row["classification"], row["referenceMatch"]
            )
            rows.append(row)
            continue

        if result["bounds"] is None:
            row["classification"] = "parse_error"
            row["note"] = result["error"] or "unknown parse error"
            row["sourceEvidence"] = support_evidence(
                row["classification"], row["referenceMatch"]
            )
            rows.append(row)
            continue

        bounds = result["bounds"]
        values = [*bounds["min"], *bounds["max"]]
        if not all(isinstance(value, (int, float)) for value in values):
            row["classification"] = "invalid_bounds"
            row["note"] = "non-numeric rootBounds"
            row["sourceEvidence"] = support_evidence(
                row["classification"], row["referenceMatch"]
            )
            rows.append(row)
            continue
        min_x, min_y, min_z, max_x, max_y, max_z = values
        if max_x < min_x or max_y < min_y:
            row["classification"] = "invalid_bounds"
            row["note"] = "max extent is smaller than min extent"
            row["sourceEvidence"] = support_evidence(
                row["classification"], row["referenceMatch"]
            )
            rows.append(row)
            continue

        raw_width, half_width, half_length, clamped = model_rule(
            min_x, max_x, min_y, max_y
        )
        row.update(
            {
                "minX": fmt(min_x),
                "minY": fmt(min_y),
                "minZ": fmt(min_z),
                "maxX": fmt(max_x),
                "maxY": fmt(max_y),
                "maxZ": fmt(max_z),
                "rawHalfWidth": fmt(raw_width),
                "halfWidth": fmt(half_width),
                "halfLength": fmt(half_length),
                "widthClamped": "yes" if clamped else "no",
                "classification": "extracted",
            }
        )
        row["sourceEvidence"] = support_evidence(
            row["classification"], row["referenceMatch"]
        )
        if clamped:
            row["note"] = "halfWidth clamped to 0.98 m"
        elif model["kind"].startswith("addModelFolder:"):
            row["note"] = "model inherited via addModelFolder"
        rows.append(row)

    rows.sort(key=lambda row: row["id"])
    extracted = [row for row in rows if row["classification"] == "extracted"]
    selectable = [row for row in rows if row["selectable"] == "yes"]
    stats = {
        "catalog": len(rows),
        "selectable": len(selectable),
        "selectableExtracted": sum(row["classification"] == "extracted" for row in selectable),
        "extracted": len(extracted),
        "assetsOnlyExtracted": sum(
            row["classification"] == "extracted" and row["status"] == "assets_only"
            for row in rows
        ),
        "missingModel": sum(row["classification"] == "missing_model" for row in rows),
        "parseErrors": sum(row["classification"] == "parse_error" for row in rows),
        "invalidBounds": sum(row["classification"] == "invalid_bounds" for row in rows),
        "widthClamped": sum(row["widthClamped"] == "yes" for row in rows),
        "selectableGf3044ByteIdentical": sum(
            row["selectable"] == "yes"
            and row["sourceEvidence"] == "gf3044-byte-identical"
            for row in rows
        ),
        "selectableP3563Only": sum(
            row["selectable"] == "yes" and row["sourceEvidence"] == "p3563-only"
            for row in rows
        ),
        "selectableModelHashDiffers": sum(
            row["selectable"] == "yes"
            and row["sourceEvidence"] == "model-hash-differs"
            for row in rows
        ),
        "runtimeEntries": sum(
            row["classification"] == "extracted"
            and row["selectable"] == "yes"
            and row["sourceEvidence"] == "gf3044-byte-identical"
            for row in rows
        ),
        "selectableFallback": sum(
            row["selectable"] == "yes"
            and row["sourceEvidence"] != "gf3044-byte-identical"
            for row in rows
        ),
        "missingModelWithReference": sum(
            row["classification"] == "missing_model"
            and row["sourceEvidence"] == "reference-only"
            for row in rows
        ),
    }
    targets = {
        row["id"]: {
            key: row[key]
            for key in (
                "displayName",
                "status",
                "modelSource",
                "modelPack",
                "modelPath",
                "modelSha256",
                "minX",
                "minY",
                "minZ",
                "maxX",
                "maxY",
                "maxZ",
                "rawHalfWidth",
                "halfWidth",
                "halfLength",
                "widthClamped",
                "sourceEvidence",
                "referenceModelSource",
                "referenceModelPack",
                "referenceModelPath",
                "referenceModelSha256",
                "referenceMatch",
            )
        }
        for row in rows
        if row["id"] in {"cotton1", "cotton6", "panda2", "shefferV1"}
    }
    summary = {
        "version": 1,
        "rule": {
            "source": "GF3044 0xA2E533-0xA2E59A",
            "bounds": "ReKart.rootBounds",
            "axis": "local X = right, local Y = forward",
            "halfWidth": "min(f32((max.x-min.x)*0.5), 0.9800000190734863)",
            "halfLength": "f32((max.y-min.y)*0.5)",
        },
        "source": {
            "catalog": str(args.catalog),
            "packs": {
                name: {"sha256": pack["sha256"], "size": len(pack["raw"])}
                for name, pack in sorted(packs.items())
            },
            "reference": (
                None
                if reference_packs is None
                else {
                    "dir": str(args.reference_dir),
                    "glob": args.reference_glob,
                    "packs": {
                        name: {"sha256": pack["sha256"], "size": len(pack["raw"])}
                        for name, pack in sorted(reference_packs.items())
                    },
                }
            ),
        },
        "stats": stats,
        "targets": targets,
    }

    csv_fields = list(rows[0].keys()) if rows else []
    args.out_csv.parent.mkdir(parents=True, exist_ok=True)
    with args.out_csv.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=csv_fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)

    args.out_summary.parent.mkdir(parents=True, exist_ok=True)
    args.out_summary.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    lines = [
        "/* Generated by scripts/gf3044/audit_support_geometry.py. Do not edit. */",
        "/* GF3044 0xA2E533-0xA2E59A: halfWidth = min((max.x-min.x)/2, 0.98),",
        "   halfLength = (max.y-min.y)/2, using the original float32 values. */",
        "/* Runtime lookup only includes selectable models whose payload is",
        "   byte-identical to the GF3044 reference archive. */",
        'import type { SupportDimensions } from "./contact-force";',
        "",
        "export const GF3044_SUPPORT_GEOMETRY_STATS = Object.freeze({",
        f"  catalog: {stats['catalog']},",
        f"  selectable: {stats['selectable']},",
        f"  selectableExtracted: {stats['selectableExtracted']},",
        f"  extracted: {stats['extracted']},",
        f"  assetsOnlyExtracted: {stats['assetsOnlyExtracted']},",
        f"  missingModel: {stats['missingModel']},",
        f"  parseErrors: {stats['parseErrors']},",
        f"  invalidBounds: {stats['invalidBounds']},",
        f"  widthClamped: {stats['widthClamped']},",
        f"  runtimeEntries: {stats['runtimeEntries']},",
        f"  selectableFallback: {stats['selectableFallback']},",
        "});",
        "",
        "export const GF3044_SUPPORT_GEOMETRY: Readonly<Record<string, SupportDimensions>> =",
        "  Object.freeze({",
    ]
    runtime_rows = [
        row
        for row in rows
        if row["classification"] == "extracted"
        and row["selectable"] == "yes"
        and row["sourceEvidence"] == "gf3044-byte-identical"
    ]
    for row in runtime_rows:
        lines.append(
            f'  {json.dumps(row["id"])}: '
            f'{{ halfWidth: {fmt(row["halfWidth"])}, halfLength: {fmt(row["halfLength"])} }},'
        )
    lines.extend(["  });", ""])
    args.out_ts.parent.mkdir(parents=True, exist_ok=True)
    args.out_ts.write_text("\n".join(lines), encoding="utf-8")

    print(
        f"catalog={stats['catalog']} selectable={stats['selectable']} "
        f"selectableExtracted={stats['selectableExtracted']} extracted={stats['extracted']} "
        f"missing={stats['missingModel']} parseErrors={stats['parseErrors']} "
        f"invalidBounds={stats['invalidBounds']} clamped={stats['widthClamped']} "
        f"gf3044={stats['selectableGf3044ByteIdentical']} "
        f"p3563Only={stats['selectableP3563Only']} "
        f"hashDiffers={stats['selectableModelHashDiffers']} "
        f"runtime={stats['runtimeEntries']} runtimeFallback={stats['selectableFallback']}"
    )
    print(f"wrote {args.out_ts}")
    print(f"wrote {args.out_csv}")
    print(f"wrote {args.out_summary}")
    return 0 if stats["parseErrors"] == 0 and stats["invalidBounds"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
