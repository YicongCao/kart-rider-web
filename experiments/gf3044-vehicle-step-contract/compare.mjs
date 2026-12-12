import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as core from '../gf3044-core/layout.mjs';
import * as drive from '../gf3044-drivetrain/layout.mjs';

const source = readFileSync(process.argv[2]);
const data = JSON.parse(source);
assert.equal(data.dump, '7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f');
const hashes = {};
const stats = {};
const results = [];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function load(directory, name = directory) {
  const bytes = readFileSync(new URL(`../gf3044-${directory}/gf3044-${name}.wasm`, import.meta.url));
  hashes[name] = hash(bytes);
  return (await WebAssembly.instantiate(bytes)).instance.exports;
}
const support = await load('support', 'native-support');
const motion = await load('native-attitude');
const longitudinal = await load('drivetrain');
const lateral = await load('core');
const scratch = new DataView(new ArrayBuffer(4));
const round = Math.fround;
function finite(value) {
  assert(Number.isFinite(value) && Number.isFinite(round(value)), `unsupported f32 ${value}`);
  return round(value);
}
function word(value) {
  scratch.setFloat32(0, finite(value), true);
  return scratch.getUint32(0, true);
}
function check(raw, integer = false) {
  assert(Number.isInteger(raw) && raw >= 0 && raw <= 0xffffffff, `unsupported word ${raw}`);
  if (!integer) assert((raw & 0x7f800000) !== 0x7f800000, 'nonfinite word');
  return raw;
}
const ordered = raw => raw >>> 31 ? (~raw) >>> 0 : raw + 0x80000000;
const hex = raw => '0x' + raw.toString(16).padStart(8, '0');
function compare(stage, label, expected, actual, integers = [], fields = []) {
  assert.equal(expected.length, actual.length);
  const summary = stats[stage] ??= { vectors: 0, exact: 0, words: 0, maxUlp: 0, first: null };
  summary.vectors++;
  for (const [index, value] of actual.entries()) {
    const integer = integers.includes(index);
    const native = check(expected[index], integer);
    check(value, integer);
    summary.words++;
    if (value === native) summary.exact++;
    else summary.first ??= { label, index, field: fields[index], native: hex(native), actual: hex(value) };
    if (!integer) summary.maxUlp = Math.max(summary.maxUlp, Math.abs(ordered(value) - ordered(native)));
  }
  results.push({ stage, label, actual });
}
function writeWords(view, values, count, floats) {
  assert.equal(values.length, count);
  values.forEach((raw, index) => view.setUint32(4 * index, check(raw, index >= floats), true));
}
const readWords = (view, start, count) => Array.from({ length: count }, (_, index) =>
  view.getUint32(4 * (start + index), true));
const dot = (left, right) => left.reduce((sum, value, index) => sum + value * right[index], 0);
const slot = new DataView(support.memory.buffer, support.gf3044SupportOffset(), support.gf3044SupportSize());
assert.equal(slot.byteLength, 324);
for (const row of data.chain) {
  const { label, probe, loads } = row;
  assert.equal(probe.special_mode, false);
  assert.equal(probe.alternate_scene, false);
  assert.equal(typeof probe.jump_flag, 'boolean');
  assert.equal(typeof probe.prior_grounded, 'boolean');
  assert.deepEqual(probe.model_scale, [1, 1, 1]);
  assert.deepEqual(probe.scale, [1, 1, 1]);
  assert.equal(probe.rest_height, 0.5);
  assert([0.001, 0.002].includes(row.dt));
  const column = index => [0, 3, 6].map(base => finite(probe.basis[base + index]));
  const right = column(0), up = column(2), forward = column(1).map(value => -value);
  const velocity = probe.velocity.map(finite);
  const initial = [...loads.force, ...loads.torque, ...Array(9).fill(0), ...right, ...up, ...forward,
    ...[forward, right, up].map(axis => dot(velocity, axis)), Math.sqrt(dot(velocity, velocity))];
  assert.equal(initial.length, 28);
  compare('A37240', label, row.pre, initial.map(word));
  const rays = probe.wheel_signs.flatMap(signs => {
    const offset = probe.half_extents.map((extent, index) =>
      round(round(finite(extent) * finite(probe.probe_scale)) * finite(signs[index])));
    const start = probe.position.map((value, index) => {
      const center = round(finite(value) + round(up[index] * probe.rest_height));
      return round(round(center + round(right[index] * offset[0])) + round(forward[index] * offset[1]));
    });
    return [...start.map(word), ...up.map(value => word(value * probe.rest_height * -2)), 0];
  });
  assert.equal(rays.length, 28);
  compare('A37420-rays', label, row.rays.flat(), rays, [6, 13, 20, 27]);
  const hits = probe.hits.filter(hit => hit !== null).length;
  assert.equal(probe.hits.length, 4);
  for (const hit of probe.hits) {
    if (hit === null) continue;
    assert([1, 2].includes(hit.kind), 'unsupported hit kind');
    assert.equal(hit.point.length, 3);
    assert.equal(hit.normal.length, 3);
  }
  const mask = probe.hits.reduce((sum, hit, index) => sum | (Number(hit !== null) << index), 0);
  const packed = [...probe.position, ...up, row.dt, probe.rest_height, ...probe.half_extents,
    loads.spring, loads.bump_damping, loads.rebound_damping, loads.mass, ...loads.gravity,
    ...loads.force, ...loads.torque, ...probe.wheel_signs.flat(), ...probe.prior_compression,
    ...['point', 'normal'].flatMap(field => probe.hits.flatMap(hit => hit === null ? [701, 702, 703] : hit[field]))];
  assert.deepEqual(row.slot, [...packed.map(word), mask, Number(probe.prior_grounded), 0]);
  writeWords(slot, row.slot, 62, 59);
  assert.equal(support.gf3044SupportStep(), 0, label);
  const flags = readWords(slot, 79, 2);
  compare('A37420-contact', label, row.contact, [...readWords(slot, 62, 11), ...flags,
    Number(flags[0] !== 0), hits > 2 ? 0 : Number(probe.jump_flag)], [11, 12, 13, 14]);
  if (hits) compare('A38550', label, row.support, readWords(slot, 73, 6));
  else assert.equal(row.support, null);
}

