#!/usr/bin/env python3
"""GF3044 rootBounds support-extent oracle.

Executes the original x86 slice at 0xA2E533-0xA2E59A from
/private/tmp/gf3044_dump.bin.  The slice reads a six-float bounds object at
[EBP-0x10], calls the original min() helper at 0x603520, and stores:

  +0x650 = min((max.x - min.x) * 0.5f, 0.98f)
  +0x654 = (max.y - min.y) * 0.5f

No other side effect is stubbed: the clamp helper is the original code.

Usage:
  python3 oracle.py states.json native.json
"""

import hashlib
import json
import struct
import sys

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UcError
from unicorn.x86_const import (
    UC_X86_REG_EBP,
    UC_X86_REG_EIP,
    UC_X86_REG_ESP,
)

DUMP = "/private/tmp/gf3044_dump.bin"
DUMP_SHA256 = "7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f"
IMAGE_BASE = 0x400000
IMAGE_SIZE = 0x1397000
FUNC = 0xA2E533
STOP = 0xA2E59A

STACK_BASE = 0x30000000
STACK_SIZE = 0x100000
OBJ_BASE = 0x03000000
OBJ_SIZE = 0x1000
BOUNDS_BASE = 0x03001000
BOUNDS_SIZE = 0x1000


def f32(value: float) -> float:
    return struct.unpack("<f", struct.pack("<f", float(value)))[0]


def load_image():
    with open(DUMP, "rb") as handle:
        data = handle.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != DUMP_SHA256:
        raise SystemExit(f"unexpected dump SHA-256: {digest}")
    if len(data) < IMAGE_SIZE:
        raise SystemExit(f"dump is only {len(data):#x} bytes, expected {IMAGE_SIZE:#x}")
    return data


def run_state(uc: Uc, state: dict):
    bounds = [float(value) for value in (*state["min"], *state["max"])]
    uc.mem_write(BOUNDS_BASE, struct.pack("<6f", *bounds))
    uc.mem_write(OBJ_BASE, bytes(OBJ_SIZE))

    ebp = STACK_BASE + 0x80000
    esp = STACK_BASE + 0x10000
    uc.mem_write(ebp - 0x10, struct.pack("<I", BOUNDS_BASE))
    uc.mem_write(ebp - 8, struct.pack("<I", OBJ_BASE))
    uc.reg_write(UC_X86_REG_EBP, ebp)
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_EIP, FUNC)
    uc.emu_start(FUNC, STOP, timeout=1_000_000, count=0)

    half_width = struct.unpack("<f", uc.mem_read(OBJ_BASE + 0x650, 4))[0]
    half_length = struct.unpack("<f", uc.mem_read(OBJ_BASE + 0x654, 4))[0]
    return half_width, half_length


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: oracle.py states.json native.json")
        return 1
    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        payload = json.load(handle)
    states = payload["states"]

    data = load_image()
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(IMAGE_BASE, IMAGE_SIZE)
    uc.mem_write(IMAGE_BASE, data[:IMAGE_SIZE])
    uc.mem_map(STACK_BASE, STACK_SIZE)
    uc.mem_map(OBJ_BASE, OBJ_SIZE)
    uc.mem_map(BOUNDS_BASE, BOUNDS_SIZE)

    results = []
    for index, state in enumerate(states):
        try:
            half_width, half_length = run_state(uc, state)
        except UcError as error:
            results.append({"name": state["name"], "error": f"unicorn {error}"})
            continue
        min_x = f32(state["min"][0])
        max_x = f32(state["max"][0])
        min_y = f32(state["min"][1])
        max_y = f32(state["max"][1])
        raw_width = f32(f32(max_x - min_x) * f32(0.5))
        expected_width = f32(0.98) if raw_width > f32(0.98) else raw_width
        expected_length = f32(f32(max_y - min_y) * f32(0.5))
        results.append(
            {
                "name": state["name"],
                "halfWidth": half_width,
                "halfLength": half_length,
                "expectedHalfWidth": expected_width,
                "expectedHalfLength": expected_length,
            }
        )

    with open(sys.argv[2], "w", encoding="utf-8") as handle:
        json.dump({"dumpSha256": DUMP_SHA256, "results": results}, handle, indent=1)
        handle.write("\n")
    print(f"ran {len(states)} states -> {sys.argv[2]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
