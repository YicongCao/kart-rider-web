#!/usr/bin/env python3
"""Adapt archived camera vectors and P3563 data and generate bounded physics fixtures."""

import argparse
import gzip
import hashlib
import json
import math
import struct
from pathlib import Path

from trace import basis_quaternion

ROOT = Path(__file__).resolve().parents[2]
IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1]
ZERO = [0, 0, 0]
UP = [0, 0, 1]
SIGNS = [[1, 1], [1, -1], [-1, 1], [-1, -1]]


def f32(value):
    return struct.unpack("<f", struct.pack("<f", value))[0]


def row(step, sim_ms, frame, **fields):
    return {"kind": "step", "step": step, "sim_ms": sim_ms, "frame": frame, "dt": 0.002,
            "position": None, "basis": None, "velocity": None, "quaternion": None,
            "angular_velocity": None, "wheels": None, "support_normal": None, "grounded": None,
            "was_grounded": None, "landing": None, "input_bits": None, "camera": None, **fields}


def camera_output(position, basis, fov, writer_va=0xA6CC20):
    return {"updated": True, "writer_va": writer_va, "position": position, "basis": basis, "quaternion": basis_quaternion(basis), "fov": fov}


def write(path, steps, provenance, source="synthetic", cadence="fixed-2ms", reference=None):
    digest = hashlib.sha256(reference.read_bytes() if reference else Path(__file__).read_bytes()).hexdigest()
    header = {"kind": "header", "schema": "gf3044-native-attitude-trace/v1", "source": source,
              "provenance": provenance, "source_sha256": digest, "cadence": cadence}
    with path.open("w", encoding="utf-8") as stream:
        stream.write(json.dumps(header) + "\n")
        for step in steps:
            stream.write(json.dumps(step, allow_nan=False) + "\n")


def physics():
    previous = [0] * 4
    for index, heights in enumerate(([10] * 4, [None] * 4, [10, None, None, None], [10.5] * 4)):
        grounded = any(height is not None for height in heights)
        was_grounded = index == 0 or any(previous)
        compression = [0 if height is None else height - 9.5 for height in heights]
        delta = [0 if height is None else value - old for height, value, old in zip(heights, compression, previous)]
        hits = [None if height is None else {"kind": 1, "point": [0, 0, height], "normal": UP} for height in heights]
        probe = {"position": [0, 0, 10], "basis": IDENTITY, "prior_grounded": was_grounded,
                 "prior_compression": previous, "half_extents": [0.75, 1], "wheel_signs": SIGNS,
                 "rest_height": 0.5, "scale": [1, 1, 1], "model_scale": [1, 1, 1], "probe_scale": 0.8,
                 "alternate_scene": False, "special_mode": False, "hits": hits, "expected_delta": delta, "expected_normal": UP if grounded else ZERO}
        force = [0, 0, sum(compression) * 8 - 8]
        torque = [-0.4, -0.3, 0] if index == 2 else ZERO
        loads = {"spring": 8, "bump_damping": 0, "rebound_damping": 0, "gravity": [0, 0, -1], "mass": 8,
                 "force": ZERO, "torque": ZERO, "expected_force": force, "expected_torque": torque}
        motion = {"velocity": [0, 1, 0], "angular_velocity": ZERO, "force": [0, 0, 8],
                  "torque": [0, 0, 2], "extra_force": ZERO, "mass": 8, "inertia": IDENTITY,
                  "expected_velocity": [0, 1, f32(0.002)], "expected_angular_velocity": [0, 0, f32(0.004)]}
        pose = {"state": {"position": [0, 0, 10], "basis": IDENTITY, "velocity": [0, 1, 0], "angular_velocity": ZERO},
                "model_scale": [1, 1, 1], "vehicle_mode": 0, "surface_mode": 0, "jump_flag": False,
                "pending_surface": False, "surface_timer": 0, "probe_normal": UP if grounded else ZERO, "cached_right": [1, 0, 0]}
        yield row(index, (index + 1) * 2, 0, position=[0, f32(0.002), 10], basis=IDENTITY, velocity=[0, 1, 0],
                  quaternion=[0, 0, 0, 1], angular_velocity=ZERO, grounded=grounded, was_grounded=was_grounded,
                  landing=grounded and not was_grounded, support_normal=UP if grounded else None, input_bits=0,
                  wheels=[{"contact": height is not None, "compression": value, "support_height": height}
                          for height, value in zip(heights, compression)],
                  x86={"probe": probe, "motion": motion, "attitude": pose, **({"loads": loads} if grounded else {})})
        previous = compression

    # A rotation simple enough to derive independent f32 expectations from
    # the single-axis half angle and a second vector that hits the tilt guard.
    for index, inverted in enumerate((False, True), 4):
        start_basis = [1, 0, 0, 0, -1, 0, 0, 0, -1] if inverted else IDENTITY
        start_omega = [1, 0, 0] if inverted else [0, 0, 8]
        if inverted:
            basis, omega = start_basis, ZERO
        else:
            tangent = f32(f32(0.002) * 4)
            magnitude = f32(math.sqrt(f32(1 + f32(tangent * tangent))))
            scalar, z = f32(1 / magnitude), f32(tangent / magnitude)
            diagonal = f32(1 - f32(f32(2 * z) * z))
            sine = f32(f32(2 * z) * scalar)
            basis, omega = [diagonal, -sine, 0, sine, diagonal, 0, 0, 0, 1], start_omega
        state = {"position": ZERO, "basis": start_basis, "velocity": ZERO, "angular_velocity": start_omega}
        x86 = {"attitude": {**pose, "state": state}}
        yield row(index, (index + 1) * 2, 0, position=ZERO, basis=basis, velocity=ZERO,
                  quaternion=basis_quaternion(basis), angular_velocity=omega, grounded=True,
                  was_grounded=True, landing=False, x86=x86)


