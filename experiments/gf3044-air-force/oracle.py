import argparse
import hashlib
import json
import math
import struct
from collections import Counter
from pathlib import Path

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE, UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE, UC_MEM_WRITE
from unicorn.x86_const import (
    UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_ECX, UC_X86_REG_EIP,
    UC_X86_REG_ESP, UC_X86_REG_FPCW, UC_X86_REG_MXCSR,
)

IMAGE_HASH = '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f'
BASE, KART, FRAME, SCRATCH = 0x400000, 0x2000000, 0x300e000, 0x2001000
VECTORS = Path(__file__).with_name('vectors.jsonl')
BYTES = {0xdb0: 4, 0x188: 5, 0xaf0: 6, 0xa74: 8, 0xa7c: 9, 0xa88: 10}
WORDS = {0x1cc: 7, 0xdc4: 34, 0xa40: 38, 0xa4c: 39, 0xa58: 40, 0xa28: 41}
TRIPLES = {0xc0: 18, 0xcc: 21, 0x5ec: 24, 0x5fc: 27, 0x608: 30}
DECODED = {0x644: 33, 0x6d4: 35, 0x6e0: 36, 0xb20: 37}
WRITABLE = {0xa74, 0xa88, 0xa28, *range(0x5fc, 0x614, 4)}
READABLE = {**dict.fromkeys(BYTES, 1), **dict.fromkeys(WORDS, 4)}
for start in TRIPLES:
    READABLE.update(dict.fromkeys(range(start, start + 12, 4), 4))


def pack(*words):
    return struct.pack(f'<{len(words)}I', *words)


def bits(value):
    return struct.unpack('<I', struct.pack('<f', value))[0]


def snapshot(words):
    floats = struct.unpack(f'<{len(words)}f', pack(*words))
    return {'words': [f'{word:08x}' for word in words],
            'f32': [value if math.isfinite(value) else str(value) for value in floats]}


