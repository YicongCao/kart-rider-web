/*
 * P3563 build-aware Frida hook for the drift/tyre kernel.
 *
 * P3563 addresses in work/rea/*.md are absolute VAs (image base 0x400000):
 *   0xB53F80  lateral force / trigger / linger / surface kernel
 *   0xB48960  drift press/release entry (two stack args)
 *
 * The GF3044 identity check is kept so the same runner can prove that the
 * loaded process is not a GF3044 build.  A P3563 kernel prologue mismatch is
 * fatal: the runner records the ident and refuses to hook.
 *
 * Read-only: this script never writes process memory.
 */
"use strict";

const P3563_KERNEL = 0xb53f80;
const P3563_ENTRY = 0xb48960;
const P3563_KERNEL_SIG = "55 8b ec 81 ec 44 02 00 00";
const P3563_ENTRY_SIG = "55 8b ec 83 ec 0c 89 4d fc 8b 4d fc 81 c1 8c 0e 00 00";
const GF3044_SIG = "55 fc 81 c2 c0 01 00 00 89 95 30 ff ff ff eb 0a";
const GF3044_RVA = 0xa39040;
const SNAP_SIZE_DEFAULT = 0x1000;
const SUBSTEP_MS = 2;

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
const kernelPtr = ptr(P3563_KERNEL);
const entryPtr = ptr(P3563_ENTRY);

const ident = {
  build: "P3563",
  module: mod.name,
  base: base.toString(),
  size: mod.size,
  pid: Process.id,
  arch: Process.arch,
  kernelVa: kernelPtr.toString(),
  kernelBytes: hexAt(kernelPtr, 16),
  kernelSigMatch: hexAt(kernelPtr, P3563_KERNEL_SIG.split(" ").length) === P3563_KERNEL_SIG,
  entryVa: entryPtr.toString(),
  entryBytes: hexAt(entryPtr, 32),
  entrySigMatch:
    hexAt(entryPtr, P3563_ENTRY_SIG.split(" ").length) === P3563_ENTRY_SIG,
  gf3044Rva: "0x" + GF3044_RVA.toString(16),
  gf3044BytesAtRva: hexAt(base.add(GF3044_RVA), 16),
  gf3044SigMatch:
    hexAt(base.add(GF3044_RVA), GF3044_SIG.split(" ").length) === GF3044_SIG,
  snapshotSize: SNAP_SIZE_DEFAULT,
};

send({ ident });

