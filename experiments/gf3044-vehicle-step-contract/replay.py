"""Replay the pinned GF3044 dump. No product entry points are invoked."""

import hashlib
import json
from pathlib import Path
import random
import runpy
import struct
import sys

from unicorn import UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE, UC_MEM_WRITE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_EIP, UC_X86_REG_ESP

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'gf3044-native-attitude'))
from oracle import CAMERA, DUMP_SHA256, KART, NativeVehicle
from wasm_vectors import random_input, record

DUMP = Path('/private/tmp/gf3044_dump.bin')
SUPPORT = runpy.run_path(str(ROOT / 'gf3044-support/native-oracle/compute.py'))
WORDS = SUPPORT['words']
LATERAL = ('steer steer_prev linger trigger trigger_timer drift_cnt drift_cnt_rate drift_intensity '
           'time_prev_drift miniboost_latch miniboost_window drift_event drift_input slip_state '
           'surface_mode yaw_torque roll_torque slip_force_640 blend_a30 blend_a34 timer_ac4 '
           'acc5fc_x acc5fc_y acc5fc_z').split()


def bits(values):
    return list(struct.unpack(f'<{len(values)}I', struct.pack(f'<{len(values)}f', *values)))


class ProbeVehicle(NativeVehicle):
    def __init__(self, camera):
        super().__init__(camera)
        self.hook(0x822470, self.setter)
        self.uc.hook_add(UC_HOOK_MEM_READ | UC_HOOK_MEM_WRITE, self.access,
                         begin=KART, end=KART + 0x1fff)

    def access(self, machine, access, address, size, value, data):
        offset = address - KART
        for byte in range(offset, offset + size):
            if access == UC_MEM_WRITE:
                self.source[byte] = self.stage
            elif byte not in self.source:
                raise ValueError(f'unsupported read +{byte:x} at {machine.reg_read(UC_X86_REG_EIP):x}')
            elif self.source[byte] != self.stage:
                self.reads.add((self.stage, self.source[byte], byte))

    def setter(self, machine, address, size, data):
        stack = machine.reg_read(UC_X86_REG_ESP)
        caller, value = struct.unpack('<II', machine.mem_read(stack, 8))
        target = machine.reg_read(UC_X86_REG_ECX)
        if target != KART + 0xa60 or self.lateral is not None:
            raise ValueError('unsupported setter')
        self.lateral = value
        machine.reg_write(UC_X86_REG_EAX, target)
        machine.reg_write(UC_X86_REG_ESP, stack + 8)
        machine.reg_write(UC_X86_REG_EIP, caller)

    def scene_hit(self, machine, address, size, data):
        stack = machine.reg_read(UC_X86_REG_ESP)
        first, second, mode = struct.unpack('<3I', machine.mem_read(stack + 8, 12))
        if machine.reg_read(UC_X86_REG_ECX) != 0x32000000:
            raise ValueError('unsupported scene')
        self.rays.append([*struct.unpack('<3I', machine.mem_read(first, 12)),
                          *struct.unpack('<3I', machine.mem_read(second, 12)), mode])
        super().scene_hit(machine, address, size, data)

    def inject(self, offset, fmt, *values):
        payload = struct.pack('<' + fmt, *values)
        self.uc.mem_write(KART + offset, payload)
        self.source.update(dict.fromkeys(range(offset, offset + len(payload)), 'fixture'))

    def run(self, label, dt, probe, loads):
        self.reset()
        self.uc.mem_write(KART, b'\xa5' * 0x2000)
        self.source, self.reads, self.rays, self.lateral = {}, set(), [], None
        signs = [value for pair in probe['wheel_signs'] for value in pair]
        preload = [*loads['force'], *loads['torque']]
        springs = [loads[key] for key in ('spring', 'bump_damping', 'rebound_damping')]
        for offset, values in [(0x90, probe['position']), (0x9c, probe['basis']), (0xc0, probe['velocity']),
                               (0x218, probe['scale']), (0x20c, probe['model_scale']), (0x650, probe['half_extents']),
                               (0x974, signs), (0x9d4, probe['prior_compression']), (0x794, springs),
                               (0x5ec, loads['gravity']), (0xaf4, preload)]:
            self.inject(offset, f'{len(values)}f', *values)
        self.inject(0x68, 'I', 0x32000000)
        self.inject(0x188, 'B', probe['prior_grounded'])
        self.inject(0xaf0, 'B', probe['jump_flag'])
        self.inject(0xdb0, 'B', probe['alternate_scene'])
        self.decoded = {0x9f4: probe['rest_height'], 0x4d8: probe['probe_scale'], 0x644: loads['mass']}
        self.hits = list(probe['hits'])
        self.stage = 'A37240'
        self.call(0xa37240, 'f', dt)
        if self.lateral is None:
            raise ValueError('missing lateral projection')
        pre = (WORDS(self, 0x5fc, 6) + WORDS(self, 0xaf4, 6) + WORDS(self, 0xb10, 3) +
               WORDS(self, 0xa38, 10) + [self.lateral] + WORDS(self, 0xa6c, 2))
        self.stage = 'A37420'
        grounded = self.call(0xa37420, 'fI', dt, int(probe['special_mode']))
        if self.hits or len(self.rays) != 4 or grounded not in (0, 1):
            raise ValueError('unsupported probe')
        mask = sum(value << index for index, value in enumerate(self.uc.mem_read(KART + 0x9c4, 4)))
        landing = self.uc.mem_read(KART + 0xae8, 1)[0]
        jump = self.uc.mem_read(KART + 0xaf0, 1)[0]
        contact = WORDS(self, 0x9d4, 8) + WORDS(self, 0x9c8, 3) + [mask, landing, grounded, jump]
        support = None
        if grounded:
            self.stage = 'A38550'
            self.call(0xa38550, 'f', dt)
            support = WORDS(self, 0x5fc, 6)
        hit_mask = sum(int(hit is not None) << index for index, hit in enumerate(probe['hits']))
        packed = [*probe['position'], *probe['basis'][2::3], dt, probe['rest_height'], *probe['half_extents'],
                  *springs, loads['mass'], *loads['gravity'], *preload, *signs, *probe['prior_compression'],
                  *(value for field in ('point', 'normal') for hit in probe['hits']
                    for value in (hit[field] if hit else [701, 702, 703]))]
        return dict(label=label, dt=dt, probe=probe, loads=loads, rays=self.rays, pre=pre, contact=contact,
                    support=support, slot=bits(packed) + [hit_mask, int(probe['prior_grounded']), 0])


