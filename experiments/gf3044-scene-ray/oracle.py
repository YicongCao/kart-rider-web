#!/usr/bin/env python3
"""Run GF3044 969720 with fixture vectors and a recorded-order grid output."""
import argparse
import hashlib
import json
from pathlib import Path
import random
import struct

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP

IMAGE = 0x400000
DUMP_SHA256 = '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f'
SCENE, ITEMS, TRIANGLES, GRID, OBJECTS = (0x60100000 + i * 0x100000 for i in range(5))
STACK, ORIGIN, DIRECTION, OUT, STOP = (0x60600000 + i * 0x1000 for i in range(5))


class NativeRay:
    def __init__(self, dump):
        self.uc = Uc(UC_ARCH_X86, UC_MODE_32)
        self.uc.mem_map(IMAGE, (len(dump) + 4095) & ~4095)
        self.uc.mem_write(IMAGE, dump)
        for addr in (SCENE, ITEMS, TRIANGLES, GRID, OBJECTS):
            self.uc.mem_map(addr, 0x10000)
        self.uc.mem_map(0x605f0000, 0x15000)
        self.uc.hook_add(UC_HOOK_CODE, self.grid_output, begin=0xf2fca0, end=0xf2fca0)

    def words(self, addr, *values):
        self.uc.mem_write(addr, struct.pack(f'<{len(values)}I', *values))

    def vector(self, addr, start, count, stride):
        self.words(addr, start, start + count * stride, start + count * stride)

    def grid_output(self, uc, _address, _size, _user):
        self.grid_calls += 1
        esp = uc.reg_read(UC_X86_REG_ESP)
        ret, origin, direction, overflow, local, count = struct.unpack('<6I', uc.mem_read(esp, 24))
        assert (uc.reg_read(UC_X86_REG_ECX), origin, direction, overflow, local) == (
            SCENE + 0x24, ORIGIN, DIRECTION, SCENE + 0x20c, SCENE + 0x7c)
        local_hits = self.grid[:100]
        spilled = self.grid[100:]
        self.words(count, len(local_hits))
        self.words(local, *local_hits)
        self.words(GRID, *spilled)
        self.vector(overflow, GRID, len(spilled), 4)
        uc.reg_write(UC_X86_REG_ESP, esp + 24)
        uc.reg_write(UC_X86_REG_EIP, ret)

    def run(self, state):
        groups = [[row for row in state['candidates'] if row[0] == group] for group in range(10)]
        self.uc.mem_write(SCENE, bytes(0x260))
        cursor = 0
        self.grid = []
        self.grid_calls = 0
        object_count = max((row[0] - 1 for row in state['candidates']), default=0)
        self.words(SCENE + 0x250, max(0, object_count))
        self.vector(SCENE + 0x70, ITEMS, len(groups[0]), 0x20)
        for group, rows in enumerate(groups):
            if group >= 2:
                if group - 1 > object_count:
                    break
                obj = OBJECTS + (group - 2) * 0x200
                self.words(SCENE + 0x230 + (group - 2)*4, obj)
                self.vector(obj + 0x120, TRIANGLES + 0x8000 + cursor*0x4c, len(rows), 0x4c)
            for index, row in enumerate(rows):
                _, *fields = row
                xyz, normal, tag, surface, motion = fields[:9], fields[9:12], fields[12], fields[13:16], fields[16:19]
                # Dynamic and static records have different bases and strides.
                if group >= 2:
                    addr = TRIANGLES + 0x8000 + cursor*0x4c
                    self.uc.mem_write(addr + 0x10, struct.pack('<15f', *xyz, *normal, *surface))
                else:
                    addr = TRIANGLES + cursor*0x60
                    self.uc.mem_write(addr + 4, struct.pack('<12f', *xyz, *normal))
                    self.uc.mem_write(addr + 0x40, struct.pack('<I3f', tag, *surface))
                    if group == 0:
                        self.uc.mem_write(ITEMS + index*0x20, struct.pack('<I16x3f', addr, *motion))
                    else:
                        self.grid.append(addr)
                cursor += 1
        self.uc.mem_write(ORIGIN, struct.pack('<3f', *state['origin']))
        self.uc.mem_write(DIRECTION, struct.pack('<3f', *state['direction']))
        self.uc.mem_write(OUT, bytes(56))
        self.words(STACK, STOP, OUT, ORIGIN, DIRECTION, state['flags'])
        self.uc.reg_write(UC_X86_REG_ECX, SCENE)
        self.uc.reg_write(UC_X86_REG_ESP, STACK)
        self.uc.emu_start(0x969720, STOP, count=1_000_000)
        assert self.uc.reg_read(UC_X86_REG_EIP) == STOP, state['label']
        result = [self.uc.reg_read(UC_X86_REG_EAX), *struct.unpack('<14I', self.uc.mem_read(OUT, 56))]
        assert result[0] in (0, 1, 2), result
        return dict(**state, gridCalls=self.grid_calls, words=result)


def face(group, z, tag=0, *, reverse=False, span=2, slope=0, normal=(0, 0, 1), x=0, surface=(0, 0, 0)):
    a, b, c = (x-span, -span, z), (x+span, -span, z+slope), (x, span, z)
    if reverse:
        b, c = c, b
    return [group, *a, *b, *c, *normal, tag, *surface, .25, -.5, .75]


