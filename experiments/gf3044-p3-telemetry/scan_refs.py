"""Find 32-bit pointer references to addresses in a live P3563 process.

Usage on nvidia-yes:
  python scan_refs.py --pid 11904 --target 0x125af34 --target 0x13d50a8

For executable hits the script also emits the surrounding x86 instructions.
Read-only: it never writes to the target process.
"""
import argparse
import json

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
const targets = TARGETS;
send({kind: "module", base: mod.base.toString(), size: mod.size});

function le32(value) {
  const bytes = [];
  let v = value;
  for (let i = 0; i < 4; i++) {
    bytes.push((v & 0xff).toString(16).padStart(2, "0"));
    v = Math.floor(v / 256);
  }
  return bytes.join(" ");
}

function disasm(addr) {
  const out = [];
  let p = addr.sub(0x18);
  for (let i = 0; i < 14; i++) {
    try {
      const insn = Instruction.parse(p);
      out.push({address: p.toString(), text: insn.toString()});
      p = insn.next;
    } catch (e) {
      break;
    }
  }
  return out;
}

const ranges = Process.enumerateRanges("r--");
for (const target of targets) {
  const pattern = le32(target);
  let hits = [];
  for (const range of ranges) {
    if (range.base.compare(mod.base) < 0) continue;
    if (range.base.compare(mod.base.add(mod.size)) >= 0) continue;
    try {
      hits = hits.concat(Memory.scanSync(range.base, range.size, pattern));
    } catch (e) {}
    if (hits.length >= 40) break;
  }
  send({kind: "scan", target: "0x" + target.toString(16),
        pattern: pattern, count: hits.length});
  for (const hit of hits.slice(0, 40)) {
    const range = Process.findRangeByAddress(hit.address);
    const record = {
      kind: "hit",
      target: "0x" + target.toString(16),
      address: hit.address.toString(),
      rva: hit.address.sub(mod.base).toString(16),
      protection: range ? range.protection : "?",
    };
    if (record.protection.indexOf("x") >= 0) {
      record.disasm = disasm(hit.address);
    }
    send(record);
  }
}
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--target", action="append", required=True)
    args = parser.parse_args()
    targets = ",".join(str(int(value, 16)) for value in args.target)
    script_source = JS.replace("TARGETS", "[" + targets + "]")

    session = frida.attach(args.pid)
    script = session.create_script(script_source)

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
