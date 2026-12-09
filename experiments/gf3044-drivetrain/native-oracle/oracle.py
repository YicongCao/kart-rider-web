#!/usr/bin/env python3
"""
GF3044 0xA387C0 longitudinal (traction/brake/coast/reverse) Unicorn oracle.

Maps /private/tmp/gf3044_dump.bin at image base 0x400000 (flat layout:
file offset == VA - 0x400000), builds the vehicle object per the A387C0
field map in docs/gf3044-drift-wasm-state-map.md, then executes the ORIGINAL
x86 function directly:

    ECX = object pointer, [ESP] = fake return address, [ESP+4] = float dt.

0xA387C0 has no time-source vtable, event or audio calls; every helper
(component getters via the 0x51xxxx encoded-state machinery, cross/vecscale/
normalize/dot/projection helpers) executes for real inside the mapped image.
The only external seam is the scratch pointer at +0x64, which points at a
mapped scratch buffer whose +0x27c int is the "mode" fixture input.

Usage:
  python3 oracle.py states.json native.json
    states.json : list of flat A387C0 ABI states (same names as layout.mjs)
    native.json : outputs, one object per state
"""
import json
import struct
import sys

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE, UcError
from unicorn.x86_const import (
    UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_ECX, UC_X86_REG_ESP,
    UC_X86_REG_EIP,
)

DUMP = "/private/tmp/gf3044_dump.bin"
IMAGE_BASE = 0x400000
IMAGE_SIZE = 0x1397000
FUNC = 0xA387C0

STACK_BASE = 0x30000000
STACK_SIZE = 0x100000
STOP_ADDR = 0x300FF000
OBJ_BASE = 0x03000000
OBJ_SIZE = 0x10000
SCRATCH_BASE = 0x03100000
SCRATCH_SIZE = 0x1000
TABLES_BASE = 0x03200000
TABLES_SIZE = 0x1000

T1_PTR = 0x11971C0
ENC_TABLE = 0x1196FC0
DEC_TABLE = 0x11970C0
CSUM_TABLE = 0x1196DC0
T1_ADDEND = 0x5A

with open(DUMP, "rb") as fh:
    _dump = fh.read()


def _table_bytes(va, n):
    return _dump[va - IMAGE_BASE : va - IMAGE_BASE + n]


ENC = _table_bytes(ENC_TABLE, 256)
DEC = _table_bytes(DEC_TABLE, 256)
CSUM_WORDS = struct.unpack_from("<256H", _dump, CSUM_TABLE - IMAGE_BASE)


def checksum(value_bytes):
    acc = 0
    for i, b in enumerate(value_bytes):
        acc = (acc + CSUM_WORDS[(b + i) & 0xFF]) & 0xFFFF
    return acc


def encode_bytes(value_bytes):
    return bytes(ENC[(b + T1_ADDEND) & 0xFF] for b in value_bytes)


def decode_bytes(data_bytes):
    return bytes((DEC[b] - T1_ADDEND) & 0xFF for b in data_bytes)


def f32_bytes(x):
    return struct.pack("<f", float(x))


def put_float_component(obj, off, value):
    raw = f32_bytes(value)
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8 : off + 12] = encode_bytes(raw)


def put_byte_component(obj, off, value):
    raw = bytes([int(value) & 0xFF])
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8 : off + 9] = encode_bytes(raw)


FLOAT_COMPONENTS = {
    "throttle": 0xA04,
    "brake": 0xA10,
    "v_lateral": 0xA60,
    "g_6bc": 0x6BC,
    "g_b44": 0xB44,
    "g_80c": 0x80C,
    "g_818": 0x818,
    "g_7dc": 0x7DC,
    "g_7e8": 0x7E8,
    "g_670": 0x670,
    "g_658": 0x658,
    "g_880": 0x880,
    "g_8bc": 0x8BC,
    "g_920": 0x920,
    "g_720": 0x720,
    "g_6c8": 0x6C8,
}

BYTE_COMPONENTS = {
    "st_1c0": 0x1C0,
    "st_580": 0x580,
    "st_1a8": 0x1A8,
    "st_938": 0x938,
    "st_e00": 0xE00,
    "st_a7c": 0xA7C,
}

DIRECT_FLOATS = {
    "v_forward": 0xA5C,
    "speed_world": 0xA70,
    "mass": 0x970,
    "v_144": 0x144,
    "b0c": 0xB0C,
    "coef_6f4": 0x6F4,
    "coef_6f8": 0x6F8,
    "timer_a00": 0xA00,
}