def vectors():
    def state(label, candidates, flags=0, origin=(0, 0, 1), direction=(0, 0, -2)):
        return dict(label=label, candidates=candidates, origin=origin, direction=direction, flags=flags)

    wall = [0, 0, -2, -2, 0, 2, -2, 0, 0, 2, 1, 0, 0, 9, 0, 0, 0, 0, 0, 0]
    yield state('ordinary-road', [face(0, 0, 1)])
    yield state('wall-flag0-reject', [wall], origin=(1, 0, 0), direction=(-2, 0, 0))
    yield state('wall-flag1-hit', [wall], 1, (1, 0, 0), (-2, 0, 0))
    yield state('extraGround-token', [face(1, 0, 7, surface=(1, 2, 3))])
    yield state('reset-token-is-opaque', [face(1, 0, 8)])
    yield state('empty-surface-blocks-grid-rail', [face(0, 0), face(1, .5, 5, surface=(2, 0, 1))])
    yield state('empty-surface-closer-than-rail', [face(1, -.5, 5), face(1, 0)])
    yield state('grid-after-container-miss', [face(0, 0, 1, x=8), face(1, 0, 2)])
    yield state('static-container-last-tie', [face(0, 0, 1), face(0, 0, 2)])
    yield state('static-grid-last-tie', [face(1, 0, 1), face(1, 0, 2)])
    yield state('grid-overflow-last-tie', [face(1, 0, i) for i in range(102)])
    yield state('container-winding-reversed-flag0', [face(0, 0, 1, reverse=True)])
    yield state('grid-winding-positive-flag1', [face(1, 0, 1)], 1)
    yield state('grid-winding-negative-flag1', [face(1, 0, 1, reverse=True)], 1)
    yield state('near-vertical-skip', [face(0, 0, 1, slope=9, normal=(0.89, 0, .44))], origin=(0, 0, 4), direction=(0, 0, -8))
    yield state('near-vertical-admit', [face(0, 0, 1, slope=9, normal=(0.89, 0, .44))], 1, (0, 0, 4), (0, 0, -8))
    yield state('normal-at-threshold', [face(0, 0, 1, normal=(.75, 0, .65))])
    yield state('normal-below-threshold', [face(0, 0, 1, normal=(.75, 0, .64999))])
    yield state('segment-start', [face(0, 1, 1)])
    yield state('segment-end', [face(0, -1, 1)])
    edge = [0, 0, 0, 0, 1, 0, 0, 0, .0001, 0, 0, 0, 1, 10, 0, 0, 0, 0, 0, 0]
    yield state('container-positive-determinant-f32-boundary', [edge], origin=(0, 0, .5), direction=(0, 0, -1))
    yield state('grid-positive-determinant-double-boundary', [[1, *edge[1:]]], origin=(0, 0, .5), direction=(0, 0, -1))
    yield state('out-of-segment', [face(0, 3, 1), face(1, -3, 2)])
    yield state('no-candidates', [])
    yield state('parallel', [wall])
    yield state('degenerate', [face(0, 0, 1, span=0)])
    yield state('dynamic-first-triangle-tie', [face(2, 0, surface=(1, 2, 3)), face(2, 0, surface=(3, 2, 1))])
    yield state('dynamic-first-object-tie', [face(2, 0, surface=(1, 2, 3)), face(3, 0, surface=(3, 2, 1))])
    yield state('dynamic-static-exact-tie', [face(0, 0, 50), face(2, 0, surface=(1, 2, 3))])
    yield state('dynamic-closer', [face(0, 0, 50), face(2, .5, surface=(1, 2, 3))])
    yield state('second-object-closer', [face(2, 0, surface=(1, 2, 3)), face(3, .5, surface=(3, 2, 1))])
    rng = random.Random(20261212)
    for index in range(512):
        rows = [face(group, rng.uniform(-3, 2), tag + 1, reverse=rng.choice((False, True)),
                     span=rng.uniform(.4, 5), slope=rng.uniform(-1, 1), x=rng.uniform(-1, 3),
                     normal=(.05, .1, rng.uniform(.4, 1)), surface=(rng.uniform(0, 3), .1, 1))
                for group in range(4) for tag in range(rng.randrange(5))]
        origin = (rng.uniform(-2, 2), rng.uniform(-2, 2), rng.uniform(-1, 3))
        direction = (rng.uniform(-.25, .25), rng.uniform(-.25, .25), rng.uniform(-4, -.01))
        yield state(f'sweep-{index:03}', rows, rng.randrange(2), origin, direction)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--dump', type=Path, default=Path('/private/tmp/gf3044_dump.bin'))
    args = parser.parse_args()
    dump = args.dump.read_bytes()
    assert hashlib.sha256(dump).hexdigest() == DUMP_SHA256, 'Wrong GF3044 image'
    emulator = NativeRay(dump)
    results = [emulator.run(state) for state in vectors()]
    args.output.write_text(json.dumps(results, separators=(',', ':')) + '\n')
    print(f'{len(results)} native rays from 0x969720')


if __name__ == '__main__':
    main()
