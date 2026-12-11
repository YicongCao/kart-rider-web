import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [vectorsPath, reportPath] = process.argv.slice(2);
if (!vectorsPath || !reportPath) throw new Error('usage: node verify.mjs vectors.json report.json');
const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8'));
const bytes = readFileSync(new URL('./gf3044-drive-camera.wasm', import.meta.url));
const module = await WebAssembly.compile(bytes);
if (WebAssembly.Module.imports(module).length) throw new Error('Drive module must have no imports');
const { exports: wasm } = await WebAssembly.instantiate(module);
const size = wasm.gf3044DriveCameraSize();
if (wasm.gf3044DriveCameraAbiVersion() !== 1 || size !== 0x16c) throw new Error('unexpected ABI');
const slot = new DataView(wasm.memory.buffer, wasm.gf3044DriveCameraOffset(), size);

const ordered = (word) => word >= 0x80000000 ? 0xffffffff - word : word + 0x80000000;
const ulp = (a, b) => Math.abs(ordered(a) - ordered(b));
const scratch = new DataView(new ArrayBuffer(4));
function floatWord(value) {
  scratch.setFloat32(0, value, true);
  return scratch.getUint32(0, true);
}
function wordFloat(word) {
  scratch.setUint32(0, word, true);
  return scratch.getFloat32(0, true);
}
function install(words) {
  if (words.length !== size / 4) throw new Error('malformed slot');
  words.forEach((word, i) => slot.setUint32(i * 4, word, true));
}
function wordsAtSlot() {
  return Array.from({ length: size / 4 }, (_, i) => slot.getUint32(i * 4, true));
}
function metric() {
  return { words: 0, exact: 0, maxUlp: 0, maxAbs: 0, firstDifference: null };
}
function compare(stats, actual, expected, context, isFloat) {
  stats.words++;
  if (actual === expected) {
    stats.exact++;
    return;
  }
  const distance = isFloat ? ulp(actual, expected) : null;
  const abs = isFloat ? Math.abs(wordFloat(actual) - wordFloat(expected)) : null;
  stats.maxUlp = Math.max(stats.maxUlp, distance ?? 0);
  stats.maxAbs = Math.max(stats.maxAbs, abs ?? 0);
  stats.firstDifference ??= { ...context, actual, expected, ulp: distance, abs };
}

const output = metric();
const state = metric();
let exactFrames = 0;
const checkpoints = [];
const synthetic = Array.isArray(vectors.synthetic) ? vectors.synthetic : [];
if (!synthetic.length) throw new Error('no synthetic vectors');
for (const test of synthetic) {
  install(test.input);
  if (wasm.gf3044DriveCameraStep() !== 0) throw new Error(`step rejected synthetic case ${test.id}`);
  const got = wordsAtSlot();
  const fields = [];
  for (let index = 0; index < got.length; index++) {
    const offset = index * 4;
    const outputWord = 0x134 <= offset && offset <= 0x164;
    const stateFloat = 0x98 <= offset && offset <= 0xC4;
    compare(outputWord ? output : state, got[index], test.expected[index], { id: test.id, offset }, outputWord || stateFloat);
    if (got[index] !== test.expected[index]) fields.push(offset);
  }
  if (!fields.length) exactFrames++;
  else if (checkpoints.length < 8) checkpoints.push({ id: test.id, differingOffsets: fields, actual: got });
  install(test.input);
  slot.setUint32(0x80, test.expected[0x80 / 4], true);
  if (wasm.gf3044DriveCameraFilterLens() !== 0 || slot.getUint32(0xB8, true) !== test.expected[0xB8 / 4]) {
    throw new Error(`independent lens export differs from x86 in case ${test.id}`);
  }
}

let rejectionTests = 0;
const warmCase = synthetic.find(({ input }) => input[0x90 / 4] === 1 && !(input[0xF8 / 4] & 1));
for (const [offset, word] of [[0xF0, 2], [0x90, 2], [0xF8, 32], [0x11C, 0x7FC00000], [0xFC, 0], [0xBC, floatWord(99999)]]) {
  const invalid = warmCase.input.slice();
  invalid[offset / 4] = word;
  install(invalid);
  if (wasm.gf3044DriveCameraStep() !== -1 || wordsAtSlot().some((value, i) => value !== invalid[i])) {
    throw new Error(`invalid slot mutated memory at +${offset.toString(16)}`);
  }
  rejectionTests++;
}

// Lens-only hypotheses. All are run independently against one earlier recorded
// exit +B8 and the gap between calls. No result is fed back to choose a branch.
const hypotheses = {
  ordinary: 0,
  ordinaryWideAorC: 2,
  ordinaryWideB: 4,
  fast: 1,
  fastWideAorC: 3,
};
const lens = Object.fromEntries(Object.keys(hypotheses).map((key) => [key, metric()]));
const rows = [];
for (const row of vectors.air7) {
  const lensHypotheses = {};
  if (row.prior_base_fov !== null) {
    const expected = floatWord(row.observed_base_fov);
    for (const [key, flags] of Object.entries(hypotheses)) {
      slot.setUint32(0x80, row.call_gap_ms, true);
      slot.setUint32(0x90, 1, true);
      slot.setFloat32(0xB8, row.prior_base_fov, true);
      slot.setUint32(0xF0, 1, true);
      slot.setUint32(0xF8, flags, true);
      if (wasm.gf3044DriveCameraFilterLens() !== 0) throw new Error(`lens rejected air7 frame ${row.seq}`);
      const actual = slot.getUint32(0xB8, true);
      compare(lens[key], actual, expected, { seq: row.seq }, true);
      lensHypotheses[key] = { result: wordFloat(actual), ulp: ulp(actual, expected), abs: Math.abs(wordFloat(actual) - wordFloat(expected)) };
    }
  }
  rows.push({ ...row, fullStatus: 'UNVERIFIED', lensStatus: row.prior_base_fov === null ? 'missing-previous-lens' : 'inferred-lens-only', lensHypotheses });
}
const report = {
  wasmSha256: createHash('sha256').update(bytes).digest('hex'),
  nativeDumpSha256: vectors.dump_sha256,
  air7Sha256: vectors.air7_sha256,
  synthetic: { cases: synthetic.length, exactSlots: exactFrames, output, state, rejectionTests, checkpoints },
  air7: { recorded: rows.length, verifiedComplete: 0, missingFullInputs: rows.length,
    lensHypotheses: lens, rows },
};
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ synthetic: report.synthetic, air7: { ...report.air7, rows: undefined } }, null, 2));
if (exactFrames !== synthetic.length) process.exitCode = 1;
