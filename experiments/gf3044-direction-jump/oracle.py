"""Run the GF3044 DJ assignment and cooldown instructions in Unicorn."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import struct

from unicorn import Uc, UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32
from unicorn.x86_const import UC_X86_REG_EBP, UC_X86_REG_ECX, UC_X86_REG_ESP

ROOT = Path(__file__).resolve().parents[2]
DUMP_SHA256 = "7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f"
IMAGE_BASE = 0x400000
SCRATCH = 0x3000000
OBJECT = SCRATCH + 0x4000
FRAME = SCRATCH + 0x2000
ASSIGN = 0xA3B5BD
COOLDOWN = 0xA3B0E0


def read_floats(emulator, address, count):
    return list(struct.unpack(f"<{count}f", emulator.mem_read(address, count * 4)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dump", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    dump = args.dump.read_bytes()
    if sha256(dump).hexdigest() != DUMP_SHA256:
        parser.error("GF3044 dump digest differs")

    emulator = Uc(UC_ARCH_X86, UC_MODE_32)
    emulator.mem_map(IMAGE_BASE, (len(dump) + 4095) & ~4095)
    emulator.mem_write(IMAGE_BASE, dump)
    emulator.mem_map(SCRATCH, 0x8000)
    emulator.mem_write(0x67E070, bytes.fromhex("B8 01 00 00 00 C3"))
    for stop in (0xA3B150, 0xA3B73E):
        emulator.hook_add(UC_HOOK_CODE, lambda machine, *_: machine.emu_stop(), begin=stop, end=stop)

    ranges = json.loads((ROOT / "src/game/gf3044-direction-jump-ranges.json").read_text())
    surfaces = sorted({row[3] for track in ranges.values() for row in track})
    assignments = []
    for surface in surfaces:
        velocity = tuple(float(value) for value in surface[2:].split("/"))
        for scale in (False, True):
            emulator.reg_write(UC_X86_REG_EBP, FRAME)
            emulator.reg_write(UC_X86_REG_ESP, FRAME - 0x200)
            emulator.mem_write(FRAME - 0x28, struct.pack("<3f", *velocity))
            emulator.mem_write(FRAME - 0x11, b"\x01")
            emulator.mem_write(FRAME - 0x0C, struct.pack("<I", OBJECT))
            emulator.mem_write(FRAME - 5, b"\x01")
            emulator.mem_write(OBJECT + 0x630, bytes([scale]))
            emulator.mem_write(OBJECT + 0xC0, struct.pack("<3f", 27.0, -13.0, 2.5))
            emulator.mem_write(OBJECT + 0x1CC, struct.pack("<I", 1))
            emulator.emu_start(ASSIGN, 0xA30A07, count=500)
            assert struct.unpack("<I", emulator.mem_read(OBJECT + 0x1CC, 4))[0] == 6
            assert read_floats(emulator, OBJECT + 0xBE0, 1)[0] == struct.unpack("<f", struct.pack("<f", 0.1))[0]
            assignments.append({
                "surface": surface,
                "scale": scale,
                "native": list(velocity),
                "assigned": read_floats(emulator, OBJECT + 0xC0, 3),
                "cooldown": read_floats(emulator, OBJECT + 0x62C, 1)[0],
            })

    cooldowns = []
    for remaining in (0.0, 0.001, 0.002, 0.003, 0.05, 0.1, 0.3):
        for dt in (0.001, 0.002, 0.003, 0.3):
            emulator.reg_write(UC_X86_REG_ESP, FRAME)
            emulator.reg_write(UC_X86_REG_ECX, OBJECT)
            emulator.mem_write(FRAME, struct.pack("<If", 0, dt))
            emulator.mem_write(OBJECT + 0x62C, struct.pack("<f", remaining))
            emulator.emu_start(COOLDOWN, 0, count=500)
            cooldowns.append({
                "before": struct.unpack("<f", struct.pack("<f", remaining))[0],
                "dt": dt,
                "after": read_floats(emulator, OBJECT + 0x62C, 1)[0],
            })
    args.out.write_text(json.dumps({"assignments": assignments, "cooldowns": cooldowns},
                                   separators=(",", ":")) + "\n")
    print(f"{len(assignments)} assignment and {len(cooldowns)} cooldown cases from native x86")


if __name__ == "__main__":
    main()