class Native:
    def __init__(self, image):
        if hashlib.sha256(image).hexdigest() != IMAGE_HASH:
            raise ValueError('GF3044 image SHA-256 mismatch')
        cpu = self.cpu = Uc(UC_ARCH_X86, UC_MODE_32)
        cpu.mem_map(BASE, (len(image) + 4095) & ~4095)
        cpu.mem_write(BASE, image)
        cpu.mem_map(KART, 8192)
        cpu.mem_map(0x3000000, 65536)
        cpu.mem_write(0x6684c0, b'\xd9\x05' + pack(SCRATCH) + b'\xc3')
        cpu.reg_write(UC_X86_REG_MXCSR, 0x1f80)
        cpu.reg_write(UC_X86_REG_FPCW, 0x37f)
        self.initial = cpu.context_save()
        cpu.hook_add(UC_HOOK_MEM_READ | UC_HOOK_MEM_WRITE, self.access, begin=KART, end=KART + 4095)
        cpu.hook_add(UC_HOOK_CODE, self.step)

    def access(self, cpu, operation, address, size, value, context):
        offset = address - KART
        if READABLE.get(offset) != size or (operation == UC_MEM_WRITE and offset not in WRITABLE):
            raise RuntimeError(f'unexpected kart access +{offset:x}/{size} at {cpu.reg_read(UC_X86_REG_EIP):x}')

    def read(self, address, count=1):
        return list(struct.unpack(f'<{count}I', self.cpu.mem_read(address, 4 * count)))

    def step(self, cpu, address, size, context):
        if address == 0xa35264:
            cpu.reg_write(UC_X86_REG_EIP, 0xa352f2)
        elif address == 0xa35304:
            self.join = self.read(KART + 0x5fc, 6)
        elif address == 0xa3be69:
            frame = cpu.reg_read(UC_X86_REG_EBP)
            self.drag = self.read(frame - 0x34, 3) + self.read(frame - 0x40, 3)
        elif address == 0x6684c0:
            offset = cpu.reg_read(UC_X86_REG_ECX) - KART
            cpu.mem_write(SCRATCH, pack(self.words[DECODED[offset]]))
        elif address == 0xa3bc54:
            cpu.reg_write(UC_X86_REG_EIP, 0xa3bc65)
        elif address in (0x520460, 0x51fa20, 0x537680, 0x5376e0, 0x4ef310, 0x4dde00, 0x536f20):
            stack = cpu.reg_read(UC_X86_REG_ESP)
            caller, first, second, third, fourth = self.read(stack, 5)
            result = cpu.reg_read(UC_X86_REG_EAX)
            if address == 0x520460:
                if cpu.reg_read(UC_X86_REG_ECX) != KART + 0xa7c:
                    raise RuntimeError('unexpected encoded byte write')
                self.a7c = first & 255
            elif address == 0x51fa20:
                result = self.words[11]
            elif address in (0x537680, 0x5376e0):
                begin, count = (0, third) if address == 0x537680 else (third, fourth)
                self.parts[first] = self.words[12 + begin:12 + begin + count]
                result = first
            elif address == 0x4ef310:
                part = self.parts[first]
                result = int(cpu.mem_read(second, 2 * (len(part) + 1)) == struct.pack(f'<{len(part)+1}H', *part, 0))
            elif address == 0x536f20:
                result = self.words[12 + first]
            cpu.reg_write(UC_X86_REG_EAX, result)
            cpu.reg_write(UC_X86_REG_ESP, stack + (8 if address in (0x520460, 0x536f20) else 4))
            cpu.reg_write(UC_X86_REG_EIP, caller)
        if address in (0xa3b990, 0xa3ba12, 0xa3bba0, 0xa3bd1a, 0xa3bde9, 0xfaf7bb):
            self.hits.append(f'{address:x}')

    def run(self, words):
        cpu = self.cpu
        cpu.context_restore(self.initial)
        self.words, self.a7c, self.parts, self.hits = words, words[9], {}, []
        self.join = self.drag = None
        cpu.mem_write(KART, b'\xa5' * 4096)
        cpu.mem_write(FRAME - 4096, b'\xcd' * 4096)
        for offset, index in BYTES.items():
            cpu.mem_write(KART + offset, bytes([words[index]]))
        for offset, index in WORDS.items():
            cpu.mem_write(KART + offset, pack(words[index]))
        for offset, index in TRIPLES.items():
            cpu.mem_write(KART + offset, pack(*words[index:index + 3]))
        cpu.mem_write(FRAME - 4, pack(KART))
        cpu.mem_write(FRAME - 5, bytes([words[3]]))
        cpu.mem_write(FRAME - 0xc, pack(words[17]))
        cpu.mem_write(FRAME - 0x12, bytes([int(words[2] != 0)]))
        cpu.reg_write(UC_X86_REG_EBP, FRAME)
        cpu.reg_write(UC_X86_REG_ESP, FRAME - 256)
        cpu.emu_start(0xa3524a, 0xa35311, count=10000)
        if (cpu.reg_read(UC_X86_REG_EIP), cpu.reg_read(UC_X86_REG_ESP)) != (0xa35311, FRAME - 256):
            raise RuntimeError('unexpected native exit or stack imbalance')
        state = [cpu.mem_read(KART + 0xa74, 1)[0], self.a7c, cpu.mem_read(KART + 0xa88, 1)[0]]
        return state + self.read(KART + 0xa28) + self.join + self.drag + self.read(KART + 0x5fc, 6)


