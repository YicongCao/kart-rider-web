#!/usr/bin/env python3
"""Compare GF3044 CN Classic and the DataPack2 catalog's XUN instrument sources."""
import argparse
import hashlib
import json
from pathlib import Path
from xml.etree import ElementTree

from kt_s1_parse import Reader, parse_sa
from rho5_unpack import extract_payload, read_table
from rho_extract import RhoArchive

NATIVE_PACKS = ("gui_00000.rho5", "stage_00000.rho5", "kart_00000.rho5",
                "kart_00001.rho5", "etc_00000.rho5", "zeta_00000.rho5")
NATIVE_OVERLAYS = ("", "attend", "challenger", "grandprix", "guild", "help", "ksv", "launcher",
                   "logo", "ppl", "quest", "scenario", "sound", "stage", "survival", "TierMatching", "versusMode")
FIELDS = ("TachometerType", "TachometerName", "UseTransformBooster", "TransformTime",
          "dualBoosterTickMin", "dualBoosterTickMax")
REPO = Path(__file__).resolve().parents[2]


def source(archive, entry, blob):
    return {"archive": archive, "entry": entry, "bytes": len(blob),
            "sha256": hashlib.sha256(blob).hexdigest()}


def selectors(blob):
    values = ElementTree.fromstring(blob).attrib
    return {name: values[name] for name in FIELDS if name in values}


def bml(blob):
    reader = Reader(blob)
    result = parse_sa(reader)
    if reader.pos != len(blob):
        raise ValueError("Trailing data in instrument BML")
    return result


def path_summary(name, paths):
    return {"archive": name, "entries": len(paths),
            "xunPaths": sorted(path for path in paths if "xun" in path.casefold())}


def read_rho5(path):
    raw = path.read_bytes()
    return raw, {entry["path"]: entry for entry in read_table(raw, path.name, "CN")}


def audit(native_data, catalog_data, pack_index, kart_cache):
    catalog_path = REPO / "public/assets/karts/index.json"
    catalog_bytes = catalog_path.read_bytes()
    groups = {"dual": [], "xun": [], "Xun": []}
    for car in json.loads(catalog_bytes)["karts"]:
        if car["status"] != "exported" or not car["modelUrl"]:
            continue
        meta = json.loads((REPO / "public" / car["metaUrl"].lstrip("/")).read_bytes())
        name = meta.get("parameters", {}).get("TachometerName")
        if name in groups:
            groups[name].append(car["id"])

    native = {"packageTables": [], "sourceControls": [], "kartParameters": []}
    native_karts = set()
    for name in NATIVE_PACKS:
        raw, entries = read_rho5(native_data / name)
        record = path_summary(name, entries)
        record["bytes"] = len(raw)
        record["sha256"] = hashlib.sha256(raw).hexdigest()
        native["packageTables"].append(record)
        if name.startswith("kart_"):
            ids = {path.split("/")[1] for path in entries if path.startswith("kart_/")}
            native_karts.update(kart.casefold() for kart in ids)
            record["kartDirectories"] = len(ids)
        for entry in ("gui/tachometer/default/tacho.bml", "gui/tachometer/tachometerSkin@cn.bml",
                      "gui/tachometer/dual/tacho.bml", "stage/speedIndiGame/tachometer1024.bml",
                      "stage/speedIndiGame/tachometer.bml"):
            if entry in entries:
                data = extract_payload(raw, entries[entry], "CN")
                control = bml(data)
                row = {**source(name, entry, data), "root": control["name"],
                       "attributes": {a["name"]: a["value"] for a in control["attributes"]}}
                if entry.endswith("Skin@cn.bml"):
                    row["skinAliases"] = [{a["name"]: a["value"] for a in child["attributes"]}
                                          for child in control["children"] if child["name"] == "skin"]
                native["sourceControls"].append(row)
        for kart in ("cotton6", "cottonX"):
            for filename in ("param.xml", "param@cn.xml"):
                entry = f"kart_/{kart}/{filename}"
                if entry in entries:
                    data = extract_payload(raw, entries[entry], "CN")
                    native["kartParameters"].append({**source(name, entry, data), "selectors": selectors(data)})
    for suffix in NATIVE_OVERLAYS:
        name = f"zeta_cn_{suffix}.rho"
        archive = RhoArchive(native_data / name)
        record = path_summary(name, [entry["path"] for entry in archive.entries()])
        record["bytes"] = len(archive.raw)
        record["sha256"] = hashlib.sha256(archive.raw).hexdigest()
        native["packageTables"].append(record)
    native["catalogIdOverlap"] = {name: sum(kart.casefold() in native_karts for kart in karts)
                                  for name, karts in groups.items()}

    comparison = {"kartParameters": [], "dataPack2Index": [], "regionalPackageTables": []}
    index = json.loads(pack_index.read_bytes())
    for name, entries in sorted(index.items()):
        if name.startswith("DataPack2_"):
            paths = [entry["path"] for entry in entries]
            comparison["dataPack2Index"].append({
                "archive": name, "indexedKartEntries": len(paths),
                "instrumentPaths": sorted(path for path in paths if "tachometer" in path.casefold()),
            })
    for kart in ("protoXUN_speed", "bluesnakeXUN"):
        for filename in ("param.xml", "param@cn.xml"):
            entry = f"kart_/{kart}/{filename}"
            name, = (name for name, rows in index.items() if any(row["path"] == entry for row in rows))
            raw, entries = read_rho5(catalog_data / name)
            data = extract_payload(raw, entries[entry], "CN")
            if kart_cache and (kart_cache / entry).read_bytes() != data:
                raise ValueError(f"Cache differs from {name}/{entry}")
            comparison["kartParameters"].append({**source(name, entry, data), "selectors": selectors(data)})
    archive = RhoArchive(catalog_data / "gui_tachometer.rho")
    entries = {entry["path"]: entry for entry in archive.entries()}
    entry = entries["xun/tacho.bml"]
    data = archive.read_entry(entry["index"], entry["key"], entry["size"])
    control = bml(data)
    comparison["control"] = {**source(archive.path.name, entry["path"], data),
                             "packageSha256": hashlib.sha256(archive.raw).hexdigest(),
                             "root": control["name"], "attributes": {a["name"]: a["value"] for a in control["attributes"]},
                             "resourceFolders": sorted({p.split("/")[0] for p in entries if p.casefold().startswith("xun/")}),
                             "resourceCount": sum(p.startswith("xun/") for p in entries)}
    for path in sorted(catalog_data.glob("DataPack4_*.rho5")):
        _, entries = read_rho5(path)
        comparison["regionalPackageTables"].append(path_summary(path.name, entries))
    return {
        "catalog": {"source": "DataPack2 catalog", "index": "public/assets/karts/index.json",
                    "sha256": hashlib.sha256(catalog_bytes).hexdigest(),
                    "selectable": {name: len(karts) for name, karts in groups.items()}},
        "nativeGF3044": native, "comparisonP3563": comparison,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--native-data", type=Path, required=True)
    parser.add_argument("--catalog-data", type=Path, required=True)
    parser.add_argument("--pack-index", type=Path, required=True)
    parser.add_argument("--kart-cache", type=Path)
    args = parser.parse_args()
    result = audit(args.native_data, args.catalog_data, args.pack_index, args.kart_cache)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