def archived_camera(scenario):
    for index, frame in enumerate(scenario["frames"]):
        inputs = frame["input"]
        checkpoint = {"now_ms": inputs["timeNowMs"], "dt_scalar": inputs["dtScalar"],
                      "target_position": [inputs["targetPosition"][axis] for axis in "xyz"],
                      "target_velocity": [inputs["targetVelocity"][axis] for axis in "xyz"],
                      "target_basis": inputs["targetBasis"], "target_scale": inputs["targetScale"],
                      "wide_fov": [inputs[key] for key in ("wideFovA", "wideFovB", "wideFovC")], "before": None}
        if inputs.get("reset"):
            checkpoint["before"] = {"initialized": False, "elapsed_ms": 0, "filtered_speed": 0,
                                    "orientation_wxyz": [0, 0, 0, 0], "position": ZERO, "fov": 0, "lead_timer": 0}
        yield row(index, (index + 1) * 2, index, camera=camera_output(frame["position"], frame["rotation"], frame["fov"]),
                  x86={"camera": checkpoint})


def p3563_camera(path):
    """Use preceding captured kart samples and the recorded DriveCameraman output."""
    latest = None
    first = previous = None
    index = 0
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for line in stream:
            record = json.loads(line)
            if record.get("build") != "P3563":
                continue
            if record["kind"] == "p3563":
                latest = record
            if record["kind"] != "camera" or latest is None:
                continue
            now = record["ms"]
            if not 0 <= now - latest["ms"] <= 80 or (previous is not None and now <= previous):
                continue
            # Only use the measured forward axis. The GF target's missing roll is
            # approximated by choosing the right vector in the native XY plane.
            fx, fy, fz = latest["fwd"]
            length, planar = math.hypot(fx, fy, fz), math.hypot(fx, fy)
            if planar < 1e-6:
                continue
            right = [-fy / planar, fx / planar, 0]
            back = [-fx / length, -fy / length, -fz / length]
            up = [right[1] * back[2], -right[0] * back[2], right[0] * back[1] - right[1] * back[0]]
            target_basis = [value for axis in zip(right, back, up) for value in axis]
            # P3563 camera records left/back/up as rows. Convert to the
            # column-axis convention by transposing all three raw rows.
            left, camera_back, camera_up = (record["orientation"][i:i + 3] for i in (0, 3, 6))
            camera_basis = [value for axis in zip(left, camera_back, camera_up) for value in axis]
            if first is None:
                first = now
            checkpoint = {"now_ms": record["now"], "dt_scalar": 0, "target_position": latest["pos"],
                          "target_velocity": latest["vel"], "target_basis": target_basis, "target_scale": 0.35,
                          "wide_fov": [False, False, False], "before": None}
            yield row(index, now - first, index, position=latest["pos"], velocity=latest["vel"], dt=latest["dt"],
                      camera=camera_output(record["pos"], camera_basis, record["fov"], 0xB85FB0), x86={"camera": checkpoint})
            previous = now
            index += 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_dir", type=Path)
    parser.add_argument("--p3563-camera", type=Path)
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    write(args.output_dir / "physics.jsonl", physics(), "Analytic GF3044 checkpoint fixtures; flat support, air, single-wheel landing, full support")
    archived = ROOT / "experiments/gf3044-camera/native-trace.json"
    for scenario in json.loads(archived.read_text())["scenarios"]:
        write(args.output_dir / f"camera-{scenario['name']}.jsonl", archived_camera(scenario),
              "Archived GF3044 x86 ChaseCameraman outputs on synthetic input; 2 ms is a fixture index, now_ms uses archive time",
              reference=archived)
    if path := args.p3563_camera:
        write(args.output_dir / "p3563-camera.jsonl", p3563_camera(path),
              "P3563 DriveCameraman observed frames, earlier vehicle sample within 80 ms; GF3044 shim with approximate target basis/scale and effect settings",
              "p3563-proxy", "proxy-sparse", path)


if __name__ == "__main__":
    main()
