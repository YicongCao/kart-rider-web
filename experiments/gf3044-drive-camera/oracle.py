#!/usr/bin/env python3
"""Generate Drive vectors from the pinned GF3044 x86 spans and index air7 lens checkpoints."""
import argparse
from hashlib import file_digest
import json
import math
from pathlib import Path
import random
import runpy
import struct

from unicorn import UC_HOOK_CODE
from unicorn.x86_const import (
    UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_ECX, UC_X86_REG_EFLAGS,
    UC_X86_REG_EIP, UC_X86_REG_ESP, UC_X86_REG_FPCW, UC_X86_REG_MXCSR,
)

ROOT = Path(__file__).resolve().parents[2]
DUMP_SHA = '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f'
AIR7_SHA = 'cbb99b5340ccfd091d18d85df8095ea42c1fc195d8ac98573e7f046d4689716a'
BASE = 0x400000
SIZE = 0x16C
LATCH = 0x119493C
MODE_RETURN = 0x5DBFF0
RVA_DRIVE = '0x66a400'


def sha(path):
    with path.open('rb') as source:
        return file_digest(source, 'sha256').hexdigest()


def words(raw):
    return list(struct.unpack(f'<{len(raw) // 4}I', raw))


class DriveOracle:
    def __init__(self, dump):
        native = runpy.run_path(str(ROOT / 'experiments/gf3044-camera/oracle.py'))
        class DriveMachine(native['NativeCamera']):
            def _install_hooks(self):
                # Keep the real CRT path, including sqrt/sin/cos. Only stub
                # object predicates whose returns are explicit in the ABI.
                for address, which in ((0x67DFE0, 0), (0x67E070, 1), (0xA29F90, 2)):
                    self.uc.hook_add(UC_HOOK_CODE, self._predicate(which),
                                     begin=address, end=address)

        self.native = DriveMachine(dump, BASE)
        self.uc = self.native.uc
        self.uc.reg_write(UC_X86_REG_MXCSR, 0x1F80)
        self.uc.reg_write(UC_X86_REG_FPCW, 0x027F)
        self.this = native['THIS']
        self.target = native['TARGET']
        self.output = native['OUT']
        self.return_pc = native['SENTINEL']
        self.stack_frame = native['STACK'] + 0x90000
        self.mode_result = 0
        self.uc.hook_add(UC_HOOK_CODE, self.mode, begin=MODE_RETURN, end=MODE_RETURN)

    def mode(self, uc, address, size, data):
        # Native object predicate is supplied at the scene boundary.
        uc.reg_write(UC_X86_REG_EAX, self.mode_result)
        self.native._return()

    def run(self, start, end, this=None):
        self.uc.reg_write(UC_X86_REG_ESP, self.stack_frame - 0x400)
        self.uc.reg_write(UC_X86_REG_EBP, self.stack_frame)
        self.uc.reg_write(UC_X86_REG_EFLAGS, 2)
        if this is not None:
            self.uc.reg_write(UC_X86_REG_ECX, this)
        self.uc.emu_start(start, end, count=100_000)
        actual = self.uc.reg_read(UC_X86_REG_EIP)
        if actual != end:
            raise RuntimeError(f'native span {start:#x} stopped at {actual:#x}, expected {end:#x}')

    def write(self, addr, fmt, *values):
        self.uc.mem_write(addr, struct.pack('<' + fmt, *values))

    def step(self, raw):
        this, target, output, bp = self.this, self.target, self.output, self.stack_frame
        inp = struct.unpack_from('<IIIf3f4f3f3f', raw, 0xF0)
        _, now, flags, response = inp[:4]
        anchor, quaternion, velocity, scale = inp[4:7], inp[7:11], inp[11:14], inp[14:17]
        self.uc.mem_write(bp - 0x400, bytes(0x440))
        self.uc.mem_write(this, bytes(raw[:0xF0]))
        self.uc.mem_write(output, bytes(0x34))
        self.uc.mem_write(target, bytes(0x1000))
        self.write(target + 0xC0, '3f', *velocity)
        self.write(target + 0x388, '3f', *scale)
        self.write(target + 0xDB0, 'B', int(bool(flags & 8)))
        self.write(LATCH, 'B', int(bool(flags & 16)))
        self.mode_result = 3 if flags & 1 else 0
        self.native.wide = (bool(flags & 2 and flags & 16), bool(flags & 4),
                            bool(flags & 2 and not flags & 16))

        # Run the actual unsigned object clock. Then enter A6A400's verified
        # mathematical spans with its resolved stack locals and output pointers.
        self.write(bp - 0x400, '5I', self.return_pc, now, output, output + 12, output + 48)
        self.run(0xA66E40, self.return_pc, this)
        elapsed, = struct.unpack('<I', self.uc.mem_read(this + 0x80, 4))
        self.write(bp + 8, '4I', now, output, output + 12, output + 48)
        self.write(bp - 0x04, 'I', this)
        self.write(bp - 0x08, 'I', target)
        self.write(bp - 0x0C, 'I', elapsed)
        self.write(bp - 0xD4, '3f', *anchor)
        self.write(bp - 0xC8, '4f', *quaternion)
        self.write(bp - 0x3C, 'f', response)
        self.run(0xA6A484, 0xA6A493, target)
        self.run(0xA6AE8D, 0xA6B983)
        # A6B983..A6B9C5 queries optional scene branches. The fixture supplies
        # the resolved anchor after these branches; continue at A6B9C5.
        self.run(0xA6B9C5, 0xA6BCF7)
        expected = bytearray(raw)
        expected[:0xF0] = self.uc.mem_read(this, 0xF0)
        expected[0x134:0x168] = self.uc.mem_read(output, 0x34)
        expected[0x168:0x16C] = bytes(self.uc.mem_read(LATCH, 1)) + b'\0' * 3
        return words(expected)


