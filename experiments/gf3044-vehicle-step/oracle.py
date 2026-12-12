import hashlib
import json
import random
import struct
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_X86, UC_MODE_32, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EBP, UC_X86_REG_ESP, UC_X86_REG_ECX, UC_X86_REG_EIP

image = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(image).hexdigest() != '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f':
    raise ValueError('expected the GF3044 flat image')
cpu = Uc(UC_ARCH_X86, UC_MODE_32)
cpu.mem_map(0x400000, (len(image) + 4095) & ~4095)
cpu.mem_write(0x400000, image)
base = 0x3001000
vehicle = 0x3002000
cpu.mem_map(0x3000000, 0x3000)
cpu.reg_write(UC_X86_REG_EBP, base)
cpu.reg_write(UC_X86_REG_ESP, base - 0x500)


def write(address, value):
    cpu.mem_write(address, struct.pack('<I', value))


def read(address):
    return struct.unpack('<I', cpu.mem_read(address, 4))[0]


def stop(cpu, address, size, data):
    cpu.emu_stop()


write(base - 4, vehicle)
cpu.mem_write(0x51d210, bytes.fromhex('8b01c3'))
cpu.hook_add(UC_HOOK_CODE, stop, begin=0xa356d7, end=0xa356d7)


def vector(previous, now):
    write(vehicle + 0x5d4, previous)
    write(base + 8, now)
    cpu.reg_write(UC_X86_REG_ECX, vehicle + 0x5d4)
    cpu.emu_start(0xa34c77, 0xa34cc8, count=64)
    if cpu.reg_read(UC_X86_REG_EIP) != 0xa34cc8:
        raise RuntimeError('elapsed block did not finish')
    elapsed = read(base - 0x1c)
    write(base - 0x20, elapsed)
    words = []
    for index in range(251):
        cpu.emu_start(0xa350db, 0xa35140, count=32)
        address = cpu.reg_read(UC_X86_REG_EIP)
        if address == 0xa356d7 and read(base - 0x20) == 0:
            return [previous, now, elapsed, index, *words]
        if address != 0xa35140:
            raise RuntimeError('step block did not finish')
        words.extend([read(base - 0x2c), read(base - 0xc)])
    raise RuntimeError('step capacity exceeded')


generator = random.Random(3044)
pairs = [(0, 0), (0, 500), (0, 0xffffffff), (1, 0xffffffff), (0xffffffff, 1),
         (0xfffffffe, 0xffffffff), (0xffffffff, 0xffffffff), (0x7fffffff, 0x80000002)]
pairs.extend((1000, 1000 + delta) for delta in range(-1, 502))
pairs.extend((generator.getrandbits(32), generator.getrandbits(32)) for index in range(128))
for previous, now in pairs:
    print(json.dumps(vector(previous, now), separators=(',', ':')))
