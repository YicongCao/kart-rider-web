"""Dump a P3563 vftable and disassemble each code slot (read-only).

Usage on nvidia-yes:
  python dump_vtable.py --pid 11904 --vtable 0x13d509c --slots 48
"""
import argparse
import json

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
const vtable = ptr(VTABLE);
const slots = SLOTS;
send({kind: "vtable", address: vtable.toString(),
      rva: vtable.sub(mod.base).toString(16),
      before4: vtable.sub(4).readPointer().toString(),
      before4Rva: vtable.sub(4).readPointer().sub(mod.base).toString(16)});

for (let i = 0; i < slots; i++) {
  const slot = vtable.add(i * 4);
  let target = null;
  try {
    target = slot.readPointer();
  } catch (e) {
    send({kind: "slot", index: i, error: String(e)});
    break;
  }
  const record = {
    kind: "slot",
    index: i,
    slot: slot.toString(),
    target: target.toString(),
    targetRva: target.sub(mod.base).toString(16),
  };
  const range = Process.findRangeByAddress(target);
  record.protection = range ? range.protection : "?";
  if (range && range.protection.indexOf("x") >= 0) {
    const insns = [];
    let p = target;
    for (let j = 0; j < 12; j++) {
      try {
        const insn = Instruction.parse(p);
        insns.push(insn.toString());
        p = insn.next;
      } catch (e) {
        break;
      }
    }
    record.disasm = insns;
  }
  send(record);
}
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--vtable", required=True)
    parser.add_argument("--slots", type=int, default=48)
    args = parser.parse_args()

    source = JS.replace("VTABLE", args.vtable).replace("SLOTS", str(args.slots))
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
