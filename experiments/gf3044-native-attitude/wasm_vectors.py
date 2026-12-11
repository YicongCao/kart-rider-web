#!/usr/bin/env python3
"""Generate pinned Unicorn f32 expectations for the native attitude WASM ABI."""

import argparse
import hashlib
import json
import math
import random
import struct
from pathlib import Path

from fixtures import physics
from oracle import CAMERA, DUMP_SHA256, NativeVehicle
from trace import f32_bits, rows

IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1]
ZERO = [0, 0, 0]


def rotation(x, y, z, angle):
    axis = math.hypot(x, y, z)
    w = math.cos(angle / 2)
    x, y, z = [component * math.sin(angle / 2) / axis for component in (x, y, z)]
    return [1 - 2*(y*y + z*z), 2*(x*y - w*z), 2*(x*z + w*y),
            2*(x*y + w*z), 1 - 2*(x*x + z*z), 2*(y*z - w*x),
            2*(x*z - w*y), 2*(y*z + w*x), 1 - 2*(x*x + y*y)]


def random_input(index, rng):
    def vec(limit):
        return [rng.uniform(-limit, limit) for _ in range(3)]

    # Broad rotations exercise each EB8D00 diagonal branch and tilt retries.
    basis = IDENTITY if index % 9 == 0 else rotation(*vec(1), rng.uniform(-math.pi, math.pi))
    model_scale = [1, 1, 1]
    scale_bits = index % 13
    if scale_bits < 8:
        for axis in range(3):
            if scale_bits & (1 << axis):
                model_scale[axis] = 0.2
    return {
        "position": vec(800), "basis": basis, "velocity": vec(90), "angular_velocity": vec(25),
        "force": vec(9000), "torque": vec(3000), "extra_force": vec(300),
        "inertia": [rng.uniform(-0.04, 0.04) for _ in range(9)], "mass": rng.uniform(35, 140),
        "dt": 0.001 if index % 4 == 0 else 0.002,
        "surface_timer": [1, 0, -1][index % 3], "model_scale": model_scale,
        "probe_normal": [0.3, -0.1, 0.94], "cached_right": basis[0::3],
        "flags": index % 16, "contact_mask": (index * 5) % 16,
        "vehicle_mode": [0, 4, 6, 0, 0][index % 5], "surface_mode": 2 if index % 2 == 0 else 0,
    }


def from_checkpoint(row, stage):
    pose = row.get("x86", {}).get("attitude") if stage == 2 else None
    motion = row.get("x86", {}).get("motion") if stage == 1 else None
    raw = pose["state"] if pose else {"position": ZERO, "basis": IDENTITY, **motion}
    return {
        **{name: raw[name] for name in ("position", "basis", "velocity", "angular_velocity")},
        **({name: motion[name] for name in ("force", "torque", "extra_force", "inertia", "mass")} if motion else
           {"force": ZERO, "torque": ZERO, "extra_force": ZERO, "inertia": IDENTITY, "mass": 1}),
        "dt": row["dt"], "surface_timer": pose["surface_timer"] if pose else 0,
        "model_scale": pose["model_scale"] if pose else [1, 1, 1],
        "probe_normal": pose["probe_normal"] if pose else ZERO,
        "cached_right": pose["cached_right"] if pose else [1, 0, 0],
        "flags": int(bool(row["grounded"])) | (int(bool(row["was_grounded"])) << 1) |
                 (int(bool(pose and pose["pending_surface"])) << 2) | (int(bool(pose and pose["jump_flag"])) << 3),
        "contact_mask": sum(1 << i for i, wheel in enumerate(row["wheels"] or []) if wheel["contact"]),
        "vehicle_mode": pose["vehicle_mode"] if pose else 0, "surface_mode": pose["surface_mode"] if pose else 0,
    }


def words(state):
    return [f32_bits(value) for field in ("position", "basis", "velocity", "angular_velocity") for value in state[field]]


def record(native, values, stage, **metadata):
    state = {name: values[name] for name in ("position", "basis", "velocity", "angular_velocity")}
    if stage & 1:
        state.update(native.motion(values, values["dt"]))
    if stage & 2:
        state.update(native.attitude({"state": state, **values, "pending_surface": bool(values["flags"] & 4),
                                      "jump_flag": bool(values["flags"] & 8)}, values["dt"]))
    floats = [value for field in ("position", "basis", "velocity", "angular_velocity", "force", "torque", "extra_force", "inertia")
              for value in values[field]]
    floats += [values[field] for field in ("mass", "dt", "surface_timer")]
    floats += [value for field in ("model_scale", "probe_normal", "cached_right") for value in values[field]]
    packed = [f32_bits(value) for value in floats] + [values[field] for field in ("flags", "contact_mask", "vehicle_mode", "surface_mode")]
    return {"stages": stage, "input": packed, "expected": words(state), **metadata}


