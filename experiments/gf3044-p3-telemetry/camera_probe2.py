"""Probe the P3563 DriveCameraman update output layout (read-only).

The camera update is the vtable slot-10 method at 0xB85FB0.  It receives
(this, now_ms, out_pos*, out_orientation*, out_fov*) and is called about
41 times per second while a race is running.  This probe dumps the raw
output buffers plus the first 0x100 bytes of the instance so the layout
can be identified before the JSONL hook is written.
"""
import argparse
import json
import time

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
const update = ptr(0xb85fb0);
const ident = {
  build: "P3563",
  module: mod.name,
  base: mod.base.toString(),
  size: mod.size,
  update: update.toString(),
  updateBytes: Array.from(new Uint8Array(update.readByteArray(16)))
    .map((b) => b.toString(16).padStart(2, "0")).join(" "),
};
send({kind: "ident", ident: ident});

function hex(p, n) {
  const bytes = new Uint8Array(p.readByteArray(n));
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function floats(p, n) {
  const out = [];
  for (let off = 0; off < n; off += 4) out.push(p.add(off).readFloat());
  return out;
}

let seq = 0;
Interceptor.attach(update, {
  onEnter() {
    this.self = this.context.ecx;
    this.now = this.context.esp.add(4).readU32();
    this.outPos = this.context.esp.add(8).readPointer();
    this.outOri = this.context.esp.add(12).readPointer();
    this.outFov = this.context.esp.add(16).readPointer();
  },
  onLeave() {
    if (seq >= 8) return;
    try {
      send({
        kind: "camera_probe",
        seq: seq,
        now: this.now,
        this_: this.self.toString(),
        vtable: this.self.readPointer().toString(),
        state: hex(this.self, 0x100),
        stateFloats: floats(this.self, 0x100),
        outPosHex: hex(this.outPos, 0x20),
        outPos: floats(this.outPos, 0x20),
        outOriHex: hex(this.outOri, 0x90),
        outOri: floats(this.outOri, 0x90),
        outFovHex: hex(this.outFov, 0x10),
        outFov: floats(this.outFov, 0x10),
      });
      seq += 1;
    } catch (e) {
      send({kind: "error", error: String(e)});
    }
  },
});
send({kind: "ready", update: update.toString()});
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--seconds", type=float, default=3.0)
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    session = frida.attach(args.pid)
    script = session.create_script(JS)
    lines = []

    def on_message(message, data):
        if message.get("type") == "send":
            lines.append(message["payload"])
            print(json.dumps(message["payload"], ensure_ascii=False)[:2000], flush=True)
        else:
            print(json.dumps(message, ensure_ascii=False), flush=True)

    script.on("message", on_message)
    script.load()
    time.sleep(args.seconds)
    session.detach()
    if args.out:
        with open(args.out, "w", encoding="utf8") as fh:
            for payload in lines:
                fh.write(json.dumps(payload, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
