#!/usr/bin/env python3
"""Run the GF3044 ChaseCameraman update (0xA6CC20) under Unicorn.

The native function is executed from the unencrypted code section of the
GF3044 dump. Only scene/manager calls are replaced:
  * 0xA66EB0 effect update: skipped; host supplies this+0x10 (dt)
  * 0xA6A1F0 target-list lookup: returns a synthetic target object
  * 0x67DFE0/0x67E070/0xA29F90 wide-FOV predicates: host booleans
  * 0x4DDED0 smart-pointer destructor: skipped
  * CRT sqrt/sin/cos: host libm

Everything else runs as native x86. The target object is laid out with
position +0x90, row-major basis +0x9C, velocity +0xC0, and the native
target+0x218.z height/distance scale.
"""

from __future__ import annotations

import hashlib
import json
import math
import struct
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE
from unicorn.x86_const import (
    UC_X86_REG_EAX,
    UC_X86_REG_ECX,
    UC_X86_REG_EIP,
    UC_X86_REG_ESP,
    UC_X86_REG_XMM0,
)

ROOT = Path(__file__).resolve().parents[2]
DUMP = Path("/private/tmp/gf3044_dump.bin")
SCENARIOS = ROOT / "experiments/gf3044-camera/scenarios.json"
OUTPUT = ROOT / "experiments/gf3044-camera/native-trace.json"
BASE = 0x400000
THIS = 0x21000000
TARGET = 0x21001000
OUT = 0x21002000
STACK = 0x20000000
SENTINEL = 0x30000000


def u32(uc: Uc, address: int) -> int:
    return struct.unpack("<I", uc.mem_read(address, 4))[0]


def f32(uc: Uc, address: int) -> float:
    return struct.unpack("<f", uc.mem_read(address, 4))[0]


def w32(uc: Uc, address: int, value: int) -> None:
    uc.mem_write(address, struct.pack("<I", value & 0xFFFFFFFF))


def wf(uc: Uc, address: int, value: float) -> None:
    uc.mem_write(address, struct.pack("<f", value))


def vec(uc: Uc, address: int) -> list[float]:
    return list(struct.unpack("<3f", uc.mem_read(address, 12)))


def mat(uc: Uc, address: int) -> list[float]:
    return list(struct.unpack("<9f", uc.mem_read(address, 36)))