def lateral_diagnostic(native, filename):
    """Replay pose using A39040 entry state as input, without live pose expectations."""
    cases = []
    identity_verified = False
    skipped = 0
    airborne = 0
    with filename.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if identity := row.get("ident"):
                identity_verified = all(identity.get(key) is True for key in ("sigMatch", "sigLatMatch", "sigLongMatch"))
            if row.get("kind") != "lat" or "snap" not in row:
                continue
            if not identity_verified:
                raise ValueError("diagnostic capture lacks a matching GF3044 signature")
            snapshot = bytes.fromhex(row["snap"])
            if len(snapshot) != 0x1000:
                raise ValueError(f"bad object snapshot at sequence {row['seq']}")
            def read(offset, count):
                return list(struct.unpack_from(f"<{count}f", snapshot, offset))

            surface_mode, = struct.unpack_from("<I", snapshot, 0x1d0)
            vehicle_mode, = struct.unpack_from("<I", snapshot, 0x1cc)
            pending = bool(snapshot[0x63c])
            grounded = bool(snapshot[0x188])
            airborne += not grounded
            # The collector did not decode +AC4. Reconstruct only cases that
            # cannot consume it. Modes 2/3 do not dispatch to A3E2B0.
            if (surface_mode == 2 and pending) or vehicle_mode in (2, 3):
                skipped += 1
                continue
            values = {
                "position": read(0x90, 3), "basis": read(0x9c, 9), "velocity": read(0xc0, 3),
                "angular_velocity": read(0xcc, 3), "force": ZERO, "torque": ZERO, "extra_force": ZERO,
                "inertia": IDENTITY, "mass": 1, "dt": row["dt"], "surface_timer": 0,
                "model_scale": read(0x20c, 3), "probe_normal": read(0x9c8, 3), "cached_right": read(0xa38, 3),
                "flags": int(grounded) | (int(pending) << 2) | (int(bool(snapshot[0xaf0])) << 3),
                "contact_mask": sum(int(bool(value)) << i for i, value in enumerate(snapshot[0x9c4:0x9c8])),
                "vehicle_mode": vehicle_mode, "surface_mode": surface_mode,
            }
            cases.append(record(native, values, 2, case="lateral-diagnostic", step=row["seq"],
                                capture_ms=row["ms"], grounded=grounded))
    provenance = {"source": "gf3044-lateral-diagnostic", "entry_va": "0xA39040",
                  "input_sha256": hashlib.sha256(filename.read_bytes()).hexdigest(),
                  "skipped": skipped, "airborne_snapshots": airborne, "observed_pose_checkpoints": 0}
    return cases, provenance


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--dump", type=Path, default=Path("/private/tmp/gf3044_dump.bin"))
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--trace", type=Path, help="capture with v1 motion/attitude checkpoints")
    source.add_argument("--lateral-diagnostic", type=Path, help="pose seeds from signature-checked A39040 entry snapshots")
    args = parser.parse_args()
    inputs = [args.dump, args.trace, args.lateral_diagnostic]
    if any(path and args.out.resolve() == path.resolve() for path in inputs):
        parser.error("output must differ from dump and trace")
    dump = args.dump.read_bytes()
    if hashlib.sha256(dump).hexdigest() != DUMP_SHA256:
        parser.error("GF3044 dump hash mismatch")
    native = NativeVehicle(CAMERA["NativeCamera"](dump, 0x400000))
    rng = random.Random(3044)
    cases = []
    if args.trace:
        session = rows(args.trace)
        header = next(session)
        for row in session:
            for stage, name in ((1, "motion"), (2, "attitude")):
                if name not in row.get("x86", {}):
                    continue
                vector = record(native, from_checkpoint(row, stage), stage, case=name,
                                step=row["step"], sim_ms=row["sim_ms"], landing=row["landing"])
                if stage == 1:
                    obs = row["x86"][name]
                    observed = [*vector["expected"][:12], *[f32_bits(v) for key in ("expected_velocity", "expected_angular_velocity") for v in obs[key]]]
                else:
                    observed = words(row)
                cases.append({**vector, "observed": observed})
        provenance = {**header, "trace_sha256": hashlib.sha256(args.trace.read_bytes()).hexdigest()}
    elif args.lateral_diagnostic:
        cases, provenance = lateral_diagnostic(native, args.lateral_diagnostic)
    else:
        for row in physics():
            for stage, name in ((1, "motion"), (2, "attitude")):
                if name in row["x86"]:
                    cases.append(record(native, from_checkpoint(row, stage), stage, case=f"p1-{name}-{row['step']}"))
        for index in range(400):
            values = random_input(index, rng)
            for stage in (1, 2, 3):
                cases.append(record(native, values, stage, case=f"synthetic-{index}"))
        provenance = {"source": "synthetic", "seed": 3044}
    if not cases:
        parser.error("no pose or motion checkpoints")
    args.out.write_text(json.dumps({"dump_sha256": DUMP_SHA256, "provenance": provenance, "cases": cases}, allow_nan=False) + "\n")
    print(f"{len(cases)} Unicorn cases ({provenance['source']})")


if __name__ == "__main__":
    main()
