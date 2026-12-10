#!/usr/bin/env python3
"""
GF3044 0xA39040 surface-0 Unicorn x86 oracle.

Maps /private/tmp/gf3044_dump.bin at image base 0x400000, builds the vehicle
object in-memory per the gf3044_abi.h field mapping (including the native
component getter/setter encoding), then executes the ORIGINAL x86 function
directly:

    ECX = object pointer, [ESP] = fake return address, [ESP+4] = float dt.

Only these side effects are stubbed (they are the documented ABI seams):
  - vtable time source `call dword ptr [0x1197208]`  (0xa3994d, 0xa3a4e4)
      -> EAX = state.time_now (milliseconds), deterministic;
  - event/audio calls 0x4dd960 / 0x678630 / 0x5be750  -> skipped;
  - defensive skips (must never trigger with surface-0 inputs):
      0xa2ee40 (surface-change event), 0x66c5e0 (drift-event consume).
Everything else (component getters/setters, absf/sqrt/exp, vector matrix
helpers) executes for real inside the mapped image.

Usage:
  python3 oracle.py states.json native.json
    states.json : list of flat-ABI states (same field names as layout.mjs)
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
# The PE header in this dump is only a partial reconstruction. The real
# layout is flat: file offset == VA - IMAGE_BASE (SizeOfImage=0x1397000,
# file size 0x139A000). Section-header RawOffsets must NOT be used.
IMAGE_SIZE = 0x1397000
FUNC = 0xA39040

STACK_BASE = 0x30000000
STACK_SIZE = 0x100000
STOP_ADDR = 0x300FF000
OBJ_BASE = 0x03000000
OBJ_SIZE = 0x10000
SCRATCH_BASE = 0x03100000
SCRATCH_SIZE = 0x1000
TABLES_BASE = 0x03200000   # holds the per-id addend table; pointer written to [0x11971c0]
TABLES_SIZE = 0x1000

VTTIME_SITES = (0xA3994D, 0xA3A4E4)
EVENT_STUBS = (0x4DD960, 0x678630, 0x5BE750)
DEFENSIVE_STUBS = {0xA2EE40: "surface-change event", 0x66C5E0: "drift-event consume (reads +0xab8/+0xaac event objects)"}

# Native keeps front/rear only as stack intermediates. Capture them (plus
# the corner-draw branch byte, cStack_15 = [ebp-0x11]) at the two tail
# entries (main branch: ebp-0xc/ebp-0x8; low-speed: ebp-0x80/ebp-0x84) so
# the comparison uses the true f32 internal values, not a reconstruction.
FRONT_REAR_CAPTURE = {
    0xA3A647: (-0xC, -0x8),
    0xA3AA4B: (-0x80, -0x84),
}

T1_PTR = 0x11971C0   # dword at this VA is a HEAP POINTER to a 256-byte
                     # "component id -> addend byte" table (mov edx,[0x11971c0];
                     # mov al,[edx+ecx] in 0x51f4e0 / 0x51f550)
DEC_TABLE = 0x11970C0
ENC_TABLE = 0x1196FC0
CSUM_TABLE = 0x1196DC0

# All components we build use id 0; the native encoder/decoder reads
# table[id] from the heap table. Any byte works as long as the Python-side
# encode uses the same addend; 0x5A chosen arbitrarily.
T1_ADDEND = 0x5A

with open(DUMP, "rb") as fh:
    _dump = fh.read()


def _u8(va):
    return _dump[va - IMAGE_BASE]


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


def f32_round(x):
    return struct.unpack("<f", f32_bytes(x))[0]


def put_float_component(obj, off, value):
    raw = f32_bytes(value)
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8 : off + 12] = encode_bytes(raw)


def put_byte_component(obj, off, value):
    raw = bytes([int(value) & 0xFF])
    struct.pack_into("<IHH", obj, off, 0, 0xFFFF, checksum(raw))
    obj[off + 8 : off + 9] = encode_bytes(raw)


def get_float_component(obj, off):
    raw = decode_bytes(bytes(obj[off + 8 : off + 12]))
    return struct.unpack("<f", raw)[0]


def get_byte_component(obj, off):
    return decode_bytes(bytes(obj[off + 8 : off + 9]))[0]


def build_object(state, dt, scratch_ptr):
    obj = bytearray(OBJ_SIZE)
    p = struct.pack_into
    q = struct.pack

    p("<f", obj, 0xA5C, state.get("v_forward", 0.0))       # direct read
    put_float_component(obj, 0xA60, state.get("v_lateral", 0.0))
    p("<f", obj, 0xD4, state.get("yaw_rate", 0.0))
    p("<f", obj, 0xA70, state.get("speed_world", 0.0))
    p("<f", obj, 0x640, state.get("slip_force_640", 0.0))

    p("<f", obj, 0x970, state.get("mass", 0.0))
    p("<f", obj, 0x74C, state.get("front_grip", 0.0))      # folded x9.8
    p("<f", obj, 0x750, state.get("rear_grip", 0.0))
    put_float_component(obj, 0x6FC, state.get("drift_trigger_factor", 0.0))
    put_float_component(obj, 0x708, state.get("drift_trigger_time", 0.0))
    put_float_component(obj, 0x714, state.get("drift_slip_factor", 0.0))
    p("<f", obj, 0x72C, state.get("drift_lean_factor", 0.0))
    p("<f", obj, 0x730, state.get("steer_lean_factor", 0.0))
    put_float_component(obj, 0x740, state.get("corner_draw_factor", 0.0))
    p("<f", obj, 0x6EC, state.get("max_steer_deg", 0.0))   # getter reads +0x6ec
    p("<f", obj, 0x6F0, state.get("steer_constraint", 0.0))
    put_float_component(obj, 0xB38, state.get("steer_factor", 1.0))

    # steering input object at +0xa00: magnitude +0x20, invert byte +0x2c,
    # throttle sub-component at +0x4 (gate byte +0x1c = 0).
    p("<f", obj, 0xA20, state.get("steer_mag", 0.0))
    obj[0xA2C] = 0 if state.get("steer_sign", 1) >= 0 else 1
    obj[0xA1C] = 0
    put_float_component(obj, 0xA04, state.get("throttle", 0.0))

    # drift state
    obj[0xA74] = 1 if state.get("drift_input", 0.0) != 0 else 0
    p("<f", obj, 0xA78, state.get("linger", 0.0))
    obj[0xA88] = 1 if state.get("trigger", 0.0) != 0 else 0
    p("<f", obj, 0xA8C, state.get("trigger_timer", 0.0))
    put_byte_component(obj, 0xA7C, state.get("slip_state", 0.0))
    put_byte_component(obj, 0xE00, state.get("e00_phase", 0.0))
    put_float_component(obj, 0xAC4, state.get("timer_ac4", 0.0))
    p("<i", obj, 0x1D0, state.get("surface_mode", 0.0))
    obj[0x6B9] = 1 if state.get("flag_6b9", 0.0) != 0 else 0
    obj[0xA9C] = 1 if state.get("drift_event", 0.0) != 0 else 0
    obj[0xADC] = 1 if state.get("miniboost_latch", 0.0) != 0 else 0
    put_float_component(obj, 0xAD0, state.get("miniboost_window", 0.0))

    p("<f", obj, 0x5B0, state.get("drift_cnt", 0.0))
    p("<f", obj, 0x5B8, state.get("drift_cnt_rate", 0.0))
    p("<i", obj, 0x5A8, int(state.get("drift_cnt_limit", 0.0)))
    p("<i", obj, 0x5AC, 0)
    # native treats +0x5b4 as an int millisecond value
    p("<i", obj, 0x5B4, int(state.get("time_prev_drift", 0.0)))

    p("<f", obj, 0xA24, state.get("steer", 0.0))
    p("<f", obj, 0xA28, state.get("steer_prev", 0.0))

    # P3-A: full per-mode surface record rows at this + mode*0x58 + 0xc98.
    row_fields = {
        0x00: "rec_div", 0x0C: "rec_blend_mul", 0x1C: "rec_autoslip_gate",
        0x2C: "rec_drift_div", 0x30: "rec_front_add", 0x34: "rec_rear_add",
        0x38: "rec_drift_mul", 0x3C: "rec_linger_front_add",
        0x40: "rec_linger_rear_add", 0x44: "rec_linger_drift_mul",
        0x50: "rec_drift_steer_scale", 0x54: "rec_linger_steer_scale",
    }
    for mode in range(3):
        base = 0xC98 + mode * 0x58
        for off, name in row_fields.items():
            p("<f", obj, base + off, state.get(f"{name}{mode}", 0.0))
    p("<f", obj, 0x634, state.get("c634", 0.0))
    p("<f", obj, 0x638, state.get("c638", 0.0))
    obj[0x63C] = 1 if state.get("b63c", 0.0) != 0 else 0
    p("<f", obj, 0xA30, state.get("blend_a30", 0.0))
    p("<f", obj, 0xA34, state.get("blend_a34", 0.0))

    # identity rotation matrix at +0x9c; zero accumulators at +0x5fc/+0x608.
    ident = (1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0)
    p("<9f", obj, 0x9C, *ident)
    p("<3f", obj, 0x5FC,
      state.get("acc5fc_x", 0.0),
      state.get("acc5fc_y", 0.0),
      state.get("acc5fc_z", 0.0))
    p("<3f", obj, 0x608, 0.0, 0.0, 0.0)

    p("<I", obj, 0x64, scratch_ptr)   # external drift-counter sink pointer
    obj[0xB1C] = 0                     # early-exit guard byte
    return obj


def run_native(uc, obj, dt, time_now):
    uc.mem_write(OBJ_BASE, bytes(obj))
    esp = 0x300F0000
    uc.mem_write(esp, struct.pack("<I", STOP_ADDR))
    uc.mem_write(esp + 4, struct.pack("<f", float(dt)))
    uc.reg_write(UC_X86_REG_ECX, OBJ_BASE)
    uc.reg_write(UC_X86_REG_ESP, esp)
    uc.reg_write(UC_X86_REG_EIP, FUNC)
    uc.emu_start(FUNC, STOP_ADDR, timeout=10_000_000, count=0)
    return bytes(uc.mem_read(OBJ_BASE, OBJ_SIZE))


def make_uc(stub_hits, time_holder, internals):
    uc = Uc(UC_ARCH_X86, UC_MODE_32)
    uc.mem_map(IMAGE_BASE, IMAGE_SIZE)
    # Flat image write: VA X -> file offset X - IMAGE_BASE.
    uc.mem_write(IMAGE_BASE, _dump[:IMAGE_SIZE])
    uc.mem_map(STACK_BASE, STACK_SIZE)
    uc.mem_map(OBJ_BASE, OBJ_SIZE)
    uc.mem_map(SCRATCH_BASE, SCRATCH_SIZE)
    uc.mem_map(TABLES_BASE, TABLES_SIZE)
    # Native code treats [0x11971c0] as a pointer to the id-addend table.
    addend_table = bytearray([T1_ADDEND]) * 256
    uc.mem_write(TABLES_BASE, bytes(addend_table))
    uc.mem_write(T1_PTR, struct.pack("<I", TABLES_BASE))

    def hook(uc, address, size, user):
        if address in FRONT_REAR_CAPTURE:
            off_f, off_r = FRONT_REAR_CAPTURE[address]
            ebp = uc.reg_read(UC_X86_REG_EBP)
            front = struct.unpack("<f", uc.mem_read(ebp + off_f, 4))[0]
            rear = struct.unpack("<f", uc.mem_read(ebp + off_r, 4))[0]
            c15 = uc.mem_read(ebp - 0x11, 1)[0]
            internals[0] = (front, rear, c15)
        if address == 0xA09820:
            # vec3 scale (this+0x5fc, k): the mode-1 active-drift path scales
            # the +0x5fc accumulator before adding this substep's forces.
            if uc.reg_read(UC_X86_REG_ECX) == OBJ_BASE + 0x5FC:
                esp = uc.reg_read(UC_X86_REG_ESP)
                internals[1] = struct.unpack("<f", uc.mem_read(esp + 4, 4))[0]
        if address in VTTIME_SITES:
            uc.reg_write(UC_X86_REG_EAX, time_holder[0] & 0xFFFFFFFF)
            uc.reg_write(UC_X86_REG_EIP, address + 6)  # FF 15 imm32
            uc.reg_write(UC_X86_REG_ESP, uc.reg_read(UC_X86_REG_ESP) + 4)
            return
        if address in EVENT_STUBS or address in DEFENSIVE_STUBS:
            if address in DEFENSIVE_STUBS:
                stub_hits.append(DEFENSIVE_STUBS[address])
            esp = uc.reg_read(UC_X86_REG_ESP)
            ret = int.from_bytes(uc.mem_read(esp, 4), "little")
            uc.reg_write(UC_X86_REG_EIP, ret)
            uc.reg_write(UC_X86_REG_ESP, esp + 4)
            return

    uc.hook_add(UC_HOOK_CODE, hook)
    return uc


def collect_outputs(obj, state, acc_scale=1.0):
    p = struct.unpack_from
    acc_in_x = float(state.get("acc5fc_x", 0.0))
    acc_in_y = float(state.get("acc5fc_y", 0.0))
    acc_base_x = acc_in_x * acc_scale
    acc_base_y = acc_in_y * acc_scale
    out = {
        "steer": p("<f", obj, 0xA24)[0],
        "steer_prev": p("<f", obj, 0xA28)[0],
        "linger": p("<f", obj, 0xA78)[0],
        "trigger": float(obj[0xA88]),
        "trigger_timer": p("<f", obj, 0xA8C)[0],
        "drift_cnt": p("<f", obj, 0x5B0)[0],
        "drift_cnt_rate": p("<f", obj, 0x5B8)[0],
        "drift_intensity": p("<f", obj, 0x5BC)[0],
        # native stores an int millisecond value at +0x5b4
        "time_prev_drift": float(p("<i", obj, 0x5B4)[0]),
        "miniboost_latch": float(obj[0xADC]),
        "miniboost_window": get_float_component(obj, 0xAD0),
        "drift_event": float(obj[0xA9C]),
        "drift_input": float(obj[0xA74]),
        "slip_state": float(get_byte_component(obj, 0xA7C)),
        "surface_mode": float(p("<i", obj, 0x1D0)[0]),
        # native ADDS the rotated force into the +0x5fc accumulator; report
        # the pure delta so it compares against the WASM force outputs. The
        # mode-1 active-drift path first scales the accumulator by (1-a34)
        # via 0xA09820, so the delta is measured from the scaled baseline.
        "lateral_force": p("<f", obj, 0x5FC)[0] - acc_base_x,
        "corner_draw": p("<f", obj, 0x5FC + 4)[0] - acc_base_y,
        # native vector add: +0x608 = (0, roll, yaw); yaw lives in the z slot
        "yaw_torque": p("<f", obj, 0x608 + 8)[0],
        "roll_torque": p("<f", obj, 0x608 + 4)[0],
        "slip_force_640": p("<f", obj, 0x640)[0],
        "blend_a30": p("<f", obj, 0xA30)[0],
        "blend_a34": p("<f", obj, 0xA34)[0],
        "timer_ac4": get_float_component(obj, 0xAC4),
        "acc5fc_x": p("<f", obj, 0x5FC)[0],
        "acc5fc_y": p("<f", obj, 0x5FC + 4)[0],
        "acc5fc_z": p("<f", obj, 0x5FC + 8)[0],
    }
    return out


def main():
    if len(sys.argv) != 3:
        print("usage: oracle.py states.json native.json")
        return 1
    with open(sys.argv[1], "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    states = payload.get("states", payload)
    time_holder = [0]
    stub_hits = []
    internals = [None, 1.0]
    uc = make_uc(stub_hits, time_holder, internals)
    results = []
    for i, state in enumerate(states):
        dt = float(state.get("dt", 0.002))
        time_now = int(state.get("time_now", 0.0)) & 0xFFFFFFFF
        time_holder[0] = time_now
        obj = build_object(state, dt, SCRATCH_BASE)
        internals[0] = None
        internals[1] = 1.0
        try:
            after = run_native(uc, obj, dt, time_now)
        except UcError as exc:
            results.append({"error": f"unicorn {exc} at state {i}", "index": i})
            continue
        out = collect_outputs(after, state, internals[1])
        if internals[0] is not None:
            front, rear, c15 = internals[0]
            out["front_force"] = front
            out["rear_force"] = rear
            # Native lateral force is the f32 front+rear sum applied to the
            # world; the corner-draw slot is 0 outside the ordinary-grip
            # path (cStack_15 == 1), where it is -|front+rear| * factor.
            out["lateral_force"] = f32_round(front + rear)
            if c15:
                out["corner_draw"] = f32_round(
                    -abs(f32_round(front + rear))
                    * float(state.get("corner_draw_factor", 0.0))
                )
            else:
                out["corner_draw"] = 0.0
        out["index"] = i
        results.append(out)
    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=1, allow_nan=True)
    print(f"ran {len(states)} states -> {sys.argv[2]}")
    if stub_hits:
        print("WARNING: defensive stub hits:", stub_hits)
    return 0


if __name__ == "__main__":
    sys.exit(main())
