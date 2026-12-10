#!/usr/bin/env python3
"""GF3044 read-only dump helpers (xref / disasm window / float constants).

Reproduces the evidence in docs/gf3044-wasm-expansion-candidates.md.
Requires: pip install capstone
Default dump: /private/tmp/gf3044_dump.bin (flat RVA, image base 0x400000)
"""
import struct
import sys

from capstone import Cs

DUMP = "/private/tmp/gf3044_dump.bin"
BASE = 0x400000


def read():
    with open(DUMP, "rb") as fh:
        return fh.read()


def xrefs(data, va):
    needle = struct.pack("<I", va)
    hits = []
    pos = 0
    while True:
        pos = data.find(needle, pos)
        if pos < 0:
            return hits
        hits.append(BASE + pos)
        pos += 1


def window(data, va, count=8, before=24):
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    start = va - before
    for insn in md.disasm(data[start - BASE:va - BASE + 24], start, count=count):
        mark = " <<<" if insn.address <= va < insn.address + insn.size else ""
        print(f"  {insn.address:08x}: {insn.mnemonic} {insn.op_str}{mark}")


def floats(data, *vas):
    for va in vas:
        print(f"{va:08x}  {struct.unpack_from('<f', data, va - BASE)[0]!r}")


def wide(data, va, limit=32):
    out = []
    for pos in range(0, limit, 2):
        char = struct.unpack_from("<H", data, va - BASE + pos)[0]
        if not char:
            break
        out.append(chr(char) if char < 0x80 else "?")
    return "".join(out)


def main(argv):
    data = read()
    action = argv[1] if len(argv) > 1 else "xref"
    if action == "xref":
        for token in argv[2:]:
            va = int(token, 16)
            print(f"== xrefs to {va:08x}: {len(xrefs(data, va))} raw hits")
            for hit in xrefs(data, va)[:8]:
                print(f"  @ {hit:08x}")
                window(data, hit)
                print()
    elif action == "float":
        floats(data, *(int(token, 16) for token in argv[2:]))
    elif action == "wide":
        for token in argv[2:]:
            print(f"{int(token, 16):08x}  {wide(data, int(token, 16))!r}")
    else:
        sys.exit(f"unknown action {action} (xref|float|wide)")


if __name__ == "__main__":
    main(sys.argv)
