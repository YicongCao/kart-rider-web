#!/usr/bin/env python3
"""
Native Unicorn oracle for the GF3044 scene pick primitives.

0x996930 executes in full (it only calls fabs and 0x999840, both native).
0x968AA0 executes the matrix transform, triangle loop and first-hit writeback;
only its container iterator, matrix-copy helper and unrelated scene/audio
lifetime calls are stubbed. This is the pair used by 0xA3C250 at 0xA3C38D.
"""
import json
import struct
import sys

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE, UcError
from unicorn.x86_const import (
    UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_ESP, UC_X86_REG_EIP,
)

DUMP = "/private/tmp/gf3044_dump.bin"
IMAGE_BASE = 0x400000
IMAGE_SIZE = 0x1397000

TRI_BOX = 0x996930
PICK = 0x968AA0

STACK_BASE = 0x50000000
STACK_SIZE = 0x100000
STOP_ADDR = 0x500FF000
PICKER_BASE = 0x60000000
TRI_BASE = 0x60100000
ITEM_BASE = 0x60200000
OUT_BASE = 0x60300000
TABLES_BASE = 0x60400000
TLS_BASE = 0x60500000
TLS_ARRAY = TLS_BASE + 0x100
TLS_STRUCT = TLS_BASE + 0x200
T1_PTR = 0x11971C0

TRI_SIZE = 0x60
ITEM_SIZE = 0x20

with open(DUMP, "rb") as fh:
    _dump = fh.read()

TLS_INDEX = struct.unpack_from("<I", _dump, 0x11FDEB4 - IMAGE_BASE)[0]


def f32(data, off):
    return struct.unpack_from("<f", data, off)[0]


def put_f32(uc, addr, value):
    uc.mem_write(addr, struct.pack("<f", float(value)))


def build_triangle(tri):
    rec = bytearray(TRI_SIZE)
    struct.pack_into("<3f", rec, 0x04, tri["a_x"], tri["a_y"], tri["a_z"])
    struct.pack_into("<3f", rec, 0x10, tri["b_x"], tri["b_y"], tri["b_z"])
    struct.pack_into("<3f", rec, 0x1C, tri["c_x"], tri["c_y"], tri["c_z"])
    struct.pack_into("<3f", rec, 0x28,
                     tri["normal_x"], tri["normal_y"], tri["normal_z"])
    struct.pack_into("<4f", rec, 0x40,
                     tri["extra0_x"], tri["extra0_y"],
                     tri["extra0_z"], tri["extra0_w"])
    return rec


def run_tri_box(state):
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(IMAGE_BASE, IMAGE_SIZE)
    uc.mem_write(IMAGE_BASE, _dump[:IMAGE_SIZE])
    uc.mem_map(STACK_BASE, STACK_SIZE)
    esp = 0x500F0000
    vals = [
        STOP_ADDR,
        esp + 0x100, esp + 0x110, esp + 0x120, esp + 0x130,
    ]
    uc.mem_write(esp, b"".join(struct.pack("<I", v) for v in vals))
    uc.mem_write(esp + 0x100, struct.pack(
        "<3f", state["half_x"], state["half_y"], state["half_z"]))
    uc.mem_write(esp + 0x110, struct.pack(
        "<3f", state["a_x"], state["a_y"], state["a_z"]))
    uc.mem_write(esp + 0x120, struct.pack(
        "<3f", state["b_x"], state["b_y"], state["b_z"]))
    uc.mem_write(esp + 0x130, struct.pack(
        "<3f", state["c_x"], state["c_y"], state["c_z"]))
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_EIP, TRI_BOX)
    uc.emu_start(TRI_BOX, STOP_ADDR, timeout=10_000_000)
    return int(uc.reg_read(UC_X86_REG_EAX)) & 1


