#!/usr/bin/env python3
"""Standalone Nexon .rho (layer 1.0/1.1) unpacker.

Format notes reverse-engineered by the KartLibrary / RhoUnpacker project and
kartemu's format write-up. This script intentionally has no service dependency.
"""

import argparse
import struct
import sys
import zlib
from pathlib import Path

from rho_tables import ENCRYPT_VECTORS

M32 = 0xFFFFFFFF
ADLER_MOD = 0xFFF1


def u32(data, off):
    return struct.unpack_from("<I", data, off)[0]


def i32(data, off):
    return struct.unpack_from("<i", data, off)[0]


def adler32(data, initial=0):
    a = initial & 0xFFFF
    b = (initial >> 16) & 0xFFFF
    for x in data:
        a = (a + x) % ADLER_MOD
        b = (b + a) % ADLER_MOD
    return (b << 16) | a


def utf16(text):
    return text.encode("utf-16-le")


def rho_key(name):
    return (adler32(utf16(name)) - 0xA6EE7565) & M32


def get_vector(value):
    out = 0
    for i in range(4):
        out ^= ENCRYPT_VECTORS[i][(value >> (i << 3)) & 0xFF]
    return out & M32


def decrypt_header(data, key):
    out = bytearray(len(data))
    acc = 0
    for i in range(0, len(data) & ~3, 4):
        word = u32(data, i) ^ get_vector(key) ^ acc
        struct.pack_into("<I", out, i, word)
        acc = (acc + word) & M32
        key = (key + 1) & M32
    return bytes(out)


def extend_key(key):
    words = []
    cur = (key ^ 0x8473FBC1) & M32
    for _ in range(16):
        words.append(cur)
        cur = (cur - 0x7B8C043F) & M32
    return struct.pack("<16I", *words)


def decrypt_data(data, key):
    stream = extend_key(key)
    return bytes(v ^ stream[i & 63] for i, v in enumerate(data))


class Reader:
    def __init__(self, data, pos=0):
        self.data = data
        self.pos = pos

    def take(self, n):
        if self.pos + n > len(self.data):
            raise EOFError(f"read past end at {self.pos:#x}")
        value = self.data[self.pos:self.pos + n]
        self.pos += n
        return value

    def u32(self):
        return u32(self.take(4), 0)

    def i32(self):
        return struct.unpack("<i", self.take(4))[0]

    def u64(self):
        return struct.unpack("<Q", self.take(8))[0]

    def cstr16(self):
        chars = bytearray()
        while True:
            b = self.take(2)
            if b == b"\0\0":
                return chars.decode("utf-16-le")
            chars.extend(b)


class RhoArchive:
    def __init__(self, path):
        self.path = Path(path)
        self.raw = self.path.read_bytes()
        self.key = rho_key(self.path.stem)
        ident = self.raw[:0x40].decode("utf-16-le", errors="replace")
        if ident.startswith("Rh layer spec 1.1"):
            self.layer = 1
        elif ident.startswith("Rh layer spec 1.0"):
            self.layer = 0
        else:
            raise ValueError(f"not a rho archive: {ident!r}")
        self.blocks = {}
        self._read_blocks()

    def _read_blocks(self):
        info = self.raw[0x80:0x100]
        if self.layer == 1:
            info = decrypt_header(info, self.key)
        else:
            raise NotImplementedError("rho layer 1.0 is not used by the target client")
        if adler32(info[4:0x80]) != u32(info, 0):
            raise ValueError("archive info checksum mismatch")
        if u32(info, 28) != 0xFC1F9778:
            raise ValueError("archive end magic mismatch")
        count = i32(info, 8)
        whitening = u32(info, 12) ^ self.key
        pos = 0x100
        for i in range(count):
            block_info = decrypt_header(self.raw[pos:pos + 0x20], (whitening + i) & M32)
            pos += 0x20
            index, offset_pages, stored, logical, prop, checksum = struct.unpack_from("<IIiiII", block_info, 0)
            self.blocks[index] = {
                "offset": offset_pages << 8,
                "stored": stored,
                "logical": logical,
                "prop": prop,
                "checksum": checksum,
            }

    def read_block(self, index, key):
        block = self.blocks.get(index)
        if block is None:
            raise KeyError(f"missing data block {index:#x}")
        off = block["offset"]
        data = self.raw[off:off + block["stored"]]
        prop = block["prop"]
        if prop & 8:
            raise NotImplementedError(f"unsupported block flag 8 at {index:#x}")
        if prop & 2:
            data = zlib.decompress(data)
        if prop & 4:
            data = decrypt_data(data, key)
        if prop == 4:
            nxt = self.blocks.get((index + 1) & M32)
            if nxt:
                tail_off = nxt["offset"]
                data += self.raw[tail_off:tail_off + nxt["stored"]]
        if prop & 1 and adler32(data) != block["checksum"]:
            raise ValueError(f"block {index:#x} checksum mismatch")
        return data

    def read_entry(self, data_index, key, size):
        data = self.read_block(data_index, key)
        if len(data) < size:
            # Block chains in some archives use consecutive raw blocks.
            cursor = data_index + 1
            while len(data) < size and cursor in self.blocks:
                data += self.read_block(cursor, key)
                cursor += 1
        if len(data) != size and len(data) > size:
            data = data[:size]
        return data

    def _file_key(self, name, ext_num):
        return (adler32(utf16(name)) + ext_num + self.key - 0x756DE654) & M32

    def entries(self):
        folder_key = (self.key + 0x2593A9F1) & M32
        queue = [(0xFFFFFFFF, "")]
        while queue:
            data_index, prefix = queue.pop()
            data = self.read_block(data_index, folder_key)
            r = Reader(data)
            for _ in range(r.i32()):
                name = r.cstr16()
                child_index = r.u32()
                queue.append((child_index, f"{prefix}{name}/"))
            for _ in range(r.i32()):
                name = r.cstr16()
                ext_num = r.u32()
                prop = r.i32()
                file_index = r.u32()
                size = r.i32()
                ext = struct.pack("<I", ext_num).decode("ascii", errors="ignore").strip("\0")
                key = self._file_key(name, ext_num)
                yield {
                    "path": f"{prefix}{name}.{ext}",
                    "index": file_index,
                    "key": key,
                    "size": size,
                    "property": prop,
                }

    def extract(self, out_dir, only=None):
        out_dir = Path(out_dir)
        count = 0
        for ent in self.entries():
            if only and not only(ent["path"]):
                continue
            data = self.read_entry(ent["index"], ent["key"], ent["size"])
            dest = out_dir / ent["path"]
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            count += 1
        return count


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("rho")
    parser.add_argument("out")
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--only", default=None, help="only extract paths containing this substring")
    args = parser.parse_args()
    archive = RhoArchive(args.rho)
    if args.list:
        for ent in archive.entries():
            print(f'{ent["size"]:>10}  {ent["path"]}')
        return
    test = (lambda p: args.only.lower() in p.lower()) if args.only else None
    n = archive.extract(args.out, test)
    print(f"extracted {n} files -> {args.out}")


if __name__ == "__main__":
    main()
