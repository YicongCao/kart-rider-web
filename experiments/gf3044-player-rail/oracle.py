"""Run GF3044 player rail stages and the separate AI multiplier tail."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import struct

from unicorn import Uc, UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32
from unicorn.x86_const import (
    UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP,
)

DIGEST = "7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f"
BASE = 0x400000
SCRATCH = 0x3000000
FRAME = SCRATCH + 0x2000
KART = SCRATCH + 0x4000
STOP = SCRATCH + 0x6000
COURSE = SCRATCH + 0x7000


def read(machine, address, fmt):
    return struct.unpack("<" + fmt, machine.mem_read(address, struct.calcsize("<" + fmt)))


def write(machine, address, fmt, *values):
    machine.mem_write(address, struct.pack("<" + fmt, *values))


def f32(value):
    return struct.unpack("<f", struct.pack("<f", value))[0]


def run(machine, start, stops, *stack):
    machine.reg_write(UC_X86_REG_ECX, KART)
    machine.reg_write(UC_X86_REG_EBP, FRAME)
    machine.reg_write(UC_X86_REG_ESP, FRAME - 0x200)
    write(machine, FRAME - 0x200, "I" * len(stack), *stack)
    handles = [machine.hook_add(UC_HOOK_CODE, lambda vm, *_: vm.emu_stop(), begin=pc, end=pc)
               for pc in stops]
    try:
        machine.emu_start(start, 0, count=2000)
        reached = machine.reg_read(UC_X86_REG_EIP)
        assert reached in stops, hex(reached)
        return reached
    finally:
        for handle in handles:
            machine.hook_del(handle)


def player_projection_cases(machine):
    fixture = {}
    calls = []

    def project(vm, *_):
        esp = vm.reg_read(UC_X86_REG_ESP)
        kart, ahead, point, tangent, normal, _properties, lane = read(vm, esp + 4, "IfIIIII")
        assert (kart, ahead, point, lane) == (KART, 1.0, KART + 0xB6C, 0)
        write(vm, point, "3f", *fixture["projected"])
        write(vm, tangent, "3f", *fixture["tangent"])
        write(vm, normal, "3f", *fixture["normal"])
        calls.append("project")

    def refresh(vm, *_):
        assert vm.reg_read(UC_X86_REG_ECX) == COURSE
        assert read(vm, vm.reg_read(UC_X86_REG_ESP) + 4, "I") == (KART,)
        calls.append("refresh")

    def property_lookup(vm, *_):
        assert read(vm, vm.reg_read(UC_X86_REG_ESP) + 4, "II") == (0x1022960, 0)
        vm.reg_write(UC_X86_REG_EAX, 0 if fixture["rail"] else 0xFFFFFFFF)
        calls.append("rail")

    for address, hook in ((0x95AF10, refresh), (0x958EF0, project), (0x5D61C0, property_lookup)):
        machine.hook_add(UC_HOOK_CODE, hook, begin=address, end=address)

    base = dict(rail=True, position=[0, 0, 0], projected=[1, 0, 0], tangent=[1, 0, 0],
                normal=[0, 1, 0], basis=list(range(1, 10)), elapsed=0.125, dt=0.002,
                mode=2, flag=0, exit_timer=0.046875)
    variations = {
        "forward": {},
        "reverse": dict(projected=[-1, 0, 0]),
        "perpendicular": dict(projected=[0, 0, 1]),
        "coincident": dict(projected=[0, 0, 0]),
        "short-below": dict(projected=[0.29999998, 0, 0]),
        "short-equal": dict(projected=[0.3, 0, 0]),
        "short-above": dict(projected=[0.30000004, 0, 0]),
        "angled": dict(position=[4, 2, 1], projected=[5, 3, 0], tangent=[0.6, 0.0, -0.8]),
        "grade": dict(projected=[0.8, 0.6, 0], tangent=[0.8, 0.6, 0], normal=[-0.6, 0.8, 0]),
        "strict-time-equal": dict(projected=[-1, 0, 0], elapsed=0.375, dt=0.125),
        "strict-time-over": dict(projected=[-1, 0, 0], elapsed=0.5),
        "success-preserves-flag": dict(flag=1),
        "reverse-preserves-flag": dict(projected=[-1, 0, 0], flag=1),
        "untagged-exit": dict(rail=False, elapsed=0.5),
        "untagged-exit-mode-3": dict(rail=False, mode=3),
    }
    rows = []
    for name, variation in variations.items():
        fixture.update(base | variation)
        machine.mem_write(KART, bytes(0x1000))
        write(machine, KART + 0x90, "3f", *fixture["position"])
        write(machine, KART + 0xB78, "9f", *fixture["basis"])
        write(machine, KART + 0xBE0, "f", fixture["exit_timer"])
        write(machine, KART + 0xBE4, "f", fixture["elapsed"])
        write(machine, KART + 0x1CC, "I", fixture["mode"])
        write(machine, KART + 0x5F8, "B", fixture["flag"])
        calls.clear()
        dt = struct.unpack("<I", struct.pack("<f", fixture["dt"]))[0]
        run(machine, 0xA3E680, (STOP,), STOP, dt)
        assert calls == ["refresh", "project", "rail"]
        rows.append({"case": name, "input": dict(fixture), "out": {
            "accepted": machine.reg_read(UC_X86_REG_EAX) & 0xFF,
            "elapsed": read(machine, KART + 0xBE4, "f")[0],
            "flag": read(machine, KART + 0x5F8, "B")[0],
            "mode": read(machine, KART + 0x1CC, "I")[0],
            "exit_timer": read(machine, KART + 0xBE0, "f")[0],
            "basis": list(read(machine, KART + 0xB78, "9f")),
        }})
    return rows, fixture


def pending_cases(machine):
    rows = []
    for name, mode, speed in (
        ("stationary", 0, 0), ("slow", 0, 10), ("near-threshold", 1, 27),
        ("above-threshold", 0, 30), ("already-in-mode-2", 2, 5), ("already-in-mode-3", 3, 5),
    ):
        machine.mem_write(KART, bytes(0x1000))
        write(machine, KART + 0xA70, "f", speed)
        write(machine, KART + 0x1CC, "I", mode)
        write(machine, KART + 0xBD0, "2f", 0.125, 0.25)
        write(machine, KART + 0xBE4, "f", 0.375)
        run(machine, 0xA30810, (STOP,), STOP)
        rows.append({"case": name, "input": {
            "mode": mode, "speed": speed, "timers": [0.125, 0.25, 0.375],
        }, "mode": read(machine, KART + 0x1CC, "I")[0], "timers": [
            *read(machine, KART + 0xBD0, "2f"), *read(machine, KART + 0xBE4, "f"),
        ]})
    return rows


def entry_cases(machine):
    cases = [
        ("near", [0, 0, 0], [0.25, 0, 0], 0.5),
        ("distance-equal", [0, 0, 0], [0.5, 0, 0], 0.5),
        ("distance-over", [0, 0, 0], [0.50000006, 0, 0], 0.5),
        ("height-equal", [0, 0, 1], [0, 0, 2], 2),
        ("height-under", [0, 0, 1], [0, 0, 1.9999999], 2),
        ("height-over", [0, 0, 1], [0, 0, 2.0000002], 2),
        ("projected-below", [0, 0, 1], [0, 0, 0.75], 0.5),
    ]
    rows = []
    for name, position, projected, limit in cases:
        write(machine, FRAME - 4, "I", KART)
        write(machine, FRAME - 0x20, "3f", *projected)
        write(machine, KART + 0x90, "3f", *position)
        write(machine, KART + 0x628, "f", limit)
        reached = run(machine, 0xA364A1, (0xA364F7, 0xA3659C))
        rows.append({"case": name, "input": {
            "position": position, "projected": projected, "limit": limit,
        }, "accepted": int(reached == 0xA364F7)})
    return rows


def clamp_cases(machine):
    rows = []
    minimum = f32(300 / f32(3.6))
    maximum = f32(350 / f32(3.6))
    for name, velocity, direction in (
        ("still", [0, 0, 0], [1, 0, 0]),
        ("slow", [40, 0, 0], [1, 0, 0]),
        ("min-equal", [minimum, 0, 0], [1, 0, 0]),
        ("turn", [0, 0, 90], [0.6, 0, 0.8]),
        ("reverse-within", [-90, 0, 0], [1, 0, 0]),
        ("max-equal", [maximum, 0, 0], [1, 0, 0]),
        ("fast", [120, 0, 0], [1, 0, 0]),
    ):
        write(machine, FRAME - 4, "I", KART)
        write(machine, FRAME - 0x10, "3f", *direction)
        write(machine, KART + 0xC0, "3f", *velocity)
        write(machine, KART + 0xB58, "2f", minimum, maximum)
        run(machine, 0xA37B22, (0xA37C4F,))
        rows.append({"case": name, "input": {
            "velocity": velocity, "direction": direction, "bounds": [minimum, maximum],
        }, "velocity": list(read(machine, KART + 0xC0, "3f"))})
    return rows


def ai_cases(machine, fixture):
    rows = []
    for rail, milliseconds, multiplier in (
        (True, 0, 1), (True, 1200, 1.5), (False, 1200, 2), (False, 0, 2),
        (False, 0, 1), (False, 1, 1.5),
    ):
        fixture["rail"] = rail
        write(machine, FRAME - 4, "I", KART)
        write(machine, KART + 0x628, "f", multiplier)
        write(machine, KART + 0x65C, "I", milliseconds)
        run(machine, 0x9525C3, (0x952623,))
        rows.append({"rail": rail, "milliseconds": milliseconds, "before": multiplier,
                     "after": read(machine, KART + 0x628, "f")[0]})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dump", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    image = args.dump.read_bytes()
    if sha256(image).hexdigest() != DIGEST:
        parser.error("GF3044 dump digest differs")
    machine = Uc(UC_ARCH_X86, UC_MODE_32)
    machine.mem_map(BASE, (len(image) + 4095) & ~4095)
    machine.mem_write(BASE, image)
    machine.mem_map(SCRATCH, 0x8000)
    for address in (0x4DD980, 0x4DDE00):
        machine.mem_write(address, b"\xc3")
    for address, pop_bytes in ((0x95AF10, 4), (0x958EF0, 28), (0x5D61C0, 8),
                               (0xA436C0, 4), (0xF18D50, 4)):
        machine.mem_write(address, struct.pack("<BH", 0xC2, pop_bytes))
    machine.mem_write(0x4DE400, struct.pack("<BIB", 0xB8, COURSE, 0xC3))
    projection, fixture = player_projection_cases(machine)
    result = {"dumpSha256": DIGEST, "pending": pending_cases(machine), "entry": entry_cases(machine),
              "projection": projection, "clamp": clamp_cases(machine), "ai": ai_cases(machine, fixture)}
    sections = [f'  "dumpSha256": "{DIGEST}"']
    for stage, cases in result.items():
        if isinstance(cases, list):
            rows = ",\n".join(f"    {json.dumps(case, separators=(',', ':'))}" for case in cases)
            sections.append(f'  "{stage}": [\n{rows}\n  ]')
    args.output.write_text("{\n" + ",\n".join(sections) + "\n}\n")
    print(", ".join(f"{len(cases)} {stage}" for stage, cases in result.items() if isinstance(cases, list)))


if __name__ == "__main__":
    main()
