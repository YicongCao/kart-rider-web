#!/usr/bin/env python3
"""
GF3044 0xA35D60 drift-gauge Unicorn x86 oracle.

Maps /private/tmp/gf3044_dump.bin at image base 0x400000 (flat layout:
file offset == VA - 0x400000), builds the native vehicle object from the
generated states, and executes the ORIGINAL x86 function:

    ECX = object ptr, [ESP] = fake return, [ESP+4] = &dt, [ESP+8] = &mode

0xA35D60 jumps into the VM-protected body at 0x14EB772. The VM restores the
native body and returns to 0xA35EA2; the image executes it for real. The only
stubs are the documented VM seams:
  - 0xEB0FA0 allocator -> a mapped scratch pointer;
  - 0xEB12D0 VM termination -> return (normal inputs never hit it).
The +0xE00 byte getter (0x51D1D0), +0xA60/+0xAA0/+0xAAC/+0x734 component
getters, and 0x9627A0 add helper all execute for real.

Usage:
  python3 oracle.py states.json native.json
"""
import csv
import json
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CORE_ORACLE = HERE.parent / "gf3044-core" / "native-oracle"
sys.path.insert(0, str(CORE_ORACLE))

import oracle as O  # noqa: E402
from unicorn import (  # noqa: E402
    Uc, UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32, UcError,
)
from unicorn.x86_const import (  # noqa: E402
    UC_X86_REG_EAX,
    UC_X86_REG_ECX,
    UC_X86_REG_EIP,
    UC_X86_REG_ESP,
)

OBJ_BASE = O.OBJ_BASE
SCRATCH2_BASE = 0x03300000
SCRATCH2_SIZE = 0x100000


def _ret(uc, nargs=0):
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), "little")
    uc.reg_write(UC_X86_REG_EIP, ret)
    uc.reg_write(UC_X86_REG_ESP, esp + 4 + 4 * nargs)


def build_object(state, dt):
    obj = bytearray(O.OBJ_SIZE)
    p = struct.pack_into

    p("<f", obj, 0xA5C, state.get("v_forward", 0.0))
    O.put_float_component(obj, 0xA60, state.get("v_lateral", 0.0))
    O.put_float_component(obj, 0xAA0, state.get("gauge_elapsed", 0.0))
    O.put_float_component(obj, 0xAAC, state.get("gauge", 0.0))
    O.put_float_component(obj, 0x734, state.get("drift_max_gauge", 0.0))
    O.put_float_component(obj, 0x6BC, state.get("per_drift_cap_6bc", 0.0))
    O.put_float_component(obj, 0xB44, state.get("drift_cap_b44", 0.0))
    O.put_byte_component(obj, 0xE00, state.get("gauge_state_e00", 0))

    obj[0xA9C] = 1 if state.get("drift_event", 0) else 0
    obj[0x188] = 1 if state.get("gauge_flag_188", 0) else 0
    return obj


def run_state(uc, state, dt):
    adds = []

    def hook(uc, address, size, user):
        if address == 0x51D1D0:
            # Real getter executes; this hook only exists as a tripwire if
            # a future state needs a different mapping.
            return
        if address == 0xEB12D0:
            _ret(uc)
            return
        if address == 0xEB0FA0:
            uc.reg_write(UC_X86_REG_EAX, SCRATCH2_BASE)
            _ret(uc, 1)
            return
        if address == 0x9627A0:
            esp = uc.reg_read(UC_X86_REG_ESP)
            off = uc.reg_read(UC_X86_REG_ECX) - OBJ_BASE
            arg = struct.unpack("<f", uc.mem_read(esp + 4, 4))[0]
            adds.append((off, arg))

    obj = build_object(state, dt)
    uc.mem_write(OBJ_BASE, bytes(obj))
    esp = 0x300F0000
    flagp = 0x300F1000
    dtp = 0x300F1004
    uc.mem_write(flagp, bytes([1 if state.get("gauge_mode_1cc", 0) else 0]))
    uc.mem_write(dtp, struct.pack("<f", float(dt)))
    uc.mem_write(esp, struct.pack("<I", O.STOP_ADDR))
    uc.mem_write(esp + 4, struct.pack("<I", dtp))
    uc.mem_write(esp + 8, struct.pack("<I", flagp))
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_ECX, OBJ_BASE)
    uc.reg_write(UC_X86_REG_EIP, 0xA35D60)
    uc.hook_add(UC_HOOK_CODE, hook)
    error = None
    try:
        uc.emu_start(0xA35D60, O.STOP_ADDR, timeout=10_000_000, count=20_000_000)
    except UcError as exc:
        error = {
            "error": str(exc),
            "eip": f"0x{uc.reg_read(UC_X86_REG_EIP):08x}",
        }
    out = bytes(uc.mem_read(OBJ_BASE, O.OBJ_SIZE))
    result = {
        "id": state["id"],
        "group": state.get("group", ""),
        "gated": bool(
            not (state.get("gauge_mode_1cc", 0) or state.get("gauge_flag_188", 0))
            or state.get("gauge_state_e00", 0)
            or not state.get("drift_event", 0)
            or not (state.get("v_forward", 0.0) >= 0.0)
        ),
        "expected_branch": int(state.get("expected_branch", -1)),
        "gauge": O.get_float_component(out, 0xAAC),
        "elapsed": O.get_float_component(out, 0xAA0),
        "gauge_add": next((v for off, v in adds if off == 0xAAC), None),
        "elapsed_add": next((v for off, v in adds if off == 0xAA0), None),
        "adds": [{"offset": f"0x{off:03x}", "value": v} for off, v in adds],
    }
    if error:
        result["error"] = error
    return result