DIRECT_BYTES = {
    "b_614": 0x614,
    "b_6b8": 0x6B8,
    "b_5a4": 0x5A4,
    "b_1c": 0xB1C,
    "a74": 0xA74,
}

VECTORS = {
    "vec_a38": 0xA38,
    "vec_c9c8": 0x9C8,
    "vec_a50": 0xA50,
    "vec_a44": 0xA44,
    "vec_c0": 0xC0,
    "acc_5fc": 0x5FC,
}


def build_object(state, dt, scratch_ptr):
    obj = bytearray(OBJ_SIZE)
    p = struct.pack_into
    q = struct.pack

    obj[0xA1C] = 0  # steering-input gate byte: throttle->+0x4, brake->+0x10
    for name, off in FLOAT_COMPONENTS.items():
        put_float_component(obj, off, state.get(name, 0.0))
    for name, off in BYTE_COMPONENTS.items():
        put_byte_component(obj, off, state.get(name, 0.0))
    for name, off in DIRECT_FLOATS.items():
        p("<f", obj, off, state.get(name, 0.0))
    for name, off in DIRECT_BYTES.items():
        obj[off] = 1 if state.get(name, 0.0) != 0 else 0
    for name, off in VECTORS.items():
        v = state.get(name, [0.0, 0.0, 0.0])
        p("<3f", obj, off, v[0], v[1], v[2])

    p("<i", obj, 0xE70, int(state.get("e70", 0)))
    p("<I", obj, 0x64, scratch_ptr)
    # mode int read by 0x949100 from *(scratch + 0x27c)
    return obj


def run_native(uc, obj, dt, scratch_mode):
    uc.mem_write(OBJ_BASE, bytes(obj))
    uc.mem_write(SCRATCH_BASE, b"\x00" * SCRATCH_SIZE)
    uc.mem_write(SCRATCH_BASE + 0x27C, struct.pack("<i", int(scratch_mode)))
    esp = 0x300F0000
    uc.mem_write(esp, struct.pack("<I", STOP_ADDR))
    uc.mem_write(esp + 4, struct.pack("<f", float(dt)))
    uc.reg_write(UC_X86_REG_ECX, OBJ_BASE)
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_EIP, FUNC)
    uc.emu_start(FUNC, STOP_ADDR, timeout=10_000_000, count=0)
    return bytes(uc.mem_read(OBJ_BASE, OBJ_SIZE))


def make_uc():
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(IMAGE_BASE, IMAGE_SIZE)
    uc.mem_write(IMAGE_BASE, _dump[:IMAGE_SIZE])
    uc.mem_map(STACK_BASE, STACK_SIZE)
    uc.mem_map(OBJ_BASE, OBJ_SIZE)
    uc.mem_map(SCRATCH_BASE, SCRATCH_SIZE)
    uc.mem_map(TABLES_BASE, TABLES_SIZE)
    addend_table = bytearray([T1_ADDEND]) * 256
    uc.mem_write(TABLES_BASE, bytes(addend_table))
    uc.mem_write(T1_PTR, struct.pack("<I", TABLES_BASE))
    return uc


def get_float_component(obj, off):
    raw = decode_bytes(bytes(obj[off + 8 : off + 12]))
    return struct.unpack("<f", raw)[0]


def collect_outputs(obj):
    p = struct.unpack_from
    out = {
        "timer_a00": p("<f", obj, 0xA00)[0],
        "vec_c0": [p("<f", obj, 0xC0)[0], p("<f", obj, 0xC4)[0],
                   p("<f", obj, 0xC8)[0]],
        "acc_5fc": [p("<f", obj, 0x5FC)[0], p("<f", obj, 0x600)[0],
                    p("<f", obj, 0x604)[0]],
        "throttle_read": get_float_component(obj, 0xA04),
        "brake_read": get_float_component(obj, 0xA10),
    }
    return out


def main():
    if len(sys.argv) != 3:
        print("usage: oracle.py states.json native.json")
        return 1
    with open(sys.argv[1], "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    states = payload.get("states", payload)
    uc = make_uc()
    results = []
    for i, state in enumerate(states):
        dt = float(state.get("dt", 0.002))
        obj = build_object(state, dt, SCRATCH_BASE)
        try:
            after = run_native(uc, obj, dt, state.get("x64_mode", 0))
        except UcError as exc:
            results.append({"error": f"unicorn {exc} at state {i}", "index": i})
            continue
        out = collect_outputs(after)
        out["index"] = i
        results.append(out)
    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=1, allow_nan=True)
    print(f"ran {len(states)} states -> {sys.argv[2]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
