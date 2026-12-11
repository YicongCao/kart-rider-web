import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [vectors, output] = process.argv.slice(2);
if (!vectors || !output) throw new Error("usage: node compare-wasm.mjs vectors.json report.json");
const payload = JSON.parse(readFileSync(vectors, "utf8"));
const binary = readFileSync(new URL("./gf3044-native-attitude.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(binary);
const wasm = instance.exports;
if (wasm.gf3044NativeAttitudeVersion() !== 1 || wasm.gf3044NativeAttitudeSize() !== 208) {
  throw new Error("unexpected ABI version or size");
}
const slot = new DataView(wasm.memory.buffer, wasm.gf3044NativeAttitudeOffset(), 208);
const labels = ["position", "position", "position", ...Array(9).fill("basis"),
  "velocity", "velocity", "velocity", "omega", "omega", "omega"];
const ordered = (word) => word >= 0x80000000 ? 0xffffffff - word : word + 0x80000000;
const distance = (a, b) => Math.abs(ordered(a) - ordered(b));
const grouped = {};
const observed = [];
const floatWord = new DataView(new ArrayBuffer(4));
for (const test of payload.cases) {
  if (test.input.length !== 52 || test.expected.length !== 18) throw new Error("malformed vector");
  test.input.forEach((word, index) => slot.setUint32(index * 4, word, true));
  const rc = wasm.gf3044NativeAttitudeStep(test.stages);
  if (rc !== 0) throw new Error(`${test.case} stage ${test.stages} rejected: ${rc}`);
  const stats = grouped[test.stages] ??= {
    cases: 0, words: 0, exact: 0, maxUlp: 0, firstDifference: null,
  };
  stats.cases++;
  const actual = test.expected.map((_, index) => slot.getUint32(index * 4, true));
  const first = actual.findIndex((value, index) => value !== test.expected[index]);
  stats.words += actual.length;
  stats.exact += actual.filter((value, index) => value === test.expected[index]).length;
  stats.maxUlp = Math.max(stats.maxUlp, ...actual.map((word, index) => distance(word, test.expected[index])));
  if (first >= 0) stats.firstDifference ??= {
    case: test.case, step: test.step, index: first, field: labels[first],
    actual: actual[first], expected: test.expected[first], input: test.input,
  };
  if (test.observed) {
    const ulp = actual.map((word, index) => distance(word, test.observed[index]));
    const basisErrors = test.stages === 2 ? test.observed.slice(3, 12).map((word, index) => {
      floatWord.setUint32(0, word, true);
      return Math.abs(slot.getFloat32((index + 3) * 4, true) - floatWord.getFloat32(0, true));
    }) : null;
    observed.push({ step: test.step, simMs: test.sim_ms, stages: test.stages, landing: test.landing,
      ulp, basisMaxUlp: basisErrors ? Math.max(...ulp.slice(3, 12)) : null,
      basisMaxAbs: basisErrors ? Math.max(...basisErrors) : null });
  }
}

// Invalid dt and stage selector must leave every supplied word untouched.
const goodInput = payload.cases[0].input;
const badDt = goodInput.slice();
badDt[37] = 0;
for (const [stage, rejected] of [[0, goodInput], [3, badDt]]) {
  rejected.forEach((word, index) => slot.setUint32(index * 4, word, true));
  if (wasm.gf3044NativeAttitudeStep(stage) !== -1 || rejected.some((word, index) => slot.getUint32(index * 4, true) !== word)) {
    throw new Error("invalid request changed the ABI slot");
  }
}
const firstObservedDifference = observed.find((sample) => sample.ulp.some((ulp) => ulp !== 0)) ?? null;
const firstBasisObservedDifference = observed.find((sample) => sample.basisMaxUlp > 0) ?? null;
const landingWindows = observed.filter((sample) => sample.landing && sample.stages === 2).map((landing) => ({
  step: landing.step, simMs: landing.simMs,
  samples: observed.filter((sample) => sample.stages === 2 && sample.simMs >= landing.simMs - 200 && sample.simMs <= landing.simMs + 200),
}));
writeFileSync(output, JSON.stringify({
  provenance: payload.provenance, dumpSha256: payload.dump_sha256,
  wasmSha256: createHash("sha256").update(binary).digest("hex"), grouped, observed, firstObservedDifference, firstBasisObservedDifference, landingWindows,
}, null, 2) + "\n");
console.log(JSON.stringify(grouped, null, 2));
if (Object.values(grouped).some((stats) => stats.exact !== stats.words)) process.exitCode = 1;
