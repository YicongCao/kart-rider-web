#!/usr/bin/env python3
"""Summarize observed f32 comparisons separately from WASM-vs-Unicorn arithmetic."""
import argparse
import json
import struct
from pathlib import Path

from air7 import sha
from oracle import ordered_bits

FIELDS = [f"{name}[{i}]" for name, width in (("position", 3), ("basis", 9), ("velocity", 3), ("angular_velocity", 3)) for i in range(width)]


def number(bits):
    return struct.unpack("<f", struct.pack("<I", bits))[0]


def errors(case):
    for field, output, captured in zip(FIELDS, case["expected"], case["observed"], strict=True):
        a, b = number(captured), number(output)
        yield field, {"capture": a, "replay": b, "abs": abs(a-b), "ulp": abs(ordered_bits(output)-ordered_bits(captured))}


def summarize(samples):
    totals = {"samples": len(samples), "exactSamples": 0, "fields": {}, "first": None, "firstBasis": None}
    for metadata, fields in samples:
        totals["exactSamples"] += all(not e["ulp"] for e in fields.values())
        for key, values in fields.items():
            name = key.split("[")[0]
            group = totals["fields"].setdefault(name, {"words": 0, "exact": 0, "maxAbs": 0, "maxUlp": 0})
            group["words"] += 1
            group["exact"] += not values["ulp"]
            group["maxAbs"] = max(group["maxAbs"], values["abs"])
            group["maxUlp"] = max(group["maxUlp"], values["ulp"])
            if values["ulp"]:
                first = {**metadata, "field": key, **values}
                if totals["first"] is None:
                    totals["first"] = first
                if name == "basis" and totals["firstBasis"] is None:
                    totals["firstBasis"] = first
    return totals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    vectors = args.output / "vectors.json"
    camera = args.output / "camera-x86.jsonl"
    wasm = args.output / "wasm.json"
    data = json.loads(vectors.read_text())
    binary_report = json.loads(wasm.read_text())
    if any(group["exact"] != group["words"] for group in binary_report["grouped"].values()):
        raise ValueError("WASM differs from Unicorn, see per-stage report")
    edges = data["provenance"]["edges"]
    windows = {"all": lambda _: True}
    for i in range(0, len(edges), 2):
        air, land = edges[i:i+2]
        if air["grounded"] or not land["grounded"]:
            raise ValueError("expected paired takeoff and landing")
        windows[f"air{i//2+1}"] = lambda row, air=air, land=land: air["step"] <= row["step"] < land["step"]
        windows[f"landing{i//2+1}"] = lambda row, land=land: row["step"] == land["step"]
        windows[f"post{i//2+1}_200ms"] = lambda row, land=land: land["sim_ms"] <= row["sim_ms"] <= land["sim_ms"]+200
    report = {"inputs": {path.name: sha(path) for path in (vectors, camera, wasm)}, "pose": {}, "camera": {}}
    for label, include in windows.items():
        report["pose"][label] = {stage: summarize([
            ({k: case[k] for k in ("step", "seq", "s", "capture_ms", "sim_ms")}, dict(errors(case)))
            for case in data["cases"] if case["stages"] == stage and include(case)
        ]) for stage in (2, 3)}
    with camera.open() as stream:
        report["camera"] = summarize([
            ({k: row[k] for k in ("step", "seq", "capture_ms", "sim_ms", "now")},
             {key: {"capture": e["expected"], "replay": e["actual"],
                    "abs": abs(e["actual"]-e["expected"]), "ulp": e["ulp"]} for key, e in row["errors"].items()})
            for row in map(json.loads, stream)
        ])
    (args.output / "replay-summary.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
