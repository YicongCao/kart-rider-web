/*
 * P3563 DriveCameraman + kart kernel capture (read-only).
 *
 * Camera class identification (P3563 runtime, image base 0x400000):
 *   class string "DriveCameraman" in class-name table
 *   registration wrapper 0xB90540
 *   factory              0xB901F0
 *   ctor                 0xB85E20   (object size 0xF0)
 *   vftable              0x125ABF8
 *   per-frame update     0xB85FB0   (vtable slot 10)
 *   update args          this=ECX, [esp+4]=now_ms,
 *                        [esp+8]=out_pos*, [esp+0xC]=out_orientation*,
 *                        [esp+0x10]=out_fov*
 *
 * The GF3044 class at 0xA74850 is ChaseCameraman and is not the same
 * class/ABI; P3563 names the running camera DriveCameraman.  Treat this
 * as a behavioural proxy, never as a GF3044 bit-exact oracle.
 *
 * out_orientation is an orthonormal 3x3 matrix (9 f32).  Empirical
 * convention at the start line: row 0 is the camera up axis (world -X),
 * row 1 is the camera back axis, row 2 is the camera right axis.  The
 * raw matrix is sent unchanged so downstream consumers can choose their
 * own convention.
 */
"use strict";

const CAM_UPDATE = 0xb85fb0;
const CAM_VTABLE = 0x125abf8;
const CAM_UPDATE_SIG =
  "55 8b ec 81 ec cc 03 00 00 56 57 89 4d fc c7 45";
const CAM_UPDATE_RVA = "785fb0";
const CAM_VTABLE_RVA = "e5abf8";
const CAM_INSTANCE_SIZE = 0xf0;

function hexAt(addr, n) {
  return Array.from(new Uint8Array(addr.readByteArray(n)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ");
}

function bufToHex(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function f32(p, off) {
  return p.add(off).readFloat();
}

function u8(p, off) {
  return p.add(off).readU8();
}

function u32(p, off) {
  return p.add(off).readU32();
}

function vec3(p, off) {
  return [f32(p, off), f32(p, off + 4), f32(p, off + 8)];
}

const mod = Process.getModuleByName("KartRider.exe");
const base = mod.base;
const updatePtr = ptr(CAM_UPDATE);
const updateBytes = hexAt(updatePtr, 16);

const ident = {
  kind: "camera_ident",
  build: "P3563",
  role: "behavioural_proxy_for_GF3044",
  module: mod.name,
  base: base.toString(),
  size: mod.size,
  pid: Process.id,
  message: "DriveCameraman (P3563), not GF3044 ChaseCameraman",
  update: updatePtr.toString(),
  updateRva: CAM_UPDATE_RVA,
  updateBytes: updateBytes,
  updateSigMatch: updateBytes === CAM_UPDATE_SIG,
  vtable: ptr(CAM_VTABLE).toString(),
  vtableRva: CAM_VTABLE_RVA,
  instanceSize: CAM_INSTANCE_SIZE,
};

const vtableSlots = [];
for (let i = 0; i < 32; i++) {
  try {
    const slot = ptr(CAM_VTABLE).add(i * 4);
    const target = slot.readPointer();
    vtableSlots.push({
      index: i,
      slot: slot.toString(),
      target: target.toString(),
      targetRva: target.sub(base).toString(16),
    });
  } catch (e) {
    vtableSlots.push({index: i, error: String(e)});
  }
}
ident.vtableSlots = vtableSlots;
send(ident);

if (!ident.updateSigMatch) {
  send({
    kind: "camera_error",
    error: "DriveCameraman update prologue mismatch; refusing to hook",
    updateBytes: updateBytes,
  });
} else {
  let seq = 0;
  let vtableChecked = false;
  let instance = null;

  function cameraRow(self, now, outPos, outOri, outFov) {
    const tail = [];
    for (let off = 0x90; off < 0xf0; off += 4) tail.push(f32(self, off));
    return {
      kind: "camera",
      build: "P3563",
      seq: seq++,
      ms: Date.now(),
      now: now,
      this_: self.toString(),
      vtable: self.readPointer().toString(),
      pos: vec3(outPos, 0),
      orientation: [
        f32(outOri, 0), f32(outOri, 4), f32(outOri, 8),
        f32(outOri, 12), f32(outOri, 16), f32(outOri, 20),
        f32(outOri, 24), f32(outOri, 28), f32(outOri, 32),
      ],
      fov: f32(outFov, 0),
      tail: tail,
      flags: {
        d0: u8(self, 0xd0),
        d1: u8(self, 0xd1),
        c8: u32(self, 0xc8),
        cc: u32(self, 0xcc),
        b8: f32(self, 0xb8),
        bc: f32(self, 0xbc),
        c0: f32(self, 0xc0),
        c4: f32(self, 0xc4),
        d4: f32(self, 0xd4),
        d8: f32(self, 0xd8),
        dc: f32(self, 0xdc),
        e0: f32(self, 0xe0),
        e4: f32(self, 0xe4),
        e8: f32(self, 0xe8),
        ec: f32(self, 0xec),
      },
      inst: bufToHex(self.readByteArray(CAM_INSTANCE_SIZE)),
    };
  }

  Interceptor.attach(updatePtr, {
    onEnter() {
      this.self = this.context.ecx;
      this.now = this.context.esp.add(4).readU32();
      this.outPos = this.context.esp.add(8).readPointer();
      this.outOri = this.context.esp.add(12).readPointer();
      this.outFov = this.context.esp.add(16).readPointer();
    },
    onLeave() {
      try {
        if (!vtableChecked) {
          vtableChecked = true;
          instance = this.self;
          send({
            kind: "camera_instance",
            instance: instance.toString(),
            vtable: instance.readPointer().toString(),
            vtableRva: instance.readPointer().sub(base).toString(16),
            matchesStaticVtable:
              instance.readPointer().equals(ptr(CAM_VTABLE)),
          });
        }
        send(cameraRow(this.self, this.now, this.outPos, this.outOri, this.outFov));
      } catch (e) {
        send({kind: "camera_error", error: String(e)});
      }
    },
  });

  send({
    kind: "camera_ready",
    update: updatePtr.toString(),
    instance: instance ? instance.toString() : null,
  });
}
