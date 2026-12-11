#!/usr/bin/env python3
"""Validate one gf3044-native-attitude-trace/v1 JSONL session."""

import argparse
import json
import math
import struct
from pathlib import Path

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError

SCHEMA = json.loads(Path(__file__).with_name("trace.schema.json").read_text())
VALIDATOR = Draft202012Validator(SCHEMA)


def f32_bits(value):
    return struct.unpack("<I", struct.pack("<f", value))[0]


def basis_quaternion(basis):
    """Hamilton xyzw for the numerical row-major matrix, normalized and sign-canonical."""
    a, b, c, d, e, f, g, h, i = basis
    scores = [1 + a - e - i, 1 + e - a - i, 1 + i - a - e, 1 + a + e + i]
    greatest = scores.index(max(scores))
    candidates = [(scores[0], b + d, c + g, h - f), (b + d, scores[1], f + h, c - g),
                  (c + g, f + h, scores[2], d - b), (h - f, c - g, d - b, scores[3])]
    q = candidates[greatest]
    scale = math.hypot(*q)
    if next(value for value in (q[3], *q[:3]) if value) < 0:
        scale = -scale
    return [value / scale for value in q]


def unit(values, label):
    if abs(math.hypot(*values) - 1) > 1e-4:
        raise ValueError(f"{label} must have unit length within 1e-4")


def invalid_constant(token):
    raise ValueError(f"non-JSON value {token}")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate key {key}")
        result[key] = value
    return result


def rows(path):
    """Yield the validated header followed by steps, without buffering the trace."""
    with path.open(encoding="utf-8") as stream:
        kind = "header"
        previous = None
        for line_no, line in enumerate(stream, 1):
            try:
                row = json.loads(line, parse_constant=invalid_constant, object_pairs_hook=unique_object)
                VALIDATOR.evolve(schema=SCHEMA["$defs"][kind]).validate(row)
                if kind == "header":
                    header = row
                    if row["cadence"] == "proxy-sparse" and row["source"] != "p3563-proxy":
                        raise ValueError("sparse cadence is reserved for P3563 proxy data")
                    kind = "step"
                else:
                    validate_step(header, previous, row)
                    previous = row
            except ValidationError as exc:
                raise ValueError(f"{path}:{line_no}: {exc.json_path}: {exc.message}") from exc
            except ValueError as exc:
                raise ValueError(f"{path}:{line_no}: {exc}") from exc
            yield row
        if previous is None:
            raise ValueError(f"{path}: header and at least one step required")


def validate_step(header, previous, row):
    dt_ms = 1 if f32_bits(row["dt"]) == f32_bits(0.001) else 2
    cadence = header["cadence"]
    if cadence == "fixed-2ms" and dt_ms != 2:
        raise ValueError("fixed-2ms traces require dt = 0.002 seconds")
    if cadence != "proxy-sparse" and row["sim_ms"] < dt_ms:
        raise ValueError("sim_ms is time at the end of the substep")
    if previous:
        elapsed = row["sim_ms"] - previous["sim_ms"]
        if elapsed <= 0 or row["step"] <= previous["step"] or row["frame"] < previous["frame"]:
            raise ValueError("step/sim_ms must increase and frame must not go backwards")
        if cadence != "proxy-sparse":
            if elapsed != dt_ms or row["step"] != previous["step"] + 1:
                raise ValueError("consecutive steps must advance sim_ms by dt")
            if previous["dt"] < 0.002 and row["frame"] == previous["frame"]:
                raise ValueError("1 ms remainder must end its vehicle frame")
            if row["was_grounded"] != previous["grounded"]:
                raise ValueError("was_grounded must equal the previous grounded sample")

    edge = (row["was_grounded"], row["grounded"], row["landing"])
    core = ("position", "velocity", "basis", "quaternion", "angular_velocity", "wheels", "input_bits")
    exit_only = header.get("capture_boundary") == "integration-exit"
    if exit_only:
        if (header["source"] != "gf3044-live" or row.get("x86") or row["grounded"] is None or
                any(row[key] is None for key in core[:-1])):
            raise ValueError("integration-exit requires observed pose/contact and no x86 checkpoints")
    elif header["source"] == "gf3044-live" and (None in edge or any(row[key] is None for key in core)):
        raise ValueError("same-build capture requires the complete vehicle observation")
    if edge != (None, None, None) and not (exit_only and previous is None and edge[0] is edge[2] is None):
        if None in edge or row["landing"] != (row["grounded"] and not row["was_grounded"]):
            raise ValueError("landing must be the rising edge (!was_grounded && grounded)")
    if row["quaternion"] is not None:
        unit(row["quaternion"], "vehicle quaternion")
    if row["support_normal"] is not None:
        unit(row["support_normal"], "normalized support_normal")
    if row["wheels"] is not None:
        for wheel in row["wheels"]:
            if ((not exit_only or wheel["support_height"] is not None) and
                    wheel["contact"] != (wheel["support_height"] is not None)) or wheel["compression"] < 0:
                raise ValueError("wheel hit requires support_height, and compression must be non-negative")
        if row["grounded"] != any(wheel["contact"] for wheel in row["wheels"]):
            raise ValueError("grounded must match the four-wheel probe result")
        if row["grounded"] != (row["support_normal"] is not None):
            raise ValueError("support_normal must be present exactly when a wheel makes contact")

    camera = row["camera"]
    if camera:
        unit(camera["quaternion"], "camera quaternion")
        if camera["fov"] <= 0:
            raise ValueError("camera fov must be positive")
        if not camera["updated"]:
            if not previous or not previous["camera"]:
                raise ValueError("held camera must follow an observed sample")
            for key in camera.keys() | previous["camera"].keys():
                if key != "updated" and camera.get(key) != previous["camera"].get(key):
                    raise ValueError("held camera differs from previous sample")
    replay = row.get("x86", {})
    if "camera" in replay and not (camera and camera["updated"] and "basis" in camera):
        raise ValueError("camera checkpoint needs a fresh observation and raw output basis")
    if "camera" in replay and header["source"] == "gf3044-live" and camera["writer_va"] != 0xA6CC20:
        raise ValueError("the camera checkpoint replays only the GF3044 ChaseCameraman writer")
    if "probe" in replay and replay["probe"]["prior_grounded"] != row["was_grounded"]:
        raise ValueError("probe prior_grounded must match was_grounded")
    if any(replay[key]["mass"] <= 0 for key in ("loads", "motion") if key in replay):
        raise ValueError("decoded mass must be positive")
    if "attitude" in replay and any(row[key] is None for key in core[:5]):
        raise ValueError("attitude checkpoint needs basis, pose and velocity observations")
    if "probe" in replay and row["wheels"] is None:
        raise ValueError("probe checkpoint needs all four wheel observations")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path)
    args = parser.parse_args()
    try:
        session = rows(args.trace)
        header = next(session)
        count = sum(1 for _ in session)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")
    print(f"{header['source']}: {count} validated steps ({header['cadence']})")


if __name__ == "__main__":
    main()
