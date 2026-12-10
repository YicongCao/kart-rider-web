"""Dump the live P3563 KartRider.exe image for static analysis (read-only).

The shipped P3563 executable is packed: section raw data is much smaller
than its virtual size, so on-disk disassembly does not match the code that
Frida sees at runtime.  This utility reads the mapped module through
Frida and writes the runtime image to a file outside the repository.
"""
import argparse
import hashlib

import frida


JS = r"""
const mod = Process.getModuleByName("KartRider.exe");
rpc.exports = {
  info() {
    return {base: mod.base.toString(), size: mod.size, name: mod.name};
  },
  read(offset, length) {
    return mod.base.add(offset).readByteArray(length);
  },
};
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--chunk", type=int, default=4 * 1024 * 1024)
    args = parser.parse_args()

    session = frida.attach(args.pid)
    script = session.create_script(JS)
    script.load()
    info = script.exports_sync.info()
    size = int(info["size"])
    digest = hashlib.sha256()
    with open(args.out, "wb") as fh:
        offset = 0
        while offset < size:
            length = min(args.chunk, size - offset)
            chunk = script.exports_sync.read(offset, length)
            fh.write(chunk)
            digest.update(chunk)
            offset += length
    session.detach()
    print("module", info)
    print("bytes", size)
    print("sha256", digest.hexdigest())


if __name__ == "__main__":
    main()
