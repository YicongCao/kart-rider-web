/*
 * GF3044 P3-A Frida hook: capture vehicle-object state at the entry of the
 * lateral kernel (VA 0xA39040 = RVA 0x639040) and the longitudinal kernel
 * (VA 0xA387C0 = RVA 0x6387C0), plus module identity checks.
 *
 * Identity checks (flat dump file offset == RVA):
 *   - RVA 0xA39040 must start with 55 fc 81 c2 c0 01 00 00 89 95 30 ff ff ff eb 0a
 *     (task-mandated signature)
 *   - RVA 0x639040 must start with 55 8b ec 81 ec 44 02 00 00 (lateral kernel)
 *   - RVA 0x6387C0 must start with 55 8b ec 81 ec 10 01 00 00 (longitudinal kernel)
 * If a signature mismatches, the runner reports it and the caller must locate
 * the real function by byte signature before trusting offsets.
 *
 * Output: one JSON line per captured call, via send() to the Python runner.
 * Field names use the state-map convention (+0xNNN offsets of the GF3044
 * vehicle object; ECX = this at hook entry; dt = [ESP+4] for both thiscalls).
 */
"use strict";

const FIELD_BYTES = {
  b6b8: 0x6b8, b6b9: 0x6b9, b614: 0x614, b5a4: 0x5a4, b63c: 0x63c,
  b188: 0x188, ba74: 0xa74, ba88: 0xa88, ba9c: 0xa9c, badc: 0xadc,
  bb1c: 0xb1c, be7c: 0xe7c, be7d: 0xe7d, b1c0: 0x1c0, b580: 0x580,
  b1a8: 0x1a8, b938: 0x938, be00: 0xe00, ba7c: 0xa7c,
};
const FIELD_U32 = {
  u1d0: 0x1d0, u5a8: 0x5a8, u5b4: 0x5b4, u65c: 0x65c, u6e4: 0x6e4,
  u818: 0x818, ue70: 0xe70,
};
const FIELD_F32 = {
  f144: 0x144, f5b0: 0x5b0, f5b8: 0x5b8, f5bc: 0x5bc, f634: 0x634,
  f638: 0x638, f640: 0x640, f644: 0x644, f6bc: 0x6bc, f6c8: 0x6c8,
  f6ec: 0x6ec, f6f0: 0x6f0, f6f4: 0x6f4, f6f8: 0x6f8, f6fc: 0x6fc,
  f708: 0x708, f714: 0x714, f72c: 0x72c, f730: 0x730, f740: 0x740,
  f74c: 0x74c, f750: 0x750, f80c: 0x80c, f970: 0x970, fb0c: 0xb0c,
  fb38: 0xb38, fb44: 0xb44, fa00: 0xa00, fa04: 0xa04, fa10: 0xa10,
  fa20: 0xa20, fa24: 0xa24, fa28: 0xa28, fa2c: 0xa2c, fa30: 0xa30,
  fa34: 0xa34, fa5c: 0xa5c, fa60: 0xa60, fa70: 0xa70, fa78: 0xa78,
  fa8c: 0xa8c, fac4: 0xac4, fad0: 0xad0, fd4: 0xd4,
};
const FIELD_VEC3 = {
  va38: 0xa38, v9c8: 0x9c8, va50: 0xa50, va44: 0xa44, vc0: 0xc0,
  v5fc: 0x5fc, v608: 0x608,
};
const REC_BASES = { r0: 0xc98, r1: 0xcf0, r2: 0xd48 };

const KERNEL_LAT_RVA = 0x639040;
const KERNEL_LONG_RVA = 0x6387c0;
const SIG_RVA = 0xa39040;
const SIG = "55 fc 81 c2 c0 01 00 00 89 95 30 ff ff ff eb 0a";
const SIG_LAT = "55 8b ec 81 ec 44 02 00 00";
const SIG_LONG = "55 8b ec 81 ec 10 01 00 00";

function hexAt(addr, off, n) {
  return addr.add(off).readByteArray(n).toString("hex");
}

function bufToHex(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function findModule() {
  let mod = Process.getModuleByName("KartRider.exe");
  if (mod) return mod;
  for (const m of Process.enumerateModules()) {
    if (m.name.toLowerCase().indexOf("kartrider") >= 0) return m;
  }
  throw new Error("KartRider.exe module not found");
}

const mod = findModule();
const base = mod.base;
const sigRvaBytes = hexAt(base, SIG_RVA, 16);
const latBytes = hexAt(base, KERNEL_LAT_RVA, 8);
const longBytes = hexAt(base, KERNEL_LONG_RVA, 8);
const ident = {
  module: mod.name,
  base: base.toString(),
  size: mod.size,
  sigRva: sigRvaBytes,
  sigLat: latBytes,
  sigLong: longBytes,
  sigMatch: sigRvaBytes === SIG.replace(/ /g, ""),
  sigLatMatch: latBytes === SIG_LAT.replace(/ /g, ""),
  sigLongMatch: longBytes === SIG_LONG.replace(/ /g, ""),
};

let seq = 0;
let snapEvery = 0;

function applyConfig(msg) {
  if (msg && typeof msg.snapEvery === "number" && msg.snapEvery > 0) {
    snapEvery = msg.snapEvery;
  }
}

function readScalars(p, out) {
  for (const name of Object.keys(FIELD_BYTES)) out[name] = p.add(FIELD_BYTES[name]).readU8();
  for (const name of Object.keys(FIELD_U32)) out[name] = p.add(FIELD_U32[name]).readU32();
  for (const name of Object.keys(FIELD_F32)) out[name] = p.add(FIELD_F32[name]).readFloat();
  for (const name of Object.keys(FIELD_VEC3)) {
    const off = FIELD_VEC3[name];
    out[name] = [p.add(off).readFloat(), p.add(off + 4).readFloat(), p.add(off + 8).readFloat()];
  }
  for (const name of Object.keys(REC_BASES)) {
    const baseOff = REC_BASES[name];
    const arr = [];
    for (let i = 0; i < 22; i++) arr.push(p.add(baseOff + i * 4).readFloat());
    out[name] = arr;
  }
}

function capture(kind, thisPtr, dtPtr) {
  const out = {
    kind,
    seq: seq++,
    ms: Date.now(),
    this_: thisPtr.toString(),
    dt: dtPtr.readFloat(),
  };
  readScalars(thisPtr, out);
  if (snapEvery > 0 && kind === "lat" && seq % snapEvery === 0) {
    out.snap = bufToHex(thisPtr.readByteArray(0x1000));
  }
  send(out);
}

const latAddr = base.add(KERNEL_LAT_RVA);
const longAddr = base.add(KERNEL_LONG_RVA);

Interceptor.attach(latAddr, {
  onEnter(args) {
    try {
      const self = this.context.ecx;
      const esp = this.context.esp;
      capture("lat", self, esp.add(4));
    } catch (e) {
      send({ error: "lat " + String(e) });
    }
  },
});

Interceptor.attach(longAddr, {
  onEnter(args) {
    try {
      const self = this.context.ecx;
      const esp = this.context.esp;
      capture("long", self, esp.add(4));
    } catch (e) {
      send({ error: "long " + String(e) });
    }
  },
});

send({ ident });
send({ ready: true, lat: latAddr.toString(), long: longAddr.toString() });

recv("config", function (msg) {
  applyConfig(msg);
});