if (!ident.kernelSigMatch || !ident.entrySigMatch) {
  send({
    error: "P3563 prologue mismatch; refusing to hook",
    kernelSigMatch: ident.kernelSigMatch,
    entrySigMatch: ident.entrySigMatch,
  });
} else {
  let seq = 0;
  let snapEvery = 50; // 100 ms at the native 2 ms substep.
  let snapSize = SNAP_SIZE_DEFAULT;

  function applyConfig(msg) {
    if (!msg) return;
    if (typeof msg.snapEvery === "number" && msg.snapEvery >= 0) {
      snapEvery = msg.snapEvery;
    }
    if (typeof msg.snapSize === "number" && msg.snapSize > 0) {
      snapSize = Math.min(msg.snapSize, 0x4000);
    }
  }

  function readSurfaceRows(p) {
    const rows = [];
    for (let mode = 0; mode < 3; mode++) {
      const row = [];
      const off = 0xd20 + mode * 0x58;
      for (let i = 0; i < 22; i++) row.push(f32(p, off + i * 4));
      rows.push(row);
    }
    return rows;
  }

  function captureKernel(thisPtr, dt) {
    const out = {
      kind: "p3563",
      build: "P3563",
      seq: seq++,
      ms: Date.now(),
      this_: thisPtr.toString(),
      dt,
      // world transform / motion
      pos: vec3(thisPtr, 0x90),
      vel: vec3(thisPtr, 0xc0),
      up: vec3(thisPtr, 0xab8),
      right: vec3(thisPtr, 0xac4),
      fwd: vec3(thisPtr, 0xad0),
      v_fwd: f32(thisPtr, 0xadc),
      v_lat: f32(thisPtr, 0xae0),
      speed: f32(thisPtr, 0xaf0),
      yaw_rate: f32(thisPtr, 0xd4),
      steer_raw: f32(thisPtr, 0xaa0),
      steer_rad: f32(thisPtr, 0xaa4),
      // drift state machine
      surface: u8(thisPtr, 0x1d0),
      drift_input: u8(thisPtr, 0xaf4),
      trigger_window: u8(thisPtr, 0xb08),
      entry_was_forward: u8(thisPtr, 0xb5c),
      linger: f32(thisPtr, 0xaf8),
      trigger_timer: f32(thisPtr, 0xb0c),
      surface_linger: f32(thisPtr, 0x65c),
      flag6e4: u8(thisPtr, 0x6e4),
      flag6e5: u8(thisPtr, 0x6e5),
      flag6e6: u8(thisPtr, 0x6e6),
      // kart spec / force gains
      mass: f32(thisPtr, 0x660),
      weight: f32(thisPtr, 0x9f0),
      max_steer_deg: f32(thisPtr, 0x718),
      steer_constraint: f32(thisPtr, 0x71c),
      drift_trigger_factor: f32(thisPtr, 0x728),
      drift_trigger_time: f32(thisPtr, 0x734),
      drift_slip_factor: f32(thisPtr, 0x740),
      drift_escape_force: f32(thisPtr, 0x74c),
      drift_lean_factor: f32(thisPtr, 0x758),
      steer_lean_factor: f32(thisPtr, 0x75c),
      corner_draw_factor: f32(thisPtr, 0x76c),
      front_grip: f32(thisPtr, 0x778),
      rear_grip: f32(thisPtr, 0x77c),
      // GF3044-named offsets are captured raw only; P3563 layout differs.
      raw_b614: u8(thisPtr, 0x614),
      raw_b6b9: u8(thisPtr, 0x6b9),
      raw_b80c: f32(thisPtr, 0x80c),
      raw_b818: u32(thisPtr, 0x818),
      raw_b640: f32(thisPtr, 0x640),
      raw_b5a4: u8(thisPtr, 0x5a4),
      raw_be70: u32(thisPtr, 0xe70),
      raw_b144: f32(thisPtr, 0x144),
      raw_b6f4: f32(thisPtr, 0x6f4),
      raw_b6f8: f32(thisPtr, 0x6f8),
      surface_rows: readSurfaceRows(thisPtr),
    };
    if (snapEvery > 0 && seq % snapEvery === 0) {
      out.snap = bufToHex(thisPtr.readByteArray(snapSize));
    }
    send(out);
  }

  Interceptor.attach(kernelPtr, {
    onEnter() {
      try {
        const self = this.context.ecx;
        const esp = this.context.esp;
        captureKernel(self, esp.add(4).readFloat());
      } catch (e) {
        send({ error: "kernel " + String(e) });
      }
    },
  });

  Interceptor.attach(entryPtr, {
    onEnter() {
      try {
        const self = this.context.ecx;
        const esp = this.context.esp;
        send({
          kind: "drift_entry",
          build: "P3563",
          seq: seq++,
          ms: Date.now(),
          this_: self.toString(),
          arg0: esp.add(4).readS32(),
          surface: u8(self, 0x1d0),
          drift_input: u8(self, 0xaf4),
          trigger_window: u8(self, 0xb08),
          linger: f32(self, 0xaf8),
          trigger_timer: f32(self, 0xb0c),
          surface_linger: f32(self, 0x65c),
          speed: f32(self, 0xaf0),
        });
      } catch (e) {
        send({ error: "entry " + String(e) });
      }
    },
  });

  send({
    ready: true,
    kernel: kernelPtr.toString(),
    entry: entryPtr.toString(),
    substepMs: SUBSTEP_MS,
    snapshotSize: snapSize,
  });

  recv("config", applyConfig);
}