def probes(dump):
    vehicle = ProbeVehicle(CAMERA['NativeCamera'](dump, 0x400000))
    cases, reads = [], set()
    for label, dt, probe, loads, raised in SUPPORT['cases']():
        if not label.startswith('sweep-') or dt not in (.001, .002) or probe['alternate_scene'] or probe['special_mode']:
            continue
        basis = ([1, 0, 0, 0, 1, 0, 0, 0, 1], [0, -1, 0, 1, 0, 0, 0, 0, 1])[len(cases) % 2]
        probe.update(basis=basis, velocity=[3, 4, 12], model_scale=[1, 1, 1], rest_height=.5,
                     jump_flag=bool(len(cases) % 2))
        cases.append(vehicle.run(label, dt, probe, loads))
        reads.update(vehicle.reads)
    return cases, sorted(reads)


class StrictState(dict):
    def get(self, key, default=None):
        return self[key]


def longitudinal():
    for dt in (.001, .002):
        for phase in (0, 1, 2):
            for previous in (0, 1):
                for throttle, brake in ((1, 0), (0, 1), (0, 0)):
                    yield StrictState(dt=dt, throttle=throttle, brake=brake, v_lateral=0, g_6bc=20, g_b44=1,
                                      g_80c=40, g_818=50, g_7dc=2.5, g_7e8=1.5, g_670=1.25, g_658=1,
                                      g_880=1, g_8bc=1, g_920=1, g_720=30, g_6c8=1, st_1c0=0, st_580=0,
                                      st_1a8=2, st_938=1, st_e00=phase, st_a7c=previous, v_forward=25,
                                      speed_world=25, mass=100, v_144=1, b0c=1, coef_6f4=9, coef_6f8=1,
                                      timer_a00=.4, b_614=0, b_6b8=0, b_5a4=0, b_1c=0, a74=1, e70=0,
                                      x64_mode=0, vec_a38=[1, 0, 0], vec_c9c8=[0, 1, 0], vec_a50=[0, 0, 1],
                                      vec_a44=[0, 1, 0], vec_c0=[0, 0, 25], acc_5fc=[1, 2, 3])


def forces(family, unsupported):
    directory = ROOT / f'gf3044-{family}/native-oracle'
    module = runpy.run_path(str(directory / 'oracle.py'))
    drive = family == 'drivetrain'
    time, stubs, internals = [0], [], [None, 1.0]
    machine = module['make_uc']() if drive else module['make_uc'](stubs, time, internals)
    states = longitudinal() if drive else (StrictState(row) for row in json.loads((directory / 'states.json').read_text())['states'] if row['group'] == 'synthetic')
    rows = []
    for index, state in enumerate(states):
        stubs.clear()
        internals[:] = [None, 1.0]
        time[0] = state['x64_mode'] if drive else int(state['time_now']) & 0xffffffff
        before = module['build_object'](state, state['dt'], module['SCRATCH_BASE'])
        after = module['run_native'](machine, before, state['dt'], time[0])
        if machine.reg_read(UC_X86_REG_EIP) != module['STOP_ADDR']:
            raise ValueError(f'incomplete {family} {index}')
        if stubs:
            unsupported.append(dict(label=f'{family}-{index}', reason=list(stubs), state=state))
            continue
        if drive:
            expected = [struct.unpack_from('<I', after, offset)[0] for offset in (0xa00, 0xc0, 0xc4, 0xc8, 0x5fc, 0x600, 0x604)]
        else:
            outputs = module['collect_outputs'](after, state, internals[1])
            expected = bits([outputs[name] for name in LATERAL])
        rows.append(dict(label=f'{family}-{index}', state=state, expected=expected))
    return rows


def main(output):
    dump = DUMP.read_bytes()
    if hashlib.sha256(dump).hexdigest() != DUMP_SHA256:
        raise ValueError('unsupported dump')
    chain, reads = probes(dump)
    vehicle = NativeVehicle(CAMERA['NativeCamera'](dump, 0x400000))
    rng = random.Random(3044)
    motion = [record(vehicle, values, stage, label=f'motion-{index}-{stage}') for index in range(400)
              for values in [random_input(index, rng)] for stage in (1, 2)]
    unsupported = []
    data = dict(dump=DUMP_SHA256, chain=chain, reads=reads, motion=motion, lateralFields=LATERAL,
                drivetrain=forces('drivetrain', unsupported), core=forces('core', unsupported),
                unsupported=unsupported)
    output.write_text(json.dumps(data, allow_nan=False, separators=(',', ':')) + '\n')
    print({key: len(data[key]) for key in ('chain', 'motion', 'drivetrain', 'core', 'unsupported')})


if __name__ == '__main__':
    main(Path(sys.argv[1]))
