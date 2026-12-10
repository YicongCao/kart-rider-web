#!/usr/bin/env python3
"""GF3044 read-only dump helpers (xref / disasm / vtable / float constants).

Reproduces the evidence in docs/gf3044-wasm-expansion-candidates.md.
Requires: pip install capstone
Default dump: /private/tmp/gf3044_dump.bin (flat RVA, image base 0x400000)
"""
import struct
import sys

from capstone import CS_ARCH_X86, CS_MODE_32, Cs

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


def u32(data, va):
    return struct.unpack_from("<I", data, va - BASE)[0]


def class_name(data, vtable):
    """Resolve the MSVC RTTI type name for a vtable (COL pointer at vtable-4)."""
    col = u32(data, vtable - 4)
    if not (BASE <= col < BASE + len(data)):
        return None
    td = u32(data, col + 12)
    if not (BASE <= td < BASE + len(data)):
        return None
    raw = data[td - BASE + 8:td - BASE + 8 + 160]
    name = raw.split(b"\0", 1)[0].decode("ascii", "replace")
    return name or None


def dump_vtable(data, vtable, slots=16):
    name = class_name(data, vtable)
    print(f"vtable {vtable:08x} class {name or '?'}")
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    for slot in range(slots):
        va = vtable + slot * 4
        ptr = u32(data, va)
        if 0x401000 <= ptr < 0xe33000:
            ins = list(md.disasm(data[ptr - BASE:ptr - BASE + 12], ptr, count=2))
            text = "; ".join(f"{x.mnemonic} {x.op_str}" for x in ins)
            print(f"  +{slot * 4:03x} slot {slot:2d} {ptr:08x}  {text}")
        else:
            print(f"  +{slot * 4:03x} slot {slot:2d} {ptr:08x}  (non-code)")


def find_ctor_vtable(data, ctor, slots=16):
    """Find the first `mov dword ptr [reg], <image VA>` in a constructor."""
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    for insn in md.disasm(data[ctor - BASE:ctor - BASE + 0x200], ctor):
        text = insn.op_str
        if insn.mnemonic != "mov" or not text.startswith("dword ptr [") or ", 0x" not in text:
            continue
        imm = int(text.rsplit(", ", 1)[1], 16)
        if not (BASE <= imm < BASE + len(data)) or imm % 4:
            continue
        first = u32(data, imm)
        if 0x401000 <= first < 0xe33000:
            print(f"ctor {ctor:08x} +0x{insn.address - ctor:x}: {insn.address:08x}  {insn.mnemonic} {text}")
            dump_vtable(data, imm, slots)
            return imm
    print(f"no vtable assignment found in ctor {ctor:08x}")
    return None


def call_stats(data, start, end):
    md = Cs(CS_ARCH_X86, CS_MODE_32)
    calls = []
    indirect = 0
    for insn in md.disasm(data[start - BASE:end - BASE], start):
        if insn.mnemonic != "call":
            continue
        if insn.op_str.startswith("0x"):
            calls.append(int(insn.op_str, 16))
        else:
            indirect += 1
    print(
        f"{start:08x}-{end:08x} bytes={end - start} calls={len(calls)} "
        f"unique={len(set(calls))} indirect={indirect}"
    )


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
    elif action == "disasm":
        start = int(argv[2], 16)
        count = int(argv[3], 10) if len(argv) > 3 else 32
        md = Cs(CS_ARCH_X86, CS_MODE_32)
        for insn in md.disasm(data[start - BASE:start - BASE + count * 16], start, count=count):
            print(f"{insn.address:08x}: {insn.bytes.hex():<22} {insn.mnemonic} {insn.op_str}")
    elif action == "vtable":
        table = int(argv[2], 16)
        slots = int(argv[3], 10) if len(argv) > 3 else 16
        dump_vtable(data, table, slots)
    elif action == "find-vtable":
        ctor = int(argv[2], 16)
        slots = int(argv[3], 10) if len(argv) > 3 else 16
        find_ctor_vtable(data, ctor, slots)
    elif action == "stats":
        call_stats(data, int(argv[2], 16), int(argv[3], 16))
    else:
        sys.exit(
            f"unknown action {action} "
            "(xref|float|wide|disasm|vtable|find-vtable|stats)"
        )


if __name__ == "__main__":
    main(sys.argv)
