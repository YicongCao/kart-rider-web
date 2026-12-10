#!/usr/bin/env python3
"""Read-only skid-mark evidence scanner (GF3044 audit).

1. Lists skid-related entries in GF3044 theme_00000.rho5 and extracts the
   payloads, printing size + SHA-256.
2. Scans /tmp/gf3044_dump.bin for class/param-name xrefs and prints the
   float constants compared against in 0xA39040.

Usage:
  python3 skid_assets_and_xrefs.py /path/to/theme_00000.rho5
"""
import hashlib
import re
import struct
import sys
import os

sys.path.insert(
    0,
    os.path.join(
        os.path.dirname(__file__),
        "../../../../scripts/gf3044",
    ),
)
import rho5_unpack as ru  # noqa: E402


def scan_dump():
    dump = "/tmp/gf3044_dump.bin"
    if not os.path.exists(dump):
        print(f"dump not found: {dump}")
        return
    data = open(dump, "rb").read()
    base = 0x400000
    rd = lambda off: struct.unpack_from("<I", data, off)[0]  # noqa: E731

    names = {
        "ReSkidMark TD": 0x117F16C,
        "SkidMarkManager TD": 0x117F188,
        "slipBrake": 0x10123B8,
        "driftSlipFactor": 0x1012410,
    }
    print("== dump xrefs (VA = file_offset + 0x400000)")
    for label, va in names.items():
        pat = struct.pack("<I", va)
        hits = []
        start = 0
        while True:
            i = data.find(pat, start)
            if i < 0:
                break
            hits.append(base + i)
            start = i + 1
        print(f"  {label} {va:#x}: {[hex(h) for h in hits] or 'no refs'}")

    print("== 0xA39040 comparison constants")
    for va in (0xFE6DB4, 0xFE5744, 0xFF2D48, 0xFE6A9C, 0xFF448C, 0xFEEA3C):
        (f,) = struct.unpack_from("<f", data, va - base)
        print(f"  {va:#x}: {f!r}")


def scan_rho(rho_path):
    raw = open(rho_path, "rb").read()
    entries = ru.read_table(raw, os.path.basename(rho_path), "CN")
    pat = re.compile(r"(skid|tire)", re.I)
    print(f"== {os.path.basename(rho_path)} skid/tire entries")
    for e in entries:
        if pat.search(e["path"]) and e["path"].endswith((".dds", ".png")):
            try:
                payload = ru.extract_payload(raw, e, "CN")
            except Exception as exc:  # truncated multipart region
                print(f"  {e['path']}  SKIP (extract error: {exc})")
                continue
            print(
                f"  {e['path']}  bytes={len(payload)}  "
                f"sha256={hashlib.sha256(payload).hexdigest()}"
            )


if __name__ == "__main__":
    if len(sys.argv) > 1:
        scan_rho(sys.argv[1])
    scan_dump()
