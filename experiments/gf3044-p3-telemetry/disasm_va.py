"""Disassemble a few VAs in a live P3563 process (read-only)."""
import argparse
import json

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
for (const address of ADDRESSES) {
  const p = ptr(address);
  const insns = [];
  let cursor = p;
  for (let i = 0; i < COUNT; i++) {
    try {
      const insn = Instruction.parse(cursor);
      insns.push(insn.toString());
      cursor = insn.next;
    } catch (e) {
      insns.push("ERR " + String(e));
      break;
    }
  }
  let hex = "";
  try {
    const bytes = new Uint8Array(p.readByteArray(64));
    for (const b of bytes) hex += b.toString(16).padStart(2, "0") + " ";
  } catch (e) {
    hex = "ERR";
  }
  send({address: p.toString(), rva: p.sub(mod.base).toString(16),
        hex: hex.trim(), insns: insns});
}
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--va", action="append", required=True)
    parser.add_argument("--count", type=int, default=40)
    args = parser.parse_args()
    addresses = ",".join(str(int(value, 16)) for value in args.va)
    source = JS.replace("ADDRESSES", "[" + addresses + "]").replace(
        "COUNT", str(args.count)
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
