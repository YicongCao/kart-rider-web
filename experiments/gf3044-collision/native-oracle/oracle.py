#!/usr/bin/env python3
"""
GF3044 0xA3C250 wall-collision Unicorn oracle.

The original x86 function executes with ECX = kart object. Only documented
side-effect seams are stubbed:
  - 0x968AA0 scene pick: returns the caller-supplied triangle plane normal
    (0xA3C250 consumes pick result +0x0c, copied from triangle +0x28);
  - event/audio chain 0x4DD940/0x4DD960/0xA349A0/0x5BDF40;
  - 0xA362E0 post-deep-wall state notify;
  - vtable time source [0x1197208].

The response math, vector helpers, component getters/setters and gauge
scaling execute natively. Execution stops immediately after the deep-wall or
shallow-wall/gauge writeback so the unrelated rider-core tail cannot pollute
the comparison.

Usage:
  python3 oracle.py states.json native.json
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
FUNC = 0xA3C250

STACK_BASE = 0x30000000
STACK_SIZE = 0x100000
STOP_ADDR = 0x300FF000
OBJ_BASE = 0x03000000
OBJ_SIZE = 0x10000
PICKER_BASE = 0x03100000
OUT_BASE = 0x03007000
TABLES_BASE = 0x03200000
TABLES_SIZE = 0x1000

# 0x51F4E0 decodes with table 0x11970C0; 0x51F700 checks the decoded bytes
# against component+6. The inverse (encoder) table is 0x1196FC0. The previous
# names were swapped, which made fixture values decode to unrelated bytes and
# sent checksum failures through 0x51FE50's repair path.
T1_PTR = 0x11971C0
DEC_TABLE = 0x11970C0
ENC_TABLE = 0x1196FC0
CSUM_TABLE = 0x1196DC0
T1_ADDEND = 0x5A

PICK_STUB = 0x968AA0
PICK_RESULT = 0x03210000
DEEP_DONE = 0xA3C5D9
# 0xA3CC21 is the first instruction after the +0xd4/+0xc74/+0xc78 assist
# writes and before the unrelated rider-core steering tail.
SHALLOW_DONE = 0xA3CC21

EVENT_STUBS = {
    0x4DD940: "event-object ctor",
    0x4DD960: "event dispatch",
    0xA349A0: "wall event handler",
    0x5BDF40: "audio-enabled query",
    0xA362E0: "deep-wall notify",
}
TIME_SITES = (0xA3C5FA, 0xA3C696)

with open(DUMP, "rb") as fh:
    _dump = fh.read()

ENC = _dump[ENC_TABLE - IMAGE_BASE:ENC_TABLE - IMAGE_BASE + 256]
DEC = _dump[DEC_TABLE - IMAGE_BASE:DEC_TABLE - IMAGE_BASE + 256]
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


def put_float_component(obj, off, value):
    raw = struct.pack("<f", float(value))
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8:off + 12] = encode_bytes(raw)


def put_byte_component(obj, off, value):
    raw = bytes([int(value) & 0xFF])
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8:off + 9] = encode_bytes(raw)


def get_float_component(obj, off):
    return struct.unpack("<f", decode_bytes(obj[off + 8:off + 12]))[0]


def build_object(state, out_ptr):
    obj = bytearray(OBJ_SIZE)
    p = struct.pack_into

    p("<3f", obj, 0xC0, state["pos_x"], state["pos_y"], state["pos_z"])
    p("<f", obj, 0xCC, state["vel_cc"])
    p("<f", obj, 0xD0, state["vel_d0"])
    p("<f", obj, 0xD4, state["yaw_steer"])
    p("<f", obj, 0x220, 1.0)
    p("<f", obj, 0x650, 1.0)
    p("<f", obj, 0x654, 1.0)
    p("<f", obj, 0x218, 1.0)
    p("<f", obj, 0x21C, 1.0)
    p("<3f", obj, 0x90, 0.0, 0.0, 0.0)
    p("<3f", obj, 0xA38, state["a38_x"], state["a38_y"], state["a38_z"])
    p("<3f", obj, 0xA44, state["a44_x"], state["a44_y"], state["a44_z"])
    p("<3f", obj, 0xA50, state["a50_x"], state["a50_y"], state["a50_z"])
    p("<9f", obj, 0x9C,
      1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0)
    p("<I", obj, 0x68, PICKER_BASE)
    p("<I", obj, 0xE5C, 8)
    obj[0x5D0] = 1 if state["suppress_event"] else 0
    obj[0xDB0] = 1 if state["forced_deep"] else 0
    obj[0x188] = 1 if state["assist_eligible"] else 0
    obj[0xA74] = 1 if state["drift_input"] else 0
    obj[0xA2C] = 1 if state["steer_invert"] else 0
    obj[0xADC] = 1 if state["miniboost_latch"] else 0
    obj[0xA9C] = 1 if state["wall_contact_flag"] else 0

    p("<f", obj, 0xA20, state["steer_mag"])
    # 0x67DDD0 reads the checksummed float component at +0xA04; the +0xA00
    # byte is only the presence flag.
    put_float_component(obj, 0xA04, state["throttle"])
    p("<f", obj, 0xD4, state["yaw_steer"])
    p("<i", obj, 0xDCC, int(state["event_cooldown_ms"]))
    p("<i", obj, 0xDD0, int(state["wall_count"]))
    put_float_component(obj, 0x824, state["gauge_scale"])
    put_float_component(obj, 0xAAC, state["gauge"])
    put_float_component(obj, 0xAA0, state["gauge_balance"])
    put_byte_component(obj, 0x438 + 0xF4, state["gauge_gate"])

    # 0xA3C250 does not own the +0x824 gate; the fixture supplies the result
    # of 51d1d0(kart+0x438+0xf4) through the checksummed byte above.
    struct.pack_into("<I", obj, 0x7000 - 0x1000, out_ptr)
    return obj


def read_f32(uc, addr):
    return struct.unpack("<f", uc.mem_read(addr, 4))[0]


def write_f32(uc, addr, value):
    uc.mem_write(addr, struct.pack("<f", float(value)))


def make_uc(state, time_now, events, trace):
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(IMAGE_BASE, IMAGE_SIZE)
    uc.mem_write(IMAGE_BASE, _dump[:IMAGE_SIZE])
    uc.mem_map(STACK_BASE, STACK_SIZE)
    uc.mem_map(OBJ_BASE, OBJ_SIZE)
    uc.mem_map(PICKER_BASE, 0x1000)
    uc.mem_map(PICK_RESULT, 0x1000)
    uc.mem_map(TABLES_BASE, TABLES_SIZE)
    uc.mem_write(T1_PTR, struct.pack("<I", TABLES_BASE))
    uc.mem_write(TABLES_BASE, bytes([T1_ADDEND]) * 256)

    plane_normal = struct.pack("<3f",
                               state["normal_x"], state["normal_y"],
                               state["normal_z"])

    def hook(uc, address, size, user):
        trace.append((address, uc.reg_read(UC_X86_REG_EAX),
                      uc.reg_read(UC_X86_REG_ESP),
                      uc.reg_read(UC_X86_REG_ECX)))
        if len(trace) > 24:
            del trace[0]
        if address == PICK_STUB:
            out_ptr = struct.unpack("<I", uc.mem_read(
                uc.reg_read(UC_X86_REG_ESP) + 4, 4))[0]
            if state["candidate_hit"]:
                # 0x968AA0 writes the triangle's +0x28 plane normal to
                # result+0x0c; 0xA3C250 reads that slot at 0xA3C3B3.
                uc.mem_write(out_ptr + 0xC, plane_normal)
                events.append("pick")
                uc.reg_write(UC_X86_REG_EAX, 1)
            else:
                uc.reg_write(UC_X86_REG_EAX, 0)
            esp = uc.reg_read(UC_X86_REG_ESP)
            ret = struct.unpack("<I", uc.mem_read(esp, 4))[0]
            uc.reg_write(UC_X86_REG_EIP, ret)
            uc.reg_write(UC_X86_REG_ESP, esp + 4 + 0x14)
            return

        if address in EVENT_STUBS:
            events.append(EVENT_STUBS[address])
            esp = uc.reg_read(UC_X86_REG_ESP)
            ret = struct.unpack("<I", uc.mem_read(esp, 4))[0]
            if address == 0x4DD940 or address == 0x4DD960:
                cleanup = 8
                uc.reg_write(UC_X86_REG_EAX, uc.reg_read(UC_X86_REG_ECX))
            elif address == 0xA362E0:
                cleanup = 8
            elif address == 0x5BDF40:
                cleanup = 4
                uc.reg_write(UC_X86_REG_EAX, 0)
            else:
                cleanup = 4
            uc.reg_write(UC_X86_REG_EIP, ret)
            uc.reg_write(UC_X86_REG_ESP, esp + cleanup)
            return

        if address in TIME_SITES:
            events.append("time")
            uc.reg_write(UC_X86_REG_EAX, time_now & 0xFFFFFFFF)
            uc.reg_write(UC_X86_REG_EIP, address + 6)
            uc.reg_write(UC_X86_REG_ESP, uc.reg_read(UC_X86_REG_ESP) + 4)
            return

        done = DEEP_DONE if (
            state["forced_deep"] or state["normal_z"] > state["wall_threshold"]
        ) else SHALLOW_DONE
        if state["candidate_hit"] and address == done:
            events.append("stop")
            uc.emu_stop()

    uc.hook_add(UC_HOOK_CODE, hook)
    return uc


def run_state(state):
    events = []
    out_ptr = OBJ_BASE + 0x7000
    obj = build_object(state, out_ptr)
    time_now = int(round(state.get("time_ms", -1)))
    trace = []
    uc = make_uc(state, time_now, events, trace)
    uc.mem_write(OBJ_BASE, bytes(obj))
    uc.mem_write(OUT_BASE, b"\x00" * 16)
    esp = 0x300F0000
    uc.mem_write(esp, struct.pack("<I", STOP_ADDR))
    uc.mem_write(esp + 4, struct.pack("<f", float(state["dt"])))
    uc.mem_write(esp + 8, struct.pack("<f", float(state["wall_threshold"])))
    out_arg = out_ptr if state["out_enabled"] else 0
    uc.mem_write(esp + 0xC, struct.pack("<I", out_arg))
    uc.reg_write(UC_X86_REG_ECX, OBJ_BASE)
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_EIP, FUNC)
    try:
        uc.emu_start(FUNC, STOP_ADDR, timeout=10_000_000, count=0)
    except UcError as exc:
        tail = " ".join(
            f"0x{a:x}/eax=0x{eax:x}/esp=0x{esp:x}/ecx=0x{ecx:x}"
            for a, eax, esp, ecx in trace
        )
        raise RuntimeError(f"{exc}; trace {tail}") from exc
    after = bytes(uc.mem_read(OBJ_BASE, OBJ_SIZE))

    def f(off):
        return struct.unpack_from("<f", after, off)[0]

    def i(off):
        return struct.unpack_from("<i", after, off)[0]

    out_flag = int.from_bytes(uc.mem_read(out_ptr, 1), "little") if out_arg else 0
    out_depth2 = read_f32(uc, out_ptr + 4) if out_arg else 0.0
    return {
        "pos_x": f(0xC0), "pos_y": f(0xC4), "pos_z": f(0xC8),
        "vel_cc": f(0xCC), "vel_d0": f(0xD0),
        "penetration": f(0xAEC),
        "out_flag": out_flag,
        "out_depth": out_depth2,
        "event_cooldown_ms": float(i(0xDCC)),
        "wall_count": i(0xDD0),
        "gauge": get_float_component(after, 0xAAC),
        "gauge_balance": get_float_component(after, 0xAA0),
        "wall_contact_flag": after[0xA9C],
        "gauge_active": after[0xE50],
        "miniboost_latch": after[0xADC],
        "yaw_steer": f(0xD4),
        "assist_flag": after[0xC74],
        "assist_strength": f(0xC78),
        "collision": 1 if state["candidate_hit"] else 0,
        "deep_wall": 1 if (
            state["candidate_hit"] and
            (state["forced_deep"] or state["normal_z"] > state["wall_threshold"])
        ) else 0,
        "shallow_wall": 1 if state["candidate_hit"] and not (
            state["forced_deep"] or state["normal_z"] > state["wall_threshold"]
        ) else 0,
        "events": events,
    }


def main():
    if len(sys.argv) != 3:
        print("usage: oracle.py states.json native.json")
        return 1
    with open(sys.argv[1], "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    states = payload.get("states", payload)
    results = []
    for index, state in enumerate(states):
        try:
            out = run_state(state)
            out["index"] = index
            results.append(out)
        except (UcError, RuntimeError) as exc:
            results.append({
                "index": index,
                "error": f"unicorn: {exc}",
            })
    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=1)
        fh.write("\n")
    errors = sum(1 for r in results if "error" in r)
    print(f"native oracle: {len(results) - errors}/{len(results)} states")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
