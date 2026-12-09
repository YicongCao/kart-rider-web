#!/usr/bin/env python3
"""Targeted scan: find instructions in the code section whose memory operand
carries one of the target displacements. Robust against linear-sweep drift."""
import struct, sys
from capstone import Cs, CS_ARCH_X86, CS_MODE_32
from capstone.x86 import X86_OP_MEM

DUMP = "/private/tmp/gf3044_dump.bin"
BASE = 0x400000
CODE_VA, CODE_SIZE = 0x401000, 0xE23000

TARGETS = {
    0x6b9, 0xadc, 0xad0, 0x640, 0xa00, 0x80c, 0x818, 0x614, 0x5a4,
    0x6b8, 0xe70, 0xcb4, 0xc98, 0xcc8, 0xccc, 0xcd0, 0xb0c, 0xad0,
}

def main():
    data = open(DUMP, "rb").read()
    code = data[CODE_VA - BASE: CODE_VA - BASE + CODE_SIZE]
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    md.detail = True
    hits = {}
    for disp in TARGETS:
        pat = struct.pack("<i", disp)
        start = 0
        while True:
            i = code.find(pat, start)
            if i < 0:
                break
            start = i + 1
            # try instruction starts within 10 bytes before the disp field
            for s in range(max(0, i - 10), i):
                ins = next(md.disasm(code[s:s+12], CODE_VA + s), None)
                if ins is None:
                    continue
                for op in ins.operands:
                    if op.type == X86_OP_MEM and op.mem.disp == disp:
                        base = op.mem.base
                        tag = "esp/ebp-local"
                        if base not in (30, 20):
                            tag = "obj"
                        hits.setdefault(ins.address, []).append(
                            (ins.mnemonic, ins.op_str, disp, tag))
                        break
    for addr in sorted(hits):
        for mn, ops, disp, tag in hits[addr]:
            print(f"{addr:08x}: {mn} {ops}   ; +0x{disp:x} [{tag}]")
    print(f"# hits: {len(hits)}", file=sys.stderr)

if __name__ == "__main__":
    main()
