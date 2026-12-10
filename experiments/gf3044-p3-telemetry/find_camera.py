"""Locate ChaseCameraman strings/RTTI in a live P3563 process (read-only).

Usage on nvidia-yes:
  python find_camera.py --pid 11904

The script scans readable ranges of KartRider.exe for ASCII/UTF-16 class-name
strings and MSVC RTTI type descriptors, then prints nearby bytes and pointers.
It does not hook or write process memory.
"""
import argparse
import json

import frida


JS = r"""
const moduleName = "KartRider.exe";
const mod = Process.getModuleByName(moduleName);
send({kind: "module", name: mod.name, base: mod.base.toString(),
      size: mod.size, path: mod.path});

const names = ["ChaseCameraman", "ChaseCamera"];
const patterns = [];
for (const name of names) {
  const ascii = [];
  for (let i = 0; i < name.length; i++) {
    ascii.push(name.charCodeAt(i).toString(16).padStart(2, "0"));
  }
  patterns.push({label: "ascii:" + name, hex: ascii.join(" ")});
  const utf16 = [];
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    utf16.push((c & 0xff).toString(16).padStart(2, "0"));
    utf16.push((c >> 8).toString(16).padStart(2, "0"));
  }
  patterns.push({label: "utf16:" + name, hex: utf16.join(" ")});
}

function asciiAt(addr, len) {
  try {
    const bytes = new Uint8Array(addr.readByteArray(len));
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      out += (b >= 32 && b < 127) ? String.fromCharCode(b) : ".";
    }
    return out;
  } catch (e) {
    return "";
  }
}

function ptrsAround(addr, before, after) {
  const result = [];
  for (let off = -before; off <= after; off += 4) {
    try {
      const value = addr.add(off).readPointer();
      const n = value.toInt32();
      result.push({rel: off, ptr: value.toString(),
                   rva: (n - mod.base.toInt32()).toString(16)});
    } catch (e) {
      break;
    }
  }
  return result;
}

const ranges = Process.enumerateRanges("r--");
for (const pattern of patterns) {
  let matches = [];
  for (const range of ranges) {
    if (range.base.compare(mod.base) < 0) continue;
    if (range.base.compare(mod.base.add(mod.size)) >= 0) continue;
    try {
      matches = matches.concat(Memory.scanSync(range.base, range.size,
                                                pattern.hex));
    } catch (e) {
      // Unreadable subrange: keep scanning the rest.
    }
    if (matches.length >= 40) break;
  }
  send({kind: "scan", label: pattern.label, count: matches.length});
  for (const match of matches.slice(0, 40)) {
    const rva = match.address.sub(mod.base);
    send({
      kind: "match",
      label: pattern.label,
      address: match.address.toString(),
      rva: rva.toString(),
      before: asciiAt(match.address.sub(64), 64),
      after: asciiAt(match.address.add(match.size), 96),
      ptrs: ptrsAround(match.address.sub(4), 16, 16),
    });
  }
}
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    args = parser.parse_args()

    session = frida.attach(args.pid)
    script = session.create_script(JS)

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
