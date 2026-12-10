"""Scan all readable P3563 memory for objects whose first dword is a vftable."""
import argparse
import json

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
const vtable = ptr(VTABLE);
const pattern = [];
let value = parseInt(VTABLE, 16);
for (let i = 0; i < 4; i++) {
  pattern.push((value & 0xff).toString(16).padStart(2, "0"));
  value = Math.floor(value / 256);
}
const ranges = Process.enumerateRanges("r--");
let hits = [];
for (const range of ranges) {
  try {
    hits = hits.concat(Memory.scanSync(range.base, range.size,
                                        pattern.join(" ")));
  } catch (e) {}
  if (hits.length >= 40) break;
}
send({kind: "scan", vtable: vtable.toString(), count: hits.length});
for (const hit of hits.slice(0, 40)) {
  const record = {
    kind: "instance",
    address: hit.address.toString(),
    rva: hit.address.sub(mod.base).toString(16),
    rangeBase: Process.findRangeByAddress(hit.address).base.toString(),
  };
  try {
    const bytes = new Uint8Array(hit.address.readByteArray(SIZE));
    let hex = "";
    for (const b of bytes) hex += b.toString(16).padStart(2, "0");
    record.hex = hex;
    const floats = [];
    for (let off = 0; off + 4 <= SIZE; off += 4) {
      const f = hit.address.add(off).readFloat();
      floats.push({off: off, value: Number.isFinite(f) ? f : null});
    }
    record.floats = floats;
  } catch (e) {
    record.error = String(e);
  }
  send(record);
}
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--vtable", default="0x125ac3c")
    parser.add_argument("--size", type=lambda value: int(value, 0), default=0xBC)
    args = parser.parse_args()
    source = (
        JS.replace("VTABLE", args.vtable)
        .replace("SIZE", str(args.size))
    )

    session = frida.attach(args.pid)
    script = session.create_script(source)

    def on_message(message, data):
        if message.get("type") == "send":
            print(json.dumps(message["payload"], ensure_ascii=False))
        else:
            print(json.dumps(message, ensure_ascii=False))

    script.on("message", on_message)
    script.load()
    session.detach()


if __name__ == "__main__":
    main()
