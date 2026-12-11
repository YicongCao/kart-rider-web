#!/usr/bin/env python3
"""Collect raw GF3044 A37420/A38550 words with four supplied scene hits."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from random import Random
import struct
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'gf3044-native-attitude'))
from fixtures import physics
from oracle import CAMERA, DUMP_SHA256, KART, NativeVehicle

ZERO = [0, 0, 0]
IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1]
SIGNS = [[1, 1], [-1, 1], [1, -1], [-1, -1]]


def cases():
    for row in physics():
        if probe := row['x86'].get('probe'):
            loads = row['x86'].get('loads', dict(spring=8, bump_damping=0, rebound_damping=0,
                                               gravity=[0, 0, -1], mass=8, force=ZERO, torque=ZERO))
            yield f"archived-{row['step']}", row['dt'], probe, loads, False

    rng = Random(0xa37420)
    for index in range(512):
        dt = (0.001, 0.002, 0.008)[index % 3]
        mask = index % 16
        basis = (IDENTITY, [0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8])[index // 16 % 2]
        up = basis[2::3]
        position = [rng.uniform(-154, 116), rng.uniform(-32, 93), rng.uniform(-55, 74)]
        rest = (0, 0.25, 0.5, 0.8)[index // 4 % 4]
        points = [[coordinate + axis * rng.uniform(-1.7, 1.7) for coordinate, axis in zip(position, up)] for _ in range(4)]
        if index % 8 == 1:
            points[0] = position[:]
        hits = [
            { 'kind': wheel % 2 + 1, 'point': points[wheel],
              'normal': [rng.uniform(-0.35, 0.35), rng.uniform(-0.25, 0.25),
                         (-1 if index % 11 == 2 else 1) * rng.uniform(0.8, 1)] }
            if mask & (1 << wheel) else None for wheel in range(4)
        ]
        coefficients = [rng.uniform(0.4, 2), rng.uniform(0.5, 2)]
        raised = index % 3 == 0
        probe = dict(basis=basis, position=position, scale=[1, 1, 1],
                     model_scale=[1, 1, 0.2 if raised else 1], wheel_signs=SIGNS,
                     half_extents=coefficients, prior_compression=[rng.uniform(0, 2 * rest) for _ in range(4)],
                     prior_grounded=(index % 5 == 0), alternate_scene=bool(index & 16), special_mode=bool(index & 32),
                     rest_height=rest, probe_scale=0.8, hits=hits)
        loads = dict(spring=rng.uniform(10, 3550), bump_damping=rng.uniform(0, 100),
                     rebound_damping=rng.uniform(0, 90), gravity=[0, 0, -58.8], mass=rng.uniform(52, 160),
                     force=[rng.uniform(-12, 12) for _ in range(3)], torque=[rng.uniform(-48, 26) for _ in range(3)])
        yield f'sweep-{index}', dt, probe, loads, raised


def words(vehicle, offset, count):
    return list(struct.unpack(f'<{count}I', vehicle.uc.mem_read(KART + offset, 4 * count)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--dump', type=Path, default=Path('/private/tmp/gf3044_dump.bin'))
    args = parser.parse_args()
    dump = args.dump.read_bytes()
    if sha256(dump).hexdigest() != DUMP_SHA256:
        raise ValueError('unsupported GF3044 dump')
    vehicle = NativeVehicle(CAMERA['NativeCamera'](dump, 0x400000))
    vectors = []
    for label, dt, probe, loads, raised in cases():
        vehicle.probe(probe, dt)
        assert (vehicle.call(0xa26110) == 1) == raised, label
        vehicle.loads(loads, dt)
        contact_mask = sum(value << index for index, value in enumerate(vehicle.uc.mem_read(KART + 0x9c4, 4)))
        hit_mask = sum(int(hit is not None) << index for index, hit in enumerate(probe['hits']))
        landing = vehicle.uc.mem_read(KART + 0xae8, 1)[0]
        floats = [*probe['position'], *probe['basis'][2::3], dt, probe['rest_height'], *probe['half_extents'],
                  *(loads[key] for key in ('spring', 'bump_damping', 'rebound_damping', 'mass')),
                  *loads['gravity'], *loads['force'], *loads['torque'],
                  *(value for pair in probe['wheel_signs'] for value in pair), *probe['prior_compression'],
                  *(value for hit in probe['hits'] for value in (hit['point'] if hit else ZERO)),
                  *(value for hit in probe['hits'] for value in (hit['normal'] if hit else ZERO))]
        vectors.append(dict(label=label, floats=floats, flags=[hit_mask, int(probe['prior_grounded']), int(raised)],
                            words=words(vehicle, 0x9d4, 8) + words(vehicle, 0x9c8, 3) + words(vehicle, 0x5fc, 6) +
                            [contact_mask, landing]))
    args.output.write_text(json.dumps(vectors, separators=(',', ':')) + '\n')
    print(f'{len(vectors)} GF3044 x86 vectors')


if __name__ == '__main__':
    main()