const attitude = new DataView(motion.memory.buffer, motion.gf3044NativeAttitudeOffset(), 208);
for (const row of data.motion) {
  assert([1, 2].includes(row.stages));
  assert.equal(row.expected.length, 18);
  writeWords(attitude, row.input, 52, 48);
  assert.equal(motion.gf3044NativeAttitudeStep(row.stages), 0, row.label);
  if (row.stages === 1) compare('A3BF10', row.label, row.expected.slice(12), readWords(attitude, 12, 6));
  else compare('A3E2B0', row.label, row.expected.slice(0, 12), readWords(attitude, 0, 12));
}

function forces(stage, rows, layout, wasm, entry, inputs, outputs, integers) {
  const view = new DataView(wasm.memory.buffer, 0, layout.STATE_SIZE);
  for (const row of rows) {
    const state = layout === drive ? drive.withVectors(row.state) : row.state;
    new Uint8Array(view.buffer, 0, view.byteLength).fill(0xa5);
    for (const name of inputs) {
      const value = state[name];
      assert(Object.hasOwn(state, name), `unsupported ${row.label} ${name}`);
      if (integers.test(name)) {
        assert.equal(value | 0, value, name);
        view.setInt32(layout.OFFSETS[name], value, true);
      } else view.setFloat32(layout.OFFSETS[name], finite(value), true);
    }
    assert.equal(wasm[entry](0), 0, row.label);
    const actual = outputs.map(name => {
      assert(Object.hasOwn(layout.OFFSETS, name), name);
      return view.getUint32(layout.OFFSETS[name], true);
    });
    compare(stage, row.label, row.expected, actual, [], outputs);
  }
}
forces('A387C0', data.drivetrain, drive, longitudinal, 'gf3044A387C0Drivetrain', drive.FIELDS.slice(0, -2),
  ['timer_a00', 'c0_x', 'c0_y', 'c0_z', 'acc_x', 'acc_y', 'acc_z'], /^(st_|b_|a74$|e70$|x64_mode$)/);
assert.equal(data.lateralFields.length, 24);
forces('A39040', data.core, core, lateral, 'gf3044A39040Surface0',
  core.FIELDS.slice(0, core.FIELDS.indexOf('gauge_mode_1cc')), data.lateralFields,
  /^(drift_cnt_limit|status|drift_event_fired)$/);
assert.deepEqual(Object.values(stats).map(summary => summary.vectors), [86, 86, 86, 80, 400, 400, 36, 164]);
assert.equal(data.unsupported.length, 16);
console.log(JSON.stringify(stats, null, 2));
writeFileSync(process.argv[3], JSON.stringify({ source: hash(source), hashes, stats, results }) + '\n');
if (Object.values(stats).some(summary => summary.first)) process.exitCode = 1;
