"""Read the P3563 ChaseCameraman singleton and dump its raw state (read-only)."""
import argparse
import json

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
const slot = ptr(SLOT);
const instance = slot.readPointer();
const record = {
  kind: "camera",
  slot: slot.toString(),
  slotRva: slot.sub(mod.base).toString(16),
  instance: instance.toString(),
  instanceRva: instance.compare(mod.base) >= 0
      ? instance.sub(mod.base).toString(16) : "heap",
};
if (!instance.isNull()) {
  record.vtable = instance.readPointer().toString();
  record.vtableRva = instance.readPointer().sub(mod.base).toString(16);
  const bytes = new Uint8Array(instance.readByteArray(SIZE));
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  record.hex = hex;
  const floats = [];
  for (let off = 0; off + 4 <= SIZE; off += 4) {
    try {
      const value = instance.add(off).readFloat();
      floats.push({off: off, value: Number.isFinite(value) ? value : null});
    } catch (e) {}
  }
  record.floats = floats;
}
send(record);

const globals = [];
for (let off = -0x20; off <= 0x20; off += 4) {
  try {
    const address = slot.add(off);
    globals.push({rva: address.sub(mod.base).toString(16),
                  value: address.readPointer().toString()});
  } catch (e) {}
}
send({kind: "globals", globals: globals});
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--slot", default="0x13f0984")
    parser.add_argument("--size", type=lambda value: int(value, 0), default=0xBC)
    args = parser.parse_args()
    source = JS.replace("SLOT", args.slot).replace("SIZE", str(args.size))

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
