#!/usr/bin/env python3
"""Replay bounded GF3044 x86 checkpoints and report f32 word comparisons per JSONL step."""

import argparse
import hashlib
import json
import math
import runpy
import struct
from pathlib import Path

from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP

from trace import basis_quaternion, f32_bits, rows

CAMERA = runpy.run_path(str(Path(__file__).resolve().parents[1] / "gf3044-camera/oracle.py"))
DUMP_SHA256 = "7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f"
KART = 0x31000000
SCRATCH = KART + 0x2000
STOP = SCRATCH + 0x100
FP_RETURN = SCRATCH + 0x200


def normalized(vector):
    length = math.hypot(*vector)
    if length == 0:
        raise ValueError("native support normal has zero length")
    return [value / length for value in vector]


class NativeVehicle:
    def __init__(self, native_camera):
        # Reuse the pinned image, stack and CRT sqrt hook from the camera oracle.
        self.uc = native_camera.uc
        self.uc.mem_map(KART, 0x3000)
        self.uc.mem_write(FP_RETURN, b"\xd9\x05" + struct.pack("<I", SCRATCH) + b"\xc3")  # fld [scratch]; ret
        self.hook(0x6684C0, self.decoded_float)
        self.hook(0x969720, self.scene_hit)

    def hook(self, address, callback):
        self.uc.hook_add(UC_HOOK_CODE, callback, begin=address, end=address)

    def read(self, offset, size):
        return list(struct.unpack(f"<{size}f", self.uc.mem_read(KART + offset, size * 4)))

    def write(self, offset, *values):
        self.uc.mem_write(KART + offset, struct.pack(f"<{len(values)}f", *values))

    def flags(self, offset, *values):
        self.uc.mem_write(KART + offset, bytes(values))

    def word(self, offset, value):
        self.uc.mem_write(KART + offset, struct.pack("<I", value))

    def reset(self):
        self.uc.mem_write(KART, bytes(0x2000))
        self.decoded = {}

    def decoded_float(self, uc, address, size, data):
        offset = uc.reg_read(UC_X86_REG_ECX) - KART
        if offset not in self.decoded:
            raise ValueError(f"unexpected decoded scalar +0x{offset:x}")
        uc.mem_write(SCRATCH, struct.pack("<f", self.decoded[offset]))
        uc.reg_write(UC_X86_REG_EIP, FP_RETURN)

    def scene_hit(self, uc, address, size, data):
        if not self.hits:
            raise ValueError("unexpected additional wheel probe")
        hit = self.hits.pop(0)
        esp = uc.reg_read(UC_X86_REG_ESP)
        caller, out = struct.unpack("<2I", uc.mem_read(esp, 8))
        if hit:
            uc.mem_write(out, struct.pack("<6f", *hit["point"], *hit["normal"]))
        uc.reg_write(UC_X86_REG_EAX, hit["kind"] if hit else 0)
        uc.reg_write(UC_X86_REG_ESP, esp + 20)  # thiscall: four stack arguments
        uc.reg_write(UC_X86_REG_EIP, caller)

    def call(self, address, fmt="", *args):
        esp = CAMERA["STACK"] + 0x80000
        self.uc.mem_write(esp, struct.pack("<I" + fmt, STOP, *args))
        self.uc.reg_write(UC_X86_REG_ECX, KART)
        self.uc.reg_write(UC_X86_REG_ESP, esp)
        self.uc.reg_write(UC_X86_REG_EBP, 0)
        self.uc.emu_start(address, STOP, timeout=1_000_000, count=200_000)
        if self.uc.reg_read(UC_X86_REG_EIP) != STOP:
            raise ValueError(f"0x{address:x} did not return within replay limits")
        return self.uc.reg_read(UC_X86_REG_EAX) & 0xff

    def model_basis(self, basis):
        self.write(0x9c, *basis)
        self.write(0xa38, *basis[0::3])
        self.write(0xa44, *basis[2::3])
        self.write(0xa50, *[-value for value in basis[1::3]])

    def probe(self, inputs, dt):
        self.reset()
        self.model_basis(inputs["basis"])
        self.write(0x90, *inputs["position"])
        self.write(0x218, *inputs["scale"])
        self.write(0x20c, *inputs["model_scale"])
        self.write(0x650, *inputs["half_extents"])
        self.write(0x974, *(value for pair in inputs["wheel_signs"] for value in pair))
        self.write(0x9d4, *inputs["prior_compression"])
        self.flags(0x188, inputs["prior_grounded"])
        self.flags(0xdb0, inputs["alternate_scene"])
        self.decoded = {0x9f4: inputs["rest_height"], 0x4d8: inputs["probe_scale"]}
        self.hits = list(inputs["hits"])
        grounded = bool(self.call(0xA37420, "fI", dt, inputs["special_mode"]))
        if self.hits:
            raise ValueError("native probe did not visit all four wheels")
        contacts = [bool(flag) for flag in self.uc.mem_read(KART + 0x9c4, 4)]
        return {"grounded": grounded, "landing": grounded and not inputs["prior_grounded"],
                "contact": contacts, "compression": self.read(0x9d4, 4), "delta": self.read(0x9e4, 4),
                "support_normal": normalized(self.read(0x9c8, 3)) if grounded else None,
                "raw_normal": self.read(0x9c8, 3)}

    def loads(self, inputs, dt):
        self.decoded[0x644] = inputs["mass"]
        self.write(0x794, inputs["spring"], inputs["bump_damping"], inputs["rebound_damping"])
        self.write(0x5ec, *inputs["gravity"])
        self.write(0x5fc, *inputs["force"], *inputs["torque"])
        self.call(0xA38550, "f", dt)
        return {"force": self.read(0x5fc, 3), "torque": self.read(0x608, 3)}

    def motion(self, inputs, dt):
        self.reset()
        self.decoded[0x644] = inputs["mass"]
        self.write(0xc0, *inputs["velocity"], *inputs["angular_velocity"])
        self.write(0x5fc, *inputs["force"], *inputs["torque"])
        self.write(0xb2c, *inputs["extra_force"])
        self.write(0x944, *inputs["inertia"])
        self.call(0xA3BF10, "f", dt)
        return {"velocity": self.read(0xc0, 3), "angular_velocity": self.read(0xcc, 3)}

    def attitude(self, inputs, dt):
        self.reset()
        state = inputs["state"]
        self.write(0x9c, *state["basis"])
        self.write(0xa38, *inputs["cached_right"])
        self.write(0x90, *state["position"])
        self.write(0xc0, *state["velocity"], *state["angular_velocity"])
        self.write(0x20c, *inputs["model_scale"])
        self.write(0x9c8, *inputs["probe_normal"])
        self.word(0x1cc, inputs["vehicle_mode"])
        self.word(0x1d0, inputs["surface_mode"])
        self.flags(0x63c, inputs["pending_surface"])
        self.flags(0xaf0, inputs["jump_flag"])
        self.decoded[0xac4] = inputs["surface_timer"]
        self.call(0xA3E2B0, "f", dt)
        basis = self.read(0x9c, 9)
        return {"position": self.read(0x90, 3), "basis": basis, "quaternion": basis_quaternion(basis),
                "velocity": self.read(0xc0, 3), "angular_velocity": self.read(0xcc, 3)}