def make_uc():
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(0x400000, 0x1397000)
    uc.mem_write(0x400000, O._dump[:0x1397000])
    for base, size in [
        (0x30000000, 0x100000),
        (OBJ_BASE, 0x10000),
        (0x03100000, 0x10000),
        (0x03200000, 0x1000),
        (SCRATCH2_BASE, SCRATCH2_SIZE),
        (0x06000000, 0x02000000),
    ]:
        uc.mem_map(base, size)
    uc.mem_write(0x03200000, bytes([O.T1_ADDEND]) * 256)
    uc.mem_write(0x11971C0, struct.pack("<I", 0x03200000))
    uc.mem_write(0x11971D0, struct.pack("<I", 0))
    return uc


def main():
    states_path = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "states.json"
    out_path = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "native.json"
    states = json.loads(states_path.read_text())
    results = []
    for state in states:
        uc = make_uc()
        results.append(run_state(uc, state, state["dt"]))
    out_path.write_text(json.dumps(results, indent=2, allow_nan=True) + "\n")

    csv_path = out_path.with_name("native-results.csv")
    fields = [
        "id", "group", "dt", "v_forward", "v_lateral", "drift_event",
        "gauge_mode_1cc", "gauge_flag_188", "gauge_state_e00",
        "drift_max_gauge", "gauge_elapsed_in", "gauge_in",
        "per_drift_cap_6bc", "drift_cap_b44", "gated", "expected_branch",
        "native_gauge", "native_elapsed", "native_gauge_add",
        "native_elapsed_add",
    ]
    by_id = {r["id"]: r for r in results}
    with csv_path.open("w", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        for state in states:
            r = by_id[state["id"]]
            writer.writerow({
                "id": state["id"],
                "group": state.get("group", ""),
                "dt": state["dt"],
                "v_forward": state["v_forward"],
                "v_lateral": state["v_lateral"],
                "drift_event": state["drift_event"],
                "gauge_mode_1cc": state["gauge_mode_1cc"],
                "gauge_flag_188": state["gauge_flag_188"],
                "gauge_state_e00": state["gauge_state_e00"],
                "drift_max_gauge": state["drift_max_gauge"],
                "gauge_elapsed_in": state["gauge_elapsed"],
                "gauge_in": state["gauge"],
                "per_drift_cap_6bc": state["per_drift_cap_6bc"],
                "drift_cap_b44": state["drift_cap_b44"],
                "gated": r["gated"],
                "expected_branch": r["expected_branch"],
                "native_gauge": r["gauge"],
                "native_elapsed": r["elapsed"],
                "native_gauge_add": "" if r["gauge_add"] is None else r["gauge_add"],
                "native_elapsed_add": "" if r["elapsed_add"] is None else r["elapsed_add"],
            })
    errors = [r for r in results if "error" in r]
    print(f"wrote {out_path} and {csv_path}: {len(results)} states, "
          f"{len(errors)} errors")
    if errors:
        print(errors[:3])
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
