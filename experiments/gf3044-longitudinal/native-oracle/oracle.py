#!/usr/bin/env python3
"""
GF3044 0xA387C0 longitudinal (traction/brake/drive) Unicorn x86 oracle.

Executes the ORIGINAL x86 function directly:

    ECX = vehicle object, [ESP] = fake return, [ESP+4] = float dt, ret 4.

Setup mirrors experiments/gf3044-core/native-oracle/oracle.py (flat dump at
image base 0x400000, checksummed components via the native encode/decode
tables). Differences:

  * Game-phase queries run FOR REAL through 0x51d1d0/0x9564b0; the phase
    byte values themselves are fixture inputs stored as checksummed byte
    components (offsets listed in build_object).
  * The input-state query (0x4de400 -> [obj+0x64] -> 0x949100 reads
    [ptr+0x27c]) runs for real against a scratch fixture object.
  * Everything else (0x6684c0 getter chain, 0x666fa0/0x678a40/0xa43170
    vec3 helpers, 0x6aa0f0 dot, 0x660a40 normalize + CRT sqrt, 0x6798f0
    fabs, 0x603520 max) executes inside the mapped image.
  * The stack region is zero-filled before every state so the decompiled
    "uninitialized" slots are deterministic (the C transcription assumes 0).

Outputs per state: +0xa00 throttle accumulator, +0x5fc force accumulator
(vec3), +0xc0 world snapshot (vec3), hook-captured f14/thrust scalars and a
path signature. No game code outside the function is invoked.

Usage:
  python3 oracle.py states.json native.json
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
STOP_ADDR = 0x300FF000
STACK_BASE = 0x30000000
STACK_SIZE = 0x100000
OBJ_BASE = 0x03000000
OBJ_SIZE = 0x10000
SCRATCH_BASE = 0x03100000
SCRATCH_SIZE = 0x1000
TABLES_BASE = 0x03200000
TABLES_SIZE = 0x1000

T1_PTR = 0x11971C0
DEC_TABLE = 0x11970C0
ENC_TABLE = 0x1196FC0
CSUM_TABLE = 0x1196DC0
T1_ADDEND = 0x5A

# Path signature hook sites (bit per reached site).
PATH_SITES = {
    0xA38B2F: 0x01,   # throttle>0 force application
    0xA38BCF: 0x02,   # reverse, drift/slip branch (acc +=)
    0xA38C2A: 0x04,   # reverse creep branch (acc -=)
    0xA38FF1: 0x08,   # auto-creep tail (throttle auto-accumulate)
    0xA38DE0: 0x10,   # "random" brake roll branch
    0xA38F17: 0x20,   # braking/drag section
    0xA38ED4: 0x40,   # slow-speed block joined (after world copy checks)
}
F14_CAPTURE = 0xA38B2F  # [ebp-0x14] = lateral scalar, [ebp-0xc] = thrust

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


def put_float_component(obj, off, value):
    raw = struct.pack("<f", float(value))
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8 : off + 12] = encode_bytes(raw)


def put_byte_component(obj, off, value):
    raw = bytes([int(value) & 0xFF])
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8 : off + 9] = encode_bytes(raw)


def f32(x):
    return struct.pack("<f", float(x))


# float components read through 0x6684c0 (value bytes live at off+8)
FLOAT_COMPONENTS = {
    "c6bc": 0x6BC,
    "c818": 0x818, "c80c": 0x80C, "c7dc": 0x7DC, "c7e8": 0x7E8,
    "c670": 0x670, "c658": 0x658, "c880": 0x880, "c8bc": 0x8BC,
    "c920": 0x920, "c720": 0x720, "c6c8": 0x6C8, "cb44": 0xB44,
    "a60": 0xA60, "a04": 0xA04, "a10_a10": 0xA10,
}
# byte components read through 0x51d1d0 (value byte lives at off+8)
BYTE_COMPONENTS = {
    "phase_1c0": 0x1C0, "phase_580": 0x580,
    "phase_938": 0x938, "phase_1a8": 0x1A8, "phase_e00": 0xE00,
    "phase_a7c": 0xA7C,
}


def build_object(state):
    obj = bytearray(OBJ_SIZE)
    p = struct.pack_into
    q = struct.pack

    # plain floats
    p("<f", obj, 0xA5C, state.get("v_forward", 0.0))
    p("<f", obj, 0xA50, state.get("v_a50x", 0.0))
    p("<f", obj, 0xA54, state.get("v_a50y", 0.0))
    p("<f", obj, 0xA58, state.get("v_a50z", 0.0))
    p("<f", obj, 0xA44, state.get("v_a44x", 0.0))
    p("<f", obj, 0xA48, state.get("v_a44y", 0.0))
    p("<f", obj, 0xA4C, state.get("v_a44z", 0.0))
    p("<f", obj, 0xA38, state.get("v_a38x", 0.0))
    p("<f", obj, 0xA3C, state.get("v_a38y", 0.0))
    p("<f", obj, 0xA40, state.get("v_a38z", 0.0))
    p("<f", obj, 0x9C8, state.get("v_9c8x", 0.0))
    p("<f", obj, 0x9CC, state.get("v_9c8y", 0.0))
    p("<f", obj, 0x9D0, state.get("v_9c8z", 0.0))
    p("<f", obj, 0x144, state.get("b144", 0.0))
    p("<f", obj, 0xB0C, state.get("b0c", 0.0))
    p("<f", obj, 0x970, state.get("mass", 0.0))
    p("<f", obj, 0xA70, state.get("a70", 0.0))
    p("<f", obj, 0x6F4, state.get("c6f4", 0.0))
    p("<f", obj, 0x6F8, state.get("c6f8", 0.0))
    p("<f", obj, 0xA00, state.get("a00", 0.0))
    p("<f", obj, 0xC0, state.get("c0_x", 0.0))
    p("<f", obj, 0xC4, state.get("c0_y", 0.0))
    p("<f", obj, 0xC8, state.get("c0_z", 0.0))
    p("<f", obj, 0x5FC, state.get("acc_x", 0.0))
    p("<f", obj, 0x600, state.get("acc_y", 0.0))
    p("<f", obj, 0x604, state.get("acc_z", 0.0))

    # plain bytes / dwords
    obj[0xB1C] = 0
    obj[0x614] = 1 if state.get("b614", 0) != 0 else 0
    obj[0x6B8] = 1 if state.get("b6b8", 0) != 0 else 0
    obj[0x5A4] = 1 if state.get("b5a4", 0) != 0 else 0
    obj[0xA74] = 1 if state.get("a74", 0) != 0 else 0
    obj[0xA1C] = 1 if state.get("gate_a1c", 0) != 0 else 0
    p("<i", obj, 0xE70, int(state.get("e70", 0)))
    p("<I", obj, 0x64, SCRATCH_BASE)  # input-state object pointer

    # checksummed float components
    for name, off in FLOAT_COMPONENTS.items():
        put_float_component(obj, off, state.get(name, 0.0))
    # checksummed byte components (phase queries)
    for name, off in BYTE_COMPONENTS.items():
        put_byte_component(obj, off, state.get(name, 0))
    return obj


def run_native(uc, obj, dt, world):
    uc.mem_write(OBJ_BASE, bytes(obj))
    # world-snapshot fixture: the native code copies [0x11971e4..ec] into
    # +0xc0 in two tail branches; supply the same values the TS side owns.
    uc.mem_write(0x11971E4, struct.pack(
        "<3f", float(world[0]), float(world[1]), float(world[2])))
    # zero the stack so any decompiled "uninitialized" slots read 0.0f
    uc.mem_write(STACK_BASE, b"\x00" * (STACK_SIZE - 0x1000))
    esp = 0x300FF000
    uc.mem_write(esp, struct.pack("<I", STOP_ADDR))
    uc.mem_write(esp + 4, f32(dt))
    uc.reg_write(UC_X86_REG_ECX, OBJ_BASE)
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_EIP, FUNC)
    uc.emu_start(FUNC, STOP_ADDR, timeout=10_000_000, count=0)
    return bytes(uc.mem_read(OBJ_BASE, OBJ_SIZE))


def make_uc(path_bits, internals):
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

    def hook(uc, address, size, user):
        if address in PATH_SITES:
            path_bits[0] |= PATH_SITES[address]
        if address == F14_CAPTURE:
            ebp = uc.reg_read(UC_X86_REG_EBP)
            f14 = struct.unpack("<f", uc.mem_read(ebp - 0x14, 4))[0]
            thrust = struct.unpack("<f", uc.mem_read(ebp - 0xC, 4))[0]
            internals[0] = (f14, thrust)

    uc.hook_add(UC_HOOK_CODE, hook)
    return uc


def collect_outputs(obj, path_bits, internals):
    p = struct.unpack_from
    out = {
        "a00": p("<f", obj, 0xA00)[0],
        "acc_x": p("<f", obj, 0x5FC)[0],
        "acc_y": p("<f", obj, 0x600)[0],
        "acc_z": p("<f", obj, 0x604)[0],
        "c0_x": p("<f", obj, 0xC0)[0],
        "c0_y": p("<f", obj, 0xC4)[0],
        "c0_z": p("<f", obj, 0xC8)[0],
        "path": path_bits[0],
    }
    if internals[0] is not None:
        out["f14"] = internals[0][0]
        out["thrust"] = internals[0][1]
    return out


def main():
    if len(sys.argv) != 3:
        print("usage: oracle.py states.json native.json")
        return 1
    with open(sys.argv[1], "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    states = payload.get("states", payload)
    uc = None
    path_bits = [0]
    internals = [None]
    scratch = bytearray(SCRATCH_SIZE)
    uc = make_uc(path_bits, internals)
    results = []
    for i, state in enumerate(states):
        # input-state fixture: [ptr+0x27c] = int state machine value
        struct.pack_into("<i", scratch, 0x27C, int(state.get("input_state", 0)))
        uc.mem_write(SCRATCH_BASE, bytes(scratch))
        dt = float(state.get("dt", 0.002))
        world = (state.get("world_x", 0.0), state.get("world_y", 0.0),
                 state.get("world_z", 0.0))
        obj = build_object(state)
        path_bits[0] = 0
        internals[0] = None
        try:
            after = run_native(uc, obj, dt, world)
        except UcError as exc:
            results.append({"error": f"unicorn {exc} at state {i}", "index": i})
            continue
        out = collect_outputs(after, path_bits, internals)
        out["index"] = i
        results.append(out)
    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=1, allow_nan=True)
    print(f"ran {len(states)} states -> {sys.argv[2]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
