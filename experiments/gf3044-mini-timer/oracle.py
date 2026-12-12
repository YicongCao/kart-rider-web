import argparse
import hashlib
import itertools
import json
import os
from pathlib import Path
import random
import struct
import subprocess
import tempfile

from unicorn import Uc, UC_ARCH_X86, UC_HOOK_CODE, UC_MODE_32
from unicorn.x86_const import UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP, UC_X86_REG_MXCSR


HERE = Path(__file__).resolve().parent
SHA256 = '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f'
BASE, KART, TABLE = 0x400000, 0x3000000, 0x3200000
STACK, STOP = 0x30008000, 0x3000F000
OFFSETS = (0xE44, 0xAD0, 0xAC4)
SEED = 0xA36180


def word(value):
    return struct.unpack('<I', struct.pack('<f', value))[0]


def ulp_rank(bits):
    return -(bits & 0x7FFFFFFF) if bits >> 31 else bits


class Native:
    def __init__(self, image):
        self.enc = image[0x1196FC0 - BASE:0x11970C0 - BASE]
        self.dec = image[0x11970C0 - BASE:0x11971C0 - BASE]
        self.sums = struct.unpack_from('<256H', image, 0x1196DC0 - BASE)
        self.machine = machine = Uc(UC_ARCH_X86, UC_MODE_32)
        machine.mem_map(BASE, len(image))
        machine.mem_write(BASE, image)
        machine.mem_map(KART, 4096)
        machine.mem_map(STACK - 0x8000, 0x10000)
        machine.mem_map(TABLE, 4096)
        machine.mem_write(0x11971C0, struct.pack('<I', TABLE))
        machine.mem_write(TABLE, bytes([0x5A]) * 256)
        machine.mem_write(0xA2EE40, bytes.fromhex('c2 08 00'))
        for address in (0xA2EE40, 0x51FE50):
            machine.hook_add(UC_HOOK_CODE, self.on_call, begin=address, end=address)
        machine.reg_write(UC_X86_REG_MXCSR, 0x1F80)
        self.initial = machine.context_save()

    def on_call(self, machine, address, size, user):
        if address == 0x51FE50:
            raise RuntimeError('Unexpected component repair')
        stack = machine.reg_read(UC_X86_REG_ESP)
        args = struct.unpack('<III', machine.mem_read(stack, 12))
        if self.exit or machine.reg_read(UC_X86_REG_ECX) != KART or args != (0xA362CD, 0, 0):
            raise RuntimeError(f'Unexpected dispatch {args}')
        self.exit = 1

    def checksum(self, raw):
        return sum(self.sums[(byte + index) & 255] for index, byte in enumerate(raw)) & 65535

    def put(self, offset, raw):
        header = struct.pack('<IHH', 0, 0xFFFF, self.checksum(raw))
        encoded = bytes(self.enc[(byte + 0x5A) & 255] for byte in raw)
        self.machine.mem_write(KART + offset, header + encoded)

    def read(self, offset):
        component = self.machine.mem_read(KART + offset, 12)
        raw = bytes((self.dec[byte] - 0x5A) & 255 for byte in component[8:])
        if self.checksum(raw) != struct.unpack_from('<H', component, 6)[0]:
            raise RuntimeError(f'Bad output checksum at +{offset:x}')
        return struct.unpack('<I', raw)[0]

    def step(self, inputs):
        dt, *timers, phase = inputs
        self.exit = 0
        machine = self.machine
        machine.context_restore(self.initial)
        for offset, bits in zip(OFFSETS, timers):
            self.put(offset, struct.pack('<I', bits))
        self.put(0x1A8, bytes([phase]))
        machine.mem_write(STACK, struct.pack('<II', STOP, dt))
        machine.reg_write(UC_X86_REG_ECX, KART)
        machine.reg_write(UC_X86_REG_ESP, STACK)
        machine.emu_start(0xA36180, STOP, count=20000)
        if machine.reg_read(UC_X86_REG_EIP) != STOP or machine.reg_read(UC_X86_REG_ESP) != STACK + 8:
            raise RuntimeError('Native step did not return with ret 4')
        return [self.read(offset) for offset in OFFSETS] + [self.exit]


