import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [vectorsPath, reportPath] = process.argv.slice(2);
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8"));
const { instance: { exports: wasm } } = await WebAssembly.instantiate(
  readFileSync(new URL("./gf3044-scene-ray.wasm", import.meta.url)),
);
assert.equal(wasm.gf3044SceneRayVersion(), 1);
const slot = new DataView(wasm.memory.buffer, wasm.gf3044SceneRayOffset(), wasm.gf3044SceneRaySize());
const fields = ["kind", "point.x", "point.y", "point.z", "normal.x", "normal.y", "normal.z", "t", "material",
  "surface.x", "surface.y", "surface.z", "motion.x", "motion.y", "motion.z"];
const tally = Object.fromEntries(fields.map(field => [field, { exact: 0, compared: 0, maxUlp: 0 }]));
const mismatches = [];
const ordered = word => word >>> 31 ? (~word) >>> 0 : word + 0x80000000;
const results = vectors.map(({ label, origin, direction, flags, candidates, gridCalls, words }) => {
  [...origin, ...direction].forEach((value, index) => slot.setFloat32(index * 4, value, true));
  slot.setUint32(24, flags, true);
  slot.setUint32(28, candidates.length, true);
  candidates.forEach((row, i) => row.forEach((value, j) => {
    const offset = 92 + i * 80 + j * 4;
    if (j === 0 || j === 13) slot.setUint32(offset, value, true);
    else slot.setFloat32(offset, value, true);
  }));
  assert.equal(wasm.gf3044SceneRayStep(), 0, label);
  const actual = fields.map((_, index) => slot.getUint32(32 + index * 4, true));
  actual.forEach((word, index) => {
    const field = fields[index];
    const result = tally[field];
    result.compared++;
    if (word === words[index]) result.exact++;
    else {
      if (field !== "kind" && field !== "material") {
        result.maxUlp = Math.max(result.maxUlp, Math.abs(ordered(word) - ordered(words[index])));
      }
      mismatches.push({ label, field, native: words[index], wasm: word });
    }
  });
  return { label, gridCalls, native: words, wasm: actual };
});
const exact = Object.values(tally).reduce((total, field) => total + field.exact, 0);
const report = { vectors: vectors.length, exact, words: vectors.length * fields.length, fields: tally, mismatches, results };
writeFileSync(reportPath, `${JSON.stringify(report)}\n`);
console.log(`${report.vectors} native rays, ${exact}/${report.words} words exact`);
if (mismatches.length) {
  console.error(mismatches.slice(0, 10));
  process.exitCode = 1;
}
