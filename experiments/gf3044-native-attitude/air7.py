#!/usr/bin/env python3
"""Convert the pinned GF3044 air7 capture and emit reconstructed replay vectors."""
import argparse
import hashlib
import json
import math
import struct
from collections import Counter, defaultdict
from pathlib import Path

from oracle import CAMERA, DUMP_SHA256, NativeVehicle, compare, normalized
from trace import basis_quaternion, rows
from wasm_vectors import record, words

RAW_SHA = "cbb99b5340ccfd091d18d85df8095ea42c1fc195d8ac98573e7f046d4689716a"
EVENTS_SHA = "4c090a3484ffd8b4ece859302e29b38ef60da515ccd14e4a3b8cebdbce9a4162"
BASE = 0x400000
FIELDS = {"position": "v90", "basis": "m9c", "velocity": "vc0", "angular_velocity": "vcc"}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def emit(stream, value):
    stream.write(json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n")


class Route:
    def __init__(self, path):
        # Project in native XY, as the recorder's route tracker does. The
        # capture covers the final approach through post-landing recovery.
        points = json.loads(path.read_text())["points"]
        self.cells = defaultdict(list)
        for a, b in zip(points, points[1:]):
            x, y, z = a["p"]
            dx, dy, dz = (end - start for start, end in zip(a["p"], b["p"]))
            length2 = dx*dx + dy*dy
            if not length2:
                continue
            for i in range(math.floor(min(x, x+dx)/32)-1, math.floor(max(x, x+dx)/32)+2):
                for j in range(math.floor(min(y, y+dy)/32)-1, math.floor(max(y, y+dy)/32)+2):
                    self.cells[i, j].append((x, y, z, dx, dy, dz, length2, a["s"], b["s"]-a["s"]))

    def project(self, position):
        px, py, pz = position
        def project(segment):
            x, y, z, dx, dy, dz, length2, s, ds = segment
            t = max(0, min(1, ((px-x)*dx + (py-y)*dy)/length2))
            # Height disambiguates parallel decks without penalizing an airborne kart.
            rank = (px-x-dx*t)**2 + (py-y-dy*t)**2 + 0.01*(pz-z-dz*t)**2
            length = math.sqrt(length2)
            return rank, {"s": s+ds*t, "grade": dz/length, "forwardX": dx/length, "forwardZ": -dy/length}
        return min(map(project, self.cells[math.floor(px/32), math.floor(py/32)]), key=lambda result: result[0])[1]


def observed(raw):
    return {key: raw[name] for key, name in FIELDS.items()}


def convert(source, route, events, target, diagnostic, dump_path, vectors, camera_path):
    if sha(source) != RAW_SHA or sha(events) != EVENTS_SHA or sha(dump_path) != DUMP_SHA256:
        raise ValueError("unexpected air7 source, events or GF3044 dump hash")
    dump = dump_path.read_bytes()
    native = NativeVehicle(CAMERA["NativeCamera"](dump, BASE))
    camera_model = CAMERA["NativeCamera"](dump, BASE)
    route_model = Route(route)
    inputs = iter([event for event in json.loads(events.read_text())["events"] if event.get("key")])
    key = next(inputs, None)
    held = set()
    counters = Counter()
    edges = []
    cases = []
    previous = None
    last_camera = None
    last_input = None
    header = {"kind": "header", "schema": "gf3044-native-attitude-trace/v1", "source": "gf3044-live",
              "provenance": "village_air7 A3E2B0 exit, incomplete checkpoints", "source_sha256": RAW_SHA,
              "cadence": "native-ms", "capture_boundary": "integration-exit"}
    signature = False
    step, frame, sim_ms, tails = 0, 0, 0, 0
    with source.open() as src, target.open("w") as out, diagnostic.open("w") as meta, camera_path.open("w") as cams:
        emit(out, header)
        pending = None
        for line in src:
            raw = json.loads(line)
            kind = raw.get("kind")
            counters[kind or "metadata"] += 1
            if identity := raw.get("ident"):
                signature = identity["base"] == hex(BASE) and all(identity.get(f"sig{name}Match") is True for name in ("Integ", "Lat", "Long", "CamActive", "CamChase"))
            if kind == "lat":
                last_input = raw
            if kind == "cam":
                if pending is None or pending[0]["camera"] is not None or not signature:
                    raise ValueError("camera lacks a unique preceding integration output")
                row, extra = pending
                camera = {"updated": True, "writer_va": BASE+int(raw["fn"], 16), "position": raw["pos"],
                          "quaternion": basis_quaternion(raw["ori"]), "basis": raw["ori"], "fov": raw["fov"]}
                row["camera"] = camera
                elapsed = (raw["now"] - last_camera) if last_camera is not None else 0
                last_camera = raw["now"]
                replay = camera_model.step({"input": {"timeNowMs": raw["now"], "dtScalar": elapsed/1000,
                    "targetPosition": dict(zip("xyz", row["position"])), "targetBasis": row["basis"],
                    "targetVelocity": dict(zip("xyz", row["velocity"])), "targetScale": extra["scale_z"]}})
                emit(cams, {"step": row["step"], "sim_ms": row["sim_ms"], "capture_ms": raw["ms"],
                            "seq": raw["seq"], "now": raw["now"], "elapsed_ms": elapsed, "observed": camera,
                            "replay": replay, "errors": compare({"position": replay["position"], "basis": replay["rotation"], "fov": replay["fov"]},
                                                               {k: camera[k] for k in ("position", "basis", "fov")})})
                frame += 1
            if kind != "integ":
                continue
            if not signature:
                raise ValueError("capture signatures do not match pinned GF3044")
            if pending:
                emit(out, pending[0])
                emit(meta, pending[1])
                if pending[0]["dt"] < .002 and frame == pending[0]["frame"]:
                    frame += 1
            grounded = bool(raw["b188"])
            was_grounded = previous["grounded"] if previous else None
            while key and key["ms"] <= raw["ms"]:
                (held.add if key["down"] else held.discard)(key["key"])
                key = next(inputs, None)
            dt_ms = round(raw["dt"]*1000)
            sim_ms += dt_ms
            tails += dt_ms == 1
            wheels = [{"contact": bool(c), "compression": w, "support_height": None} for c, w in zip(raw["wc"], raw["wt"], strict=True)]
            landing = grounded and not was_grounded if previous else None
            row = {"kind": "step", "step": step, "sim_ms": sim_ms, "frame": frame, "dt": raw["dt"],
                   **observed(raw), "quaternion": basis_quaternion(raw["m9c"]), "wheels": wheels,
                   "support_normal": normalized(raw["v9c8"]) if grounded else None, "grounded": grounded,
                   "was_grounded": was_grounded, "landing": landing, "input_bits": None, "camera": None}
            extra = {"step": step, "seq": raw["seq"], "capture_ms": raw["ms"], **route_model.project(raw["v90"]),
                     "driver_keys": sorted(held), "force": raw["v5fc"], "torque": raw["v608"], "scale_z": raw["scale"][2],
                     "lateral_entry_seq": last_input["seq"] if last_input else None}
            if previous and grounded != was_grounded:
                edges.append({**extra, "sim_ms": sim_ms, "grounded": grounded})
            if last_input and (last_input["seq"] + 1 != raw["seq"] or last_input["this_"] != raw["this_"] or
                               last_input["dt"] != raw["dt"]):
                raise ValueError(f"A39040 entry does not pair with integration output {step}")
            if previous:
                snap = bytes.fromhex(raw["snap"])
                def floats(offset, count):
                    return list(struct.unpack_from(f"<{count}f", snap, offset))
                if raw["u1d0"] or raw["u1cc"] or raw["b63c"] or raw["baf0"]:
                    raise ValueError(f"unsupported replay mode at integration output {step}")
                seed = observed(last_input) if last_input else {k: previous[k] for k in FIELDS}
                values = {**seed, "force": extra["force"], "torque": extra["torque"], "extra_force": floats(0xb2c, 3),
                          "inertia": floats(0x944, 9), "mass": 100, "dt": row["dt"], "surface_timer": 0,
                          "model_scale": floats(0x20c, 3), "probe_normal": raw["v9c8"], "cached_right": seed["basis"][0::3],
                          "flags": int(grounded) | (int(was_grounded) << 1), "contact_mask": sum(int(bool(c)) << i for i, c in enumerate(raw["wc"])),
                          "vehicle_mode": raw["u1cc"], "surface_mode": raw["u1d0"]}
                for stage in (3, 2):
                    # Stage 2 supplies observed exit velocities to isolate the pose
                    # arithmetic. It cannot detect a missed velocity update/clamp.
                    if stage == 2:
                        values.update(velocity=row["velocity"], angular_velocity=row["angular_velocity"])
                    case = record(native, values, stage, case="air7-reconstructed", step=step, sim_ms=sim_ms,
                                  landing=landing, capture_ms=raw["ms"], seq=raw["seq"], s=extra["s"])
                    cases.append({**case, "observed": words(row)})
            pending = (row, extra)
            previous = row
            step += 1
            last_input = None
        if pending:
            emit(out, pending[0])
            emit(meta, pending[1])
    checked = rows(target)
    next(checked)
    count = sum(1 for _ in checked)
    provenance = {**header, "route_sha256": sha(route), "events_sha256": EVENTS_SHA, "trace_sha256": sha(target),
                  "metadata_sha256": sha(diagnostic), "camera_sha256": sha(camera_path), "counts": dict(counters),
                  "validated_steps": count, "one_ms_tails": tails, "edges": edges, "mass_kg_inferred": 100,
                  "entry_provenance": "A39040 entry when present, previous integration exit otherwise"}
    with vectors.open("w") as stream:
        emit(stream, {"provenance": provenance, "dump_sha256": DUMP_SHA256, "cases": cases})
    return provenance


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "events", "route", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--dump", type=Path, default=Path("/private/tmp/gf3044_dump.bin"))
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    names = ("trace.jsonl", "integration-meta.jsonl", "vectors.json", "camera-x86.jsonl")
    outputs = [args.output / name for name in names]
    sources = (args.source, args.events, args.route, args.dump)
    for path in outputs:
        if any(path.resolve() == source.resolve() or (path.exists() and path.samefile(source)) for source in sources):
            parser.error("outputs must differ from the sources")
    print(json.dumps(convert(args.source, args.route, args.events, *outputs[:2], args.dump, *outputs[2:]), indent=2))


if __name__ == "__main__":
    main()
