#!/usr/bin/env python3
"""Disassemble a hexadecimal VA range in a mapped GF3044 PE32 snapshot."""

import argparse
import hashlib
import struct
from pathlib import Path

from capstone import CS_ARCH_X86, CS_MODE_32, Cs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dump", type=Path)
    parser.add_argument("start", type=lambda value: int(value, 16))
    parser.add_argument("end", type=lambda value: int(value, 16))
    args = parser.parse_args()
    data = args.dump.read_bytes()
    pe = struct.unpack_from("<I", data, 0x3c)[0]
    if data[:2] != b"MZ" or data[pe:pe + 4] != b"PE\0\0" or struct.unpack_from("<H", data, pe + 24)[0] != 0x10b:
        parser.error("expected a PE32 mapped image")
    base, = struct.unpack_from("<I", data, pe + 52)
    if not base <= args.start < args.end <= base + len(data):
        parser.error("VA range lies outside the mapped image")
    print(f"# image base {base:#x} SHA-256 {hashlib.sha256(data).hexdigest()}")
    decoder = Cs(CS_ARCH_X86, CS_MODE_32)
    for instr in decoder.disasm(data[args.start - base:args.end - base], args.start):
        print(f"{instr.address:08x}: {instr.bytes.hex(' '):<32} {instr.mnemonic} {instr.op_str}")


if __name__ == "__main__":
    main()