class NativeCamera:
    def __init__(self, dump: bytes, code_base: int) -> None:
        self.uc = Uc(UC_ARCH_X86, UC_MODE_32)
        self.code_base = code_base
        uc = self.uc
        uc.mem_map(code_base, (len(dump) + 0xFFF) & ~0xFFF)
        uc.mem_write(code_base, dump)
        uc.mem_map(STACK, 0x100000)
        uc.mem_map(THIS, 0x1000)
        uc.mem_map(TARGET, 0x1000)
        uc.mem_map(OUT, 0x1000)
        uc.mem_map(SENTINEL, 0x1000)
        uc.mem_write(SENTINEL, b"\xcc" * 0x1000)
        uc.reg_write(UC_X86_REG_ESP, STACK + 0x100000 - 0x1000)
        uc.mem_write(THIS, b"\0" * 0x1000)
        self.wide = (False, False, False)
        self._install_hooks()

    def _return(self) -> int:
        uc = self.uc
        esp = uc.reg_read(UC_X86_REG_ESP)
        target = u32(uc, esp)
        uc.reg_write(UC_X86_REG_ESP, esp + 4)
        uc.reg_write(UC_X86_REG_EIP, target)
        return esp

    def _skip(self, uc: Uc, address: int, size: int, user_data) -> None:
        self._return()

    def _target(self, uc: Uc, address: int, size: int, user_data) -> None:
        esp = uc.reg_read(UC_X86_REG_ESP)
        target = u32(uc, esp)
        out_slot = u32(uc, esp + 4)
        w32(uc, out_slot, TARGET)
        uc.reg_write(UC_X86_REG_ESP, esp + 8)
        uc.reg_write(UC_X86_REG_EIP, target)

    def _predicate(self, which: int):
        def hook(uc: Uc, address: int, size: int, user_data) -> None:
            esp = uc.reg_read(UC_X86_REG_ESP)
            target = u32(uc, esp)
            uc.reg_write(UC_X86_REG_EAX, 1 if self.wide[which] else 0)
            uc.reg_write(UC_X86_REG_ESP, esp + 4)
            uc.reg_write(UC_X86_REG_EIP, target)

        return hook

    def _double(self, function):
        def hook(uc: Uc, address: int, size: int, user_data) -> None:
            esp = uc.reg_read(UC_X86_REG_ESP)
            target = u32(uc, esp)
            raw = uc.reg_read(UC_X86_REG_XMM0).to_bytes(16, "little")
            value = struct.unpack("<d", raw[:8])[0]
            result = struct.pack("<d", function(value)) + b"\0" * 8
            uc.reg_write(UC_X86_REG_XMM0, int.from_bytes(result, "little"))
            uc.reg_write(UC_X86_REG_ESP, esp + 4)
            uc.reg_write(UC_X86_REG_EIP, target)

        return hook

    def _install_hooks(self) -> None:
        uc = self.uc
        for address in (0xA66EB0, 0x4DDED0):
            uc.hook_add(UC_HOOK_CODE, self._skip, begin=address, end=address)
        uc.hook_add(UC_HOOK_CODE, self._target, begin=0xA6A1F0, end=0xA6A1F0)
        for address, which in ((0x67DFE0, 0), (0x67E070, 1), (0xA29F90, 2)):
            uc.hook_add(
                UC_HOOK_CODE,
                self._predicate(which),
                begin=address,
                end=address,
            )
        for address, function in (
            (0xFAF770, math.sqrt),
            (0xFAFA40, math.cos),
            (0xFAF870, math.sin),
        ):
            uc.hook_add(
                UC_HOOK_CODE,
                self._double(function),
                begin=address,
                end=address,
            )

    def step(self, frame: dict) -> dict:
        uc = self.uc
        input_data = frame["input"]
        if input_data.get("reset"):
            w32(uc, THIS + 0x90, 0)
        wf(uc, THIS + 0x10, input_data.get("dtScalar", 0.0))
        uc.mem_write(TARGET, b"\0" * 0x1000)
        for index, value in enumerate(
            input_data["targetPosition"][axis] for axis in ("x", "y", "z")
        ):
            wf(uc, TARGET + 0x90 + index * 4, value)
        for index, value in enumerate(input_data["targetBasis"]):
            wf(uc, TARGET + 0x9C + index * 4, value)
        for index, value in enumerate(
            input_data["targetVelocity"][axis] for axis in ("x", "y", "z")
        ):
            wf(uc, TARGET + 0xC0 + index * 4, value)
        wf(uc, TARGET + 0x220, input_data["targetScale"])
        self.wide = (
            bool(input_data.get("wideFovA")),
            bool(input_data.get("wideFovB")),
            bool(input_data.get("wideFovC")),
        )

        esp = uc.reg_read(UC_X86_REG_ESP)
        for value in reversed((input_data["timeNowMs"], OUT, OUT + 0x40, OUT + 0x80)):
            esp -= 4
            w32(uc, esp, value)
        esp -= 4
        w32(uc, esp, SENTINEL)
        uc.reg_write(UC_X86_REG_ESP, esp)
        uc.reg_write(UC_X86_REG_ECX, THIS)
        uc.emu_start(0xA6CC20, SENTINEL, count=4_000_000)
        return {
            "position": vec(uc, OUT),
            "rotation": mat(uc, OUT + 0x40),
            "fov": f32(uc, OUT + 0x80),
            "state": {
                "initialized": u32(uc, THIS + 0x90),
                "filteredSpeed": f32(uc, THIS + 0x94),
                "orientation": list(struct.unpack("<4f", uc.mem_read(THIS + 0x98, 16))),
                "position": vec(uc, THIS + 0xA8),
                "fov": f32(uc, THIS + 0xB4),
                "leadTimer": f32(uc, THIS + 0xB8),
                "elapsedMs": u32(uc, THIS + 0x80),
            },
        }


def main() -> int:
    if not DUMP.exists():
        print(f"missing GF3044 dump: {DUMP}", file=sys.stderr)
        return 1
    dump = DUMP.read_bytes()
    digest = hashlib.sha256(dump).hexdigest()
    expected = "7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f"
    if digest != expected:
        print(f"dump SHA-256 {digest} != {expected}", file=sys.stderr)
        return 1
    scenarios = json.loads(SCENARIOS.read_text())
    output = {
        "provenance": {
            "dump": str(DUMP),
            "dumpSha256": digest,
            "codeBase": hex(BASE),
            "updateAddress": "0xa6cc20",
            "updateRange": "0xa6cc20..0xa6d690",
            "hooks": [
                "0xa66eb0 skipped (host dt)",
                "0xa6a1f0 synthetic target",
                "0x67dfe0/0x67e070/0xa29f90 host predicates",
                "0x4dded0 skipped",
                "0xfaf770 sqrt / 0xfafa40 cos / 0xfaf870 sin host libm",
            ],
        },
        "scenarios": [],
    }
    for scenario in scenarios:
        native = NativeCamera(dump, BASE)
        frames = []
        for frame in scenario["frames"]:
            result = native.step(frame)
            frames.append({**result, "input": frame["input"]})
        output["scenarios"].append({"name": scenario["name"], "frames": frames})
        print(f"{scenario['name']}: {len(frames)} native frames")
    OUTPUT.write_text(json.dumps(output, indent=2) + "\n")
    print(f"wrote {OUTPUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