def camera_step(camera, inputs):
    before = inputs["before"]
    if before is not None:
        camera.uc.mem_write(CAMERA["THIS"] + 0x80, struct.pack("<I", before["elapsed_ms"]))
        state = [before["filtered_speed"], *before["orientation_wxyz"], *before["position"],
                 before["fov"], before["lead_timer"]]
        camera.uc.mem_write(CAMERA["THIS"] + 0x90, struct.pack("<I10f", before["initialized"], *state))
    a, b, c = inputs["wide_fov"]
    sample = camera.step({"input": {
        "timeNowMs": inputs["now_ms"], "dtScalar": inputs["dt_scalar"],
        "targetPosition": dict(zip("xyz", inputs["target_position"])),
        "targetBasis": inputs["target_basis"],
        "targetVelocity": dict(zip("xyz", inputs["target_velocity"])),
        "targetScale": inputs["target_scale"], "wideFovA": a, "wideFovB": b, "wideFovC": c,
    }})
    if camera.uc.reg_read(UC_X86_REG_EIP) != CAMERA["SENTINEL"] or not sample["state"]["initialized"]:
        raise ValueError("native camera did not return a valid observation")
    return {"position": sample["position"], "fov": sample["fov"], "basis": sample["rotation"],
            "quaternion": basis_quaternion(sample["rotation"])}


def ordered_bits(word):
    # Keep signed zero words distinct and adjacent.
    return (~word & 0xffffffff) if word & 0x80000000 else word | 0x80000000


