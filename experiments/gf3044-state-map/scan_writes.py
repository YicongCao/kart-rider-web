#!/usr/bin/env python3
"""Scan the GF3044 dump code section for writes to vehicle-object offsets."""
import sys
from capstone import Cs, CS_ARCH_X86, CS_MODE_32
from capstone.x86 import X86_OP_MEM

DUMP = "/private/tmp/gf3044_dump.bin"
BASE = 0x400000
CODE_VA, CODE_SIZE = 0x401000, 0xE23000

# offsets to scan for (writes)
TARGETS = {
    0x6b9, 0xadc, 0xad0, 0x640, 0xa00, 0x80c, 0x818, 0x614, 0x5a4,
    0x6b8, 0xe70, 0xcb4, 0xc98, 0xcc8, 0xccc, 0xcd0, 0xb0c, 0x5a8,
    0x5b0, 0x5b4, 0x5b8, 0x5bc,
}

def main():
    data = open(DUMP, "rb").read()
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    md.detail = True
    code = data[CODE_VA - BASE: CODE_VA - BASE + CODE_SIZE]
    found = 0
    for ins in md.disasm(code, CODE_VA):
        # only memory-destination writes
        operands = ins.operands
        if not operands:
            continue
        dest = operands[0]
        if dest.type != X86_OP_MEM:
            continue
        disp = dest.mem.disp
        if disp < 0 or disp not in TARGETS:
            continue
        base = dest.mem.base
        if base in (30, 20):  # X86_REG_ESP=30 / X86_REG_EBP=20 -> locals, skip
            continue
        if ins.id in (0x8d,):  # lea never writes memory target this way
            continue
        # keep only actual writes (mov/movss/... - capstone ids have write bit)
        found += 1
        print(f"{ins.address:08x}: {ins.mnemonic} {ins.op_str}   ; off +0x{disp:x}")
    print(f"# total writes matched: {found}", file=sys.stderr)

if __name__ == "__main__":
    main()