def run_pick(state):
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(IMAGE_BASE, IMAGE_SIZE)
    uc.mem_write(IMAGE_BASE, _dump[:IMAGE_SIZE])
    uc.mem_map(STACK_BASE, STACK_SIZE)
    uc.mem_map(PICKER_BASE, 0x1000)
    uc.mem_map(TRI_BASE, 0x10000)
    uc.mem_map(ITEM_BASE, 0x10000)
    uc.mem_map(OUT_BASE, 0x1000)
    uc.mem_map(TABLES_BASE, 0x1000)
    uc.mem_map(TLS_BASE, 0x1000)
    uc.mem_write(T1_PTR, struct.pack("<I", TABLES_BASE))
    uc.mem_write(TABLES_BASE, b"\x5a" * 256)
    uc.mem_write(0x1190ECC, struct.pack("<I", 0))

    triangles = state["triangles"]
    for i, tri in enumerate(triangles):
        uc.mem_write(TRI_BASE + i * TRI_SIZE, bytes(build_triangle(tri)))
        item = bytearray(ITEM_SIZE)
        struct.pack_into("<3f", item, 0x14,
                         tri["item_x"], tri["item_y"], tri["item_z"])
        uc.mem_write(ITEM_BASE + i * ITEM_SIZE, bytes(item))

    iter_state = {"index": 0, "count": len(triangles), "initials": 0}

    def ret(uc, esp, cleanup, eax=None):
        retaddr = struct.unpack("<I", uc.mem_read(esp, 4))[0]
        if eax is not None:
            uc.reg_write(UC_X86_REG_EAX, eax)
        uc.reg_write(UC_X86_REG_EIP, retaddr)
        uc.reg_write(UC_X86_REG_ESP, esp + 4 + cleanup)

    def hook(uc, address, size, user):
        esp = uc.reg_read(UC_X86_REG_ESP)
        if address == 0x968AC9:
            # Unicorn's 32-bit backend does not expose FS_BASE; this is the
            # unrelated scene-epoch/TLS guard, not pick arithmetic.
            uc.reg_write(UC_X86_REG_EIP, 0x968B12)
            return
        if address == 0x96BA10:
            dst = struct.unpack("<I", uc.mem_read(esp + 4, 4))[0]
            src = struct.unpack("<I", uc.mem_read(esp + 8, 4))[0]
            uc.mem_write(dst, bytes(uc.mem_read(src, 36)))
            ret(uc, esp, 8, dst)
            return
        if address == 0x4DFFF0:
            iter_state["initials"] += 1
            if iter_state["initials"] > 1:
                iter_state["count"] = 0
            iter_state["index"] = 0
            ret(uc, esp, 4, 0)
            return
        if address == 0x4EF390:
            ret(uc, esp, 4, 1 if iter_state["index"] < iter_state["count"] else 0)
            return
        if address == 0x4DE3E0:
            ret(uc, esp, 0, ITEM_BASE + iter_state["index"] * ITEM_SIZE)
            return
        if address == 0x4DE400:
            ret(uc, esp, 0, TRI_BASE + iter_state["index"] * TRI_SIZE)
            return
        if address == 0x6DD0F0:
            iter_state["index"] += 1
            ret(uc, esp, 0, 0)
            return
        if address == 0x4DFC60:
            ret(uc, esp, 4, OUT_BASE + 0x200)
            return
        if address == 0x4F9130 or address == 0x509C30 or address == 0x51C270:
            ret(uc, esp, 0, 0)
            return
        if address == 0xF2F8F0:
            ret(uc, esp, 20, 0)
            return
        if address in (0x4DDAB0, 0xF88650, 0xF88606):
            # Should be unreachable with TLS and the epoch global zeroed.
            ret(uc, esp, 4 if address != 0x4DDAB0 else 0, 0)
            return

    uc.hook_add(UC_HOOK_CODE, hook)
    esp = 0x500F0000
    uc.mem_write(esp + 4, struct.pack("<I", OUT_BASE))
    uc.mem_write(esp + 8, struct.pack(
        "<3f", state["center_x"], state["center_y"], state["center_z"]))
    uc.mem_write(esp + 0x14, struct.pack(
        "<9f", state["m0"], state["m1"], state["m2"],
        state["m3"], state["m4"], state["m5"],
        state["m6"], state["m7"], state["m8"]))
    uc.mem_write(esp + 0x38, struct.pack(
        "<3f", state["half_x"], state["half_y"], state["half_z"]))
    # Rebuild the five cdecl arguments contiguously: out, center, matrix,
    # half, reset.  The matrix copy above was written at esp+0x14, so place
    # argument pointers separately below the frame.
    args = 0x500E0000
    uc.mem_write(args + 0, struct.pack("<I", OUT_BASE))
    uc.mem_write(args + 4, struct.pack("<I", esp + 8))
    uc.mem_write(args + 8, struct.pack("<I", esp + 0x14))
    uc.mem_write(args + 12, struct.pack("<I", esp + 0x38))
    uc.mem_write(args + 16, struct.pack("<I", 1))
    # The callee reads them from [ebp+8..0x18]; copy the five dwords to the
    # call frame and point ESP at the first argument.
    callframe = 0x500D0000
    uc.mem_write(callframe, struct.pack("<I", STOP_ADDR))
    uc.mem_write(callframe + 4, struct.pack("<I", OUT_BASE))
    uc.mem_write(callframe + 8, struct.pack("<I", esp + 8))
    uc.mem_write(callframe + 12, struct.pack("<I", esp + 0x14))
    uc.mem_write(callframe + 16, struct.pack("<I", esp + 0x38))
    uc.mem_write(callframe + 20, struct.pack("<I", 1))
    uc.reg_write(UC_X86_REG_ECX, PICKER_BASE)
    uc.reg_write(UC_X86_REG_ESP, callframe)
    uc.reg_write(UC_X86_REG_EIP, PICK)
    try:
        uc.emu_start(PICK, STOP_ADDR, timeout=10_000_000)
    except UcError as exc:
        raise RuntimeError(f"{exc} eip=0x{uc.reg_read(UC_X86_REG_EIP):x} "
                           f"esp=0x{uc.reg_read(UC_X86_REG_ESP):x}") from exc
    out = bytes(uc.mem_read(OUT_BASE, 0x40))
    hit = int(uc.reg_read(UC_X86_REG_EAX)) & 1
    return {
        "out_hit": hit,
        "out_index": None,
        "out_normal_x": f32(out, 0x0C),
        "out_normal_y": f32(out, 0x10),
        "out_normal_z": f32(out, 0x14),
        "out_centroid_x": f32(out, 0x00),
        "out_centroid_y": f32(out, 0x04),
        "out_centroid_z": f32(out, 0x08),
        "out_extra0_x": f32(out, 0x1C),
        "out_extra0_y": f32(out, 0x20),
        "out_extra0_z": f32(out, 0x24),
        "out_extra0_w": f32(out, 0x28),
        "out_item_x": f32(out, 0x2C),
        "out_item_y": f32(out, 0x30),
        "out_item_z": f32(out, 0x34),
    }