def compare(got, expected):
    samples = {}
    for key, want in expected.items():
        actual = got[key]
        if isinstance(want, list) and isinstance(actual, list):
            indices = range(len(want))
            vector = compare(dict(zip(indices, actual, strict=True)), dict(enumerate(want)))
            samples.update({f"{key}[{index}]": sample for index, sample in vector.items()})
            continue
        ulp = None
        exact = want == actual
        if type(want) in (int, float) and type(actual) in (int, float):
            a, b = f32_bits(actual), f32_bits(want)
            exact = a == b
            ulp = abs(ordered_bits(a) - ordered_bits(b))
        samples[key] = {"expected": want, "actual": actual, "exact": exact, "ulp": ulp}
    return samples


def checkpoints(row, vehicle, camera):
    replay = row.get("x86", {})
    if probe := replay.get("probe"):
        got = vehicle.probe(probe, row["dt"])
        expected = {key: row[key] for key in ("grounded", "landing", "support_normal")}
        expected.update(contact=[wheel["contact"] for wheel in row["wheels"]],
                        compression=[wheel["compression"] for wheel in row["wheels"]],
                        delta=probe["expected_delta"], raw_normal=probe["expected_normal"])
        yield "probe", compare(got, expected)
    if loads := replay.get("loads"):
        got = vehicle.loads(loads, row["dt"])
        yield "loads", compare(got, {key: loads[f"expected_{key}"] for key in got})
    if motion := replay.get("motion"):
        got = vehicle.motion(motion, row["dt"])
        yield "motion", compare(got, {key: motion[f"expected_{key}"] for key in got})
    if attitude := replay.get("attitude"):
        got = vehicle.attitude(attitude, row["dt"])
        yield "attitude", compare(got, {key: row[key] for key in got if key != "quaternion"})
        yield "attitude_derived", compare(got, {"quaternion": row["quaternion"]})
    if camera_input := replay.get("camera"):
        got = camera_step(camera, camera_input)
        yield "camera", compare(got, {key: row["camera"][key] for key in got if key != "quaternion"})
        yield "camera_derived", compare(got, {"quaternion": row["camera"]["quaternion"]})


def run(trace, dump_path, output, summary_path):
    dump = dump_path.read_bytes()
    digest = hashlib.sha256(dump).hexdigest()
    if digest != DUMP_SHA256:
        raise ValueError(f"unsupported GF3044 dump SHA-256 {digest}")
    session = rows(trace)
    header = next(session)
    camera = CAMERA["NativeCamera"](dump, 0x400000)
    vehicle = NativeVehicle(camera)
    totals = {}
    count = 0
    with output.open("w", encoding="utf-8") as stream:
        for row in session:
            result = {"step": row["step"], "sim_ms": row["sim_ms"], "stages": {}}
            count += 1
            try:
                for stage, samples in checkpoints(row, vehicle, camera):
                    result["stages"][stage] = samples
                    stats = totals.setdefault(stage, {"steps": 0, "exact": 0, "fields": 0, "f32_fields": 0, "f32_exact": 0, "max_ulp": None,
                                                       "first_difference": None})
                    stats["steps"] += 1
                    for field, sample in samples.items():
                        stats["fields"] += 1
                        stats["exact"] += sample["exact"]
                        if sample["ulp"] is not None:
                            stats["f32_fields"] += 1
                            stats["f32_exact"] += sample["exact"]
                            stats["max_ulp"] = max(stats["max_ulp"] or 0, sample["ulp"])
                        if not sample["exact"] and stats["first_difference"] is None:
                            stats["first_difference"] = {"step": row["step"], "field": field, **sample}
            except (UcError, ValueError, ArithmeticError, struct.error) as exc:
                eip = camera.uc.reg_read(UC_X86_REG_EIP)
                raise ValueError(f"step {row['step']}, EIP 0x{eip:x}: {exc}") from exc
            stream.write(json.dumps(result, allow_nan=False) + "\n")
    summary = {"header": header, "trace_sha256": hashlib.sha256(trace.read_bytes()).hexdigest(),
               "dump_sha256": digest, "steps": count, "stages": totals}
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    primary = [stats for stage, stats in totals.items() if not stage.endswith("_derived")]
    if not primary:
        raise ValueError("trace contains no replay checkpoints")
    return 2 if any(stats["exact"] != stats["fields"] for stats in primary) else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path)
    parser.add_argument("--dump", type=Path, default=Path("/private/tmp/gf3044_dump.bin"))
    parser.add_argument("--output", type=Path, required=True, help="per-step JSONL report")
    parser.add_argument("--summary", type=Path, required=True)
    args = parser.parse_args()
    if len({path.resolve() for path in (args.trace, args.dump, args.output, args.summary)}) != 4:
        parser.error("trace, dump, output and summary must be distinct")
    try:
        return run(args.trace, args.dump, args.output, args.summary)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    raise SystemExit(main())