def cases():
    initial = [1, 168, 0, 0, 0, 0, 0, 1, 3, 127, 255, 5, *map(ord, 'DF1.7')]
    initial += list(map(bits, [0.002, -7.1, 12.3, 0.375, 0.625, -1.3, 2.01, 1.1, -9.8, 0.01,
                               -13.25, 17, 0.33, 17.5, -5, -10.75, 2.3, 3.7, 0.19, 0.072, 1.1,
                               -0.125, 0.375, 0.6, -7.25]))

    def case(name, changes, reason=0, args=(168, 104)):
        words = initial.copy()
        for index, value in changes.items():
            words[index] = value
        return name, words, reason, args

    for mask in range(16):
        yield case(f'wheels-{mask:04b}', {2: mask, 5: int(mask != 0)})
    yield case('air-other-dt', {17: bits(0.016)})
    yield case('ordinary-ground', {2: 15, 5: 1, 11: 0})
    yield case('ordinary-special', {3: 1, 11: 0})
    yield case('negative-divisor', {34: bits(-0.03125)})
    yield case('special-air', {3: 255, 34: bits(-0.0)})
    yield case('special-ground', {2: 3, 3: 1, 5: 1})
    yield case('db0-only', {4: 1, 34: 0})
    yield case('contact-cleared', {2: 8, 5: 0})
    yield case('contact-set', {2: 0, 5: 2})
    yield case('large-omega', {21: bits(1e32), 22: bits(-1e31), 23: bits(1e35)})
    yield case('signed-zero-air', {index: (index % 2) << 31 for index in [*range(18, 33), 41]})
    yield case('signed-zero-ground', {2: 1, 5: 1, 18: 0, 19: 0x80000000, 20: 0, 41: 0x80000000})
    yield case('subnormal', {17: 1, 21: 1, 22: 0x80000001, 35: bits(1)})
    for mode, flag in [(4, 0), (6, 0), (5, 128), (5, 0)]:
        for side in [-1, 0, 1]:
            for sign in [1, -1]:
                yield case(f'limit-{mode}-{flag}-{side}-{sign}', {
                    6: flag, 7: mode, 38: bits(sign * 0.25 if side else -0.0),
                    39: bits(0.5) + side, 40: bits(sign * 0.5) + side})
    yield case('a40-zero', {7: 4, 38: bits(-0.0)})
    for index, tag in enumerate(['DF0.0', 'DF9.9', 'DF/.A', 'DF\uffff.\u8000', 'DF2:5', 'DX1.2', 'DF2.0x', 'DF2.', '']):
        yield case(f'tag-{index}', {2: 1, 5: 1, 11: len(tag), **dict(enumerate(map(ord, tag[:5]), 12))})
    for index, value in enumerate([0.0, -0.0, -1.0, 1e15, 1e-33]):
        yield case(f'linear-{index}', {35: bits(value)})
    for index, value in enumerate([0.0, -0.0, -0.002]):
        yield case(f'dt-{index}', {17: bits(value)}, 5)
    for index in range(17, 42):
        for invalid in [0x7fc01234, 0x7f800000, 0xff800000]:
            yield case(f'nonfinite-{index}-{invalid:x}', {index: invalid}, 4)
    for index in [2, 3, 4, 5, 6, 8, 9, 10, *range(12, 17)]:
        yield case(f'width-{index}', {index: 65536 if index >= 12 else 16 if index == 2 else 256}, 3)
    yield case('version', {0: 2}, 1)
    yield case('header-size', {1: 164}, 2)
    yield case('short-input', {}, 2, (167, 104))
    yield case('long-input', {}, 2, (169, 104))
    yield case('short-output', {}, 2, (168, 103))
    yield case('divisor-zero', {34: 0}, 6)
    yield case('divisor-negative-zero', {34: 0x80000000}, 6)
    yield case('overflow-air', {21: bits(3e38)}, 7)
    yield case('overflow-ground', {2: 1, 5: 1, 18: bits(1e30)}, 7)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--image', type=Path, default=Path('/private/tmp/gf3044_dump.bin'))
    parser.add_argument('--write', type=Path)
    options = parser.parse_args()
    native = Native(options.image.read_bytes())
    lines, coverage = [], Counter()
    for name, words, reason, args in cases():
        payload = [0] * 22 if reason else native.run(words)
        hits = [] if reason else native.hits
        coverage.update(hits)
        record = dict(name=name, args=args, hits=hits, input=snapshot(words),
                      output=snapshot([1, 104, int(not reason), reason, *payload]))
        lines.append(json.dumps(record, separators=(',', ':'), allow_nan=False) + '\n')
    data = ''.join(lines).encode()
    if options.write:
        options.write.write_bytes(data)
    elif data != VECTORS.read_bytes():
        raise SystemExit('native replay differs from committed vectors')
    print(json.dumps(dict(cases=len(lines), native=coverage['a3bba0'], rejected=len(lines) - coverage['a3bba0'],
                          native_hits=coverage, sha256=hashlib.sha256(data).hexdigest())))


if __name__ == '__main__':
    main()
