import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const binary = readFileSync(process.argv[2] ?? new URL('./gf3044_air_force.wasm', import.meta.url));
const { instance } = await WebAssembly.instantiate(binary);
const { memory, air_input, air_output, air_run } = instance.exports;
const input = new Uint32Array(memory.buffer, air_input(), 42);
const output = new Uint32Array(memory.buffer, air_output(), 26);
const fields = ['version', 'bytes', 'valid', 'reason', 'a74', 'a7c', 'a88', 'a28',
  ...['join_force', 'join_torque', 'drag_force', 'drag_torque', 'force', 'torque']
    .flatMap(field => ['x', 'y', 'z'].map(axis => `${field}.${axis}`))];
const lines = readFileSync(new URL('./vectors.jsonl', import.meta.url), 'utf8').trimEnd().split('\n');
const counts = new Array(fields.length).fill(0);
const reasons = new Array(8).fill(0);
const masks = new Set();
const names = new Set();
let nativePassed = 0, rejectedPassed = 0, exact = 0, maxUlp = 0, firstDiff;

function ordered(word) {
  return word >= 0x80000000 ? 0xffffffff - word : 0x80000000 + word;
}

function decode(snapshot, length) {
  assert.equal(snapshot.words.length, length);
  assert.equal(snapshot.f32.length, length);
  const words = Uint32Array.from(snapshot.words, word => {
    assert.match(word, /^[0-9a-f]{8}$/);
    return Number.parseInt(word, 16);
  });
  new Float32Array(words.buffer).forEach((value, index) => {
    const view = Number.isFinite(value) ? value : Number.isNaN(value) ? 'nan' : value < 0 ? '-inf' : 'inf';
    assert.equal(snapshot.f32[index], view);
  });
  return words;
}

for (const line of lines) {
  const record = JSON.parse(line);
  const { name, args, hits } = record;
  assert(!names.has(name), name);
  names.add(name);
  const source = decode(record.input, input.length);
  const expected = decode(record.output, output.length);
  const reason = expected[3];
  assert(reason < reasons.length);
  reasons[reason]++;
  assert.deepEqual([...expected.slice(0, 4)], [1, 104, Number(!reason), reason]);
  if (reason) {
    assert.equal(hits.length, 0);
    assert(expected.slice(4).every(word => word === 0));
  } else {
    masks.add(source[2]);
    const air = !source[2] && !source[3] && !source[4];
    assert.equal(hits.includes('a3b990'), air, name);
    assert.equal(hits.includes('a3ba12'), air, name);
    assert.equal(hits.filter(hit => hit === 'a3bba0').length, 1, name);
    assert.equal(hits.includes('faf7bb'), Boolean(source[3] || source[5]), name);
  }
  input.set(source);
  output.fill(0xdeadbeef);
  assert.equal(air_run(...args), reason, name);
  assert.deepEqual(input, source, name);
  let passed = true;
  output.forEach((actual, index) => {
    if (actual === expected[index]) {
      exact++;
      if (!reason) counts[index]++;
    } else {
      passed = false;
      firstDiff ??= { name, field: fields[index], expected: record.output.words[index],
        actual: actual.toString(16).padStart(8, '0') };
      if (!reason && index >= 7) maxUlp = Math.max(maxUlp, Math.abs(ordered(actual) - ordered(expected[index])));
    }
  });
  if (passed && !reason) nativePassed++;
  if (passed && reason) rejectedPassed++;
}
assert.equal(masks.size, 16);
assert(reasons.every(count => count > 0));
const native = reasons[0];
console.table(fields.slice(4).map((field, index) => ({ field, offset: (index + 4) * 4,
  exact: counts[index + 4], total: native })));
console.log(JSON.stringify({ native: `${nativePassed}/${native}`,
  nativeWords: `${counts.slice(4).reduce((sum, count) => sum + count, 0)}/${native * 22}`,
  rejected: `${rejectedPassed}/${lines.length - native}`, reasons,
  allWords: `${exact}/${lines.length * 26}`, maxUlp, firstDiff: firstDiff ?? 'none' }));
if (firstDiff) process.exitCode = 1;