def vectors(native):
    tick = word(0.002)
    for dt in (0, 0x80000000, 1, word(0.001), tick - 1, tick, tick + 1, word(0.5), 0x7F7FFFFF):
        magnitude = dt & 0x7FFFFFFF
        times = sorted({0, 0x80000000, 1, word(0.5), dt, max(0, magnitude - 1), min(0x7F7FFFFF, magnitude + 1)})
        for ad0, ac4, phase in itertools.product(times, times, (0, 1, 2, 3, 255)):
            yield 'boundary', [dt, word(0.125), ad0, ac4, phase]
    generator = random.Random(SEED)
    for index in range(4096):
        times = ([generator.randrange(0x7F800000) for _ in range(4)] if index % 2 else
                 [word(generator.uniform(0, limit)) for limit in (0.01, 0.1, 0.5, 0.5)])
        yield 'random', times + [generator.choice((2, generator.randrange(256)))]
    timers = [word(0.01), word(0.25), word(0.5)]
    for _ in range(400):
        inputs = [tick, *timers, 2]
        yield 'repeat', inputs
        timers = native.step(inputs)[:3]


def rejected():
    for index, bad in itertools.product(range(4), (word(-1), 0x80000001, 0x7FC00000, 0x7F800000, 0xFF800000)):
        inputs = [word(0.002), 0, 0, 0, 2]
        inputs[index] = bad
        yield inputs
    for phase in (-1, 256):
        yield [0, 0, 0, 0, phase]


def wasm(inputs):
    with tempfile.TemporaryDirectory() as directory:
        module = Path(directory) / 'timer.wasm'
        subprocess.run([os.getenv('CLANG', 'clang'), '--target=wasm32-unknown-unknown', '-O2',
                        '-nostdlib', '-ffreestanding', '-fno-math-errno', '-ffp-contract=off',
                        '-Wl,--no-entry,--strip-all,--export-memory', '-o', module,
                        HERE.parents[1] / 'wasm-src/gf3044_a36180_timer.c'], check=True)
        return json.loads(subprocess.check_output(['node', HERE / 'run.mjs', module],
                                                  input=json.dumps(inputs), text=True))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('image', type=Path)
    image = parser.parse_args().image.read_bytes()
    if hashlib.sha256(image).hexdigest() != SHA256:
        raise SystemExit('Expected the GF3044 flat image ' + SHA256)
    native = Native(image)
    cases = list(vectors(native))
    invalid = list(rejected())
    outputs = wasm([inputs for group, inputs in cases] + invalid)
    if len(outputs) != len(cases) + len(invalid):
        raise RuntimeError('Wrong result count')
    groups = {}
    first = None
    for (group, inputs), actual in zip(cases, outputs):
        expected = native.step(inputs)
        if actual is None:
            raise RuntimeError(f'Valid vector rejected {inputs}')
        stats = groups.setdefault(group, dict(vectors=0, exact=0, exactWords=0, maxUlp=0, requests=0))
        stats['vectors'] += 1
        stats['exact'] += actual == expected
        stats['exactWords'] += sum(left == right for left, right in zip(actual, expected))
        stats['requests'] += expected[3]
        for left, right in zip(actual[:3], expected[:3]):
            stats['maxUlp'] = max(stats['maxUlp'], abs(ulp_rank(left) - ulp_rank(right)))
        if actual != expected and first is None:
            first = dict(group=group, inputs=inputs, native=expected, wasm=actual)
    refusals = outputs[len(cases):].count(None)
    print(json.dumps(dict(sha256=SHA256, seed=SEED, groups=groups, vectors=len(cases),
                          exact=sum(group['exact'] for group in groups.values()), words=4 * len(cases),
                          exactWords=sum(group['exactWords'] for group in groups.values()),
                          maxUlp=max(group['maxUlp'] for group in groups.values()),
                          rejected=refusals, invalid=len(invalid), firstMismatch=first), indent=2))
    if first or refusals != len(invalid) or not 0 < groups['boundary']['requests'] < groups['boundary']['vectors']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