def quaternion(rng):
    values = [rng.uniform(-1, 1) for _ in range(4)]
    norm = math.sqrt(sum(value * value for value in values))
    return [value / norm for value in values]


def fixtures(oracle):
    rng = random.Random(3044)
    elapsed_cases = (0, 1, 2, 16, 33, 99, 100, 199, 200, 299, 300, 499, 500, 899, 900,
                     999, 1000, 1499, 1500, 10_000, 0x80000000, 0xFFFFFFFF)
    pitch_edges = (-1.49, -0.001, 0.0, 0.001, 1.49)
    for index in range(1536 + len(pitch_edges)):
        raw = bytearray(SIZE)
        initialized = int(index % 11 != 0)
        flags = (index // 3) % 32
        target_velocity = [rng.uniform(-60, 60) for _ in range(3)] if index % 13 else [0, 0, 0]
        prior_speed = [0.0, 33.0, 95.0, -5.0][index % 4]
        prior_q = quaternion(rng) if index % 17 else [1.0, -0.0, 0.0, -0.0]
        target_q = quaternion(rng) if index % 19 else [-value for value in prior_q]
        prior_pos = [rng.uniform(-200, 800), rng.uniform(-200, 800), rng.uniform(-30, 120)]
        anchor = [rng.uniform(-200, 800), rng.uniform(-200, 800), rng.uniform(-30, 120)]
        prior_fov = rng.uniform(65, 130)
        previous = [0, 1600, 0xFFFFFFF8, 0x70000000][index % 4]
        elapsed = elapsed_cases[index % len(elapsed_cases)]
        now = (previous + elapsed) & 0xFFFFFFFF
        first = 0 if index % 5 else 9
        response = [1, 50, 200, 400, 900][index % 5]
        pitch_effect = rng.uniform(-14, 50)
        scale_z = [0.65, 1.0, 1.4][index % 3]
        if index >= 1536:
            initialized = 0
            target_velocity = [0, 0, 0]
            scale_z = 1.0
            pitch_effect = (0.25 - pitch_edges[index - 1536]) / 0.01
        struct.pack_into('<III', raw, 0x78, first, previous, 99)
        struct.pack_into('<IIf4f3f4fII', raw, 0x90, initialized, [0, 1, 23][index % 3], prior_speed,
                         *prior_q, *prior_pos, prior_fov, pitch_effect, rng.uniform(-5, 8), rng.uniform(-3, 10), 250, 375)
        struct.pack_into('<IIIf3f4f3f3f', raw, 0xF0, 1, now, flags, response, *anchor, *target_q,
                         *target_velocity, 1.0, [0.5, 1.0, 1.4][index % 3], scale_z)
        yield {'id': index, 'input': words(raw), 'expected': oracle.step(raw)}


def air7_frames(trace):
    if sha(trace) != AIR7_SHA:
        raise ValueError('unexpected air7 SHA-256')
    index = -1
    prior = None
    with trace.open() as source:
        for line in source:
            row = json.loads(line)
            if row.get('kind') == 'integ':
                index += 1
            if row.get('kind') != 'cam':
                continue
            if row['fn'] != RVA_DRIVE:
                raise ValueError(f'unexpected camera entry {row["fn"]}')
            sample = {'seq': row['seq'], 'now': row['now'], 'capture_ms': row['ms'],
                      'preceding_integration_step': index, 'instance': row['this_'],
                      'observed_base_fov': row['fb8'], 'observed_fov': row['fov'],
                      'prior_base_fov': None, 'call_gap_ms': None,
                      'first_missing_full_replay': {'pc': '0xA66E4A', 'field': 'this+0x78', 'size': 4}}
            # A recorded earlier exit word is carried forward. It is never
            # derived backwards from the output being compared.
            if prior and prior['this_'] == row['this_'] and prior['seq'] + 1 == row['seq']:
                sample['prior_base_fov'] = prior['fb8']
                sample['call_gap_ms'] = (row['now'] - prior['now']) & 0xFFFFFFFF
            yield sample
            prior = row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dump', type=Path, default=Path('/private/tmp/gf3044_dump.bin'))
    parser.add_argument('--air7', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if sha(args.dump) != DUMP_SHA:
        parser.error('unexpected dump SHA-256')
    payload = {'dump_sha256': DUMP_SHA, 'air7_sha256': None, 'synthetic': list(fixtures(DriveOracle(args.dump.read_bytes()))), 'air7': []}
    if args.air7:
        payload['air7_sha256'] = AIR7_SHA
        payload['air7'] = list(air7_frames(args.air7))
        if len(payload['air7']) != 695:
            parser.error('expected 695 air7 Drive exits')
    args.output.write_text(json.dumps(payload, separators=(',', ':')) + '\n')
    print(f"synthetic={len(payload['synthetic'])} air7={len(payload['air7'])}")


if __name__ == '__main__':
    main()