def main():
    if len(sys.argv) != 3:
        print("usage: pick-oracle.py pick-states.json native-pick.json")
        return 1
    payload = json.load(open(sys.argv[1], encoding="utf-8"))
    tri_results = []
    for index, state in enumerate(payload["triStates"]):
        try:
            tri_results.append({
                "index": index,
                "intersects": run_tri_box(state),
            })
        except (UcError, RuntimeError) as exc:
            tri_results.append({"index": index, "error": f"unicorn: {exc}"})
    pick_results = []
    for index, state in enumerate(payload["pickStates"]):
        try:
            out = run_pick(state)
            out["tuple_hit"] = 0
            out["tuple_index"] = None
            out["index"] = index
            pick_results.append(out)
        except (UcError, RuntimeError) as exc:
            pick_results.append({"index": index, "error": f"unicorn: {exc}"})
    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump({"triStates": tri_results, "pickStates": pick_results},
                  fh, indent=1)
        fh.write("\n")
    tri_errors = sum(1 for r in tri_results if "error" in r)
    pick_errors = sum(1 for r in pick_results if "error" in r)
    print(f"native tri-box: {len(tri_results) - tri_errors}/{len(tri_results)}; "
          f"pick: {len(pick_results) - pick_errors}/{len(pick_results)}")
    return 1 if tri_errors or pick_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
