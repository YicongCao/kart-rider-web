import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [vectorsPath, outputPath] = process.argv.slice(2);
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8"));
const bytes = readFileSync(new URL("../gf3044-native-support.wasm", import.meta.url));
const { instance: { exports: wasm } } = await WebAssembly.instantiate(bytes);
const memory = new DataView(wasm.memory.buffer, wasm.gf3044SupportOffset(), wasm.gf3044SupportSize());
const fields = [
  ...Array.from({ length: 4 }, (_, i) => `compression[${i}]`),
  ...Array.from({ length: 4 }, (_, i) => `delta[${i}]`),
  ...["meanNormal", "force", "torque"].flatMap(name => ["x", "y", "z"].map(axis => `${name}.${axis}`)),
  "contactMask", "landing",
];
const tally = Object.fromEntries(fields.map(field => [field, { exact: 0, compared: 0, maxUlp: 0 }]));
const mismatches = [];
const ordered = word => word >>> 31 ? (~word) >>> 0 : word + 0x80000000;
for (const { label, floats, flags, words } of vectors) {
  assert.equal(floats.length, 59);
  assert.equal(flags.length, 3);
  assert.equal(words.length, fields.length);
  floats.forEach((value, index) => memory.setFloat32(index * 4, value, true));
  flags.forEach((value, index) => memory.setUint32((59 + index) * 4, value, true));
  assert.equal(wasm.gf3044SupportStep(), 0, label);
  words.forEach((expected, index) => {
    const actual = memory.getUint32((62 + index) * 4, true);
    const field = fields[index];
    const result = tally[field];
    result.compared++;
    if (actual === expected) result.exact++;
    else {
      result.maxUlp = Math.max(result.maxUlp, Math.abs(ordered(actual) - ordered(expected)));
      mismatches.push({ label, field, actual, expected });
    }
  });
}
const exact = Object.values(tally).reduce((total, field) => total + field.exact, 0);
const summary = { vectors: vectors.length, exact, words: vectors.length * fields.length, fields: tally, mismatches };
if (outputPath) writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`${summary.vectors} native vectors, ${exact}/${summary.words} words exact`);
if (mismatches.length) process.exitCode = 1;
