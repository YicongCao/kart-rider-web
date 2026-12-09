#!/usr/bin/env node
/*
 * Compare the native Unicorn oracle outputs (native.json) for 0xA387C0
 * against the WASM drivetrain kernel on the same deterministic states.
 *
 * Reports per field / per group: bit-exact counts, max ulp distance and
 * max relative error. Also compares the branch id the kernel recorded
 * against the JS-side asm classification (control-flow cross-check).
 *
 * Usage: node compare.mjs states.json native.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const { OFFSETS, readState, writeState, withVectors } = await import(
  join(repo, "layout.mjs")
);

const statesPath = process.argv[2] ?? "states.json";
const nativePath = process.argv[3] ?? "native.json";

const payload = JSON.parse(readFileSync(statesPath, "utf8"));
const states = payload.states ?? payload;
const native = JSON.parse(readFileSync(nativePath, "utf8"));

const wasmBytes = readFileSync(join(repo, "gf3044-drivetrain.wasm"));
const { instance } = await WebAssembly.instantiate(wasmBytes);
const memory = new DataView(instance.exports.memory.buffer);

/* native.json keeps vector aliases; the wasm layout uses components */
const NATIVE_TO_WASM = {
  "timer_a00": "timer_a00",
  "vec_c0": ["c0_x", "c0_y", "c0_z"],
  "acc_5fc": ["acc_x", "acc_y", "acc_z"],
};

const f = Math.fround;

function ulpDistance(a, b) {
  if (a === b) return 0;
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  const ua = new Uint32Array(Float32Array.from([a]).buffer)[0];
  const ub = new Uint32Array(Float32Array.from([b]).buffer)[0];
  const diff = Math.abs(ua - ub);
  return Math.min(diff, 0x100000000 - diff);
}

function relErr(a, b) {
  if (a === b) return 0;
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-30);
}

/* Expected branch id, transcribed from the asm control flow. */
function expectBranch(s) {
  if (s.b_1c !== 0) return 0;
  if (s.throttle > 0 && s.st_1c0 === 0 && s.st_580 === 0) return 1;
  const b = s.brake;
  const c0 = [...(s.vec_c0 ?? [s.c0_x, s.c0_y, s.c0_z])];
  if (b <= 0 && s.st_1c0 === 0 && s.st_580 === 0) {
    if (s.v_forward > 0.5 || s.v_forward < -0.5) return 2;
    return 2;
  }
  let flag = 1;
  if (s.v_forward < 0.5) {
    let timer = f(f(s.timer_a00) + f(s.dt));
    if (s.v_forward < -0.5) timer = 1;
    if (timer > 0.2) {
      if (s.st_1c0 === 0 && s.st_580 === 0) flag = 0;
      else if (s.v_forward >= -0.5) {
        c0[0] = 0; c0[1] = 0; c0[2] = 0;
        flag = 0;
      }
    } else {
      if (Math.abs(s.v_lateral) < 0.2) {
        c0[0] = 0; c0[1] = 0; c0[2] = 0;
        flag = 0;
      }
    }
  }
  if (flag === 0) {
    const len2 = f(f(f(c0[0] * c0[0]) + f(c0[1] * c0[1])) + f(c0[2] * c0[2]));
    if (s.b0c <= 0 || len2 <= 0) return 3;
  }
  /* slope chain coefficient choice */
  const len2 = f(f(f(c0[0] * c0[0]) + f(c0[1] * c0[1])) + f(c0[2] * c0[2]));
  const a44 = s.vec_a44 ?? [s.a44_x, s.a44_y, s.a44_z];
  const a38 = s.vec_a38 ?? [s.a38_x, s.a38_y, s.a38_z];
  const c9c8 = s.vec_c9c8 ?? [s.c9c8_x, s.c9c8_y, s.c9c8_z];
  const len = Math.sqrt(len2);
  let nx = f(c0[0] / len), ny = f(c0[1] / len), nz = f(c0[2] / len);
  const d1 = f(f(f(nx * a44[0]) + f(ny * a44[1])) + f(nz * a44[2]));
  nx = f(nx - f(a44[0] * d1));
  ny = f(ny - f(a44[1] * d1));
  nz = f(nz - f(a44[2] * d1));
  const tx = f(f(a38[1] * c9c8[2]) - f(a38[2] * c9c8[1]));
  const ty = f(f(a38[2] * c9c8[0]) - f(a38[0] * c9c8[2]));
  const tz = f(f(a38[0] * c9c8[1]) - f(a38[1] * c9c8[0]));
  const d2 = f(f(f(nx * tx) + f(ny * ty)) + f(nz * tz));
  return d2 > 0.8 ? 4 : 5;
}

const stats = {};
const rows = [];
let branchMismatch = 0;
for (let i = 0; i < states.length; i++) {
  const state = states[i];
  const nativeOut = native[i];
  if (!nativeOut || nativeOut.error) continue;
  const flat = withVectors({ ...state });
  writeState(memory, flat);
  instance.exports.gf3044A387C0Drivetrain(0);
  const wasmOut = readState(memory);
  const row = { index: i, group: state.group, branch: wasmOut.branch };
  for (const [natKey, wasmKeys] of Object.entries(NATIVE_TO_WASM)) {
    const wasmFields = Array.isArray(wasmKeys) ? wasmKeys : [wasmKeys];
    for (let ci = 0; ci < wasmFields.length; ci += 1) {
      const field = wasmFields[ci];
      const n = Array.isArray(nativeOut[natKey])
        ? nativeOut[natKey][ci]
        : nativeOut[natKey];
      const w = wasmOut[field];
      const ok = n === w || (Number.isNaN(n) && Number.isNaN(w));
      const key = `${state.group}|${field}`;
      const st = (stats[key] ??= {
        group: state.group, field, total: 0, exact: 0, maxUlp: 0, maxRel: 0,
      });
      st.total += 1;
      if (ok) st.exact += 1;
      else {
        st.maxUlp = Math.max(st.maxUlp, ulpDistance(n, w));
        st.maxRel = Math.max(st.maxRel, relErr(n, w));
      }
      row[`${field}_exact`] = ok;
    }
  }
  const expected = expectBranch(state);
  row.branch_exact = expected === wasmOut.branch;
  if (!row.branch_exact) branchMismatch += 1;
  rows.push(row);
}

function summarize(label, rowFilter, entryFilter) {
  const groupRows = rows.filter(rowFilter);
  const entries = Object.values(stats).filter(entryFilter);
  let total = 0, exact = 0;
  const bad = [];
  for (const e of entries) {
    total += e.total;
    exact += e.exact;
    if (e.exact < e.total) {
      bad.push(`${e.group}/${e.field} exact ${e.exact}/${e.total} maxUlp ${e.maxUlp} maxRel ${e.maxRel.toExponential(3)}`);
    }
  }
  const branchBad = groupRows.filter((r) => !r.branch_exact).length;
  console.log(`\n[${label}] states: ${groupRows.length}, comparisons: ${total}, bit-exact: ${exact}, mismatched: ${total - exact}, branch mismatches: ${branchBad}`);
  for (const line of bad.slice(0, 20)) console.log("    " + line);
  return { total, exact, bad, branchBad };
}

summarize("ALL", () => true, () => true);
for (const g of [...new Set(states.map((s) => s.group))]) {
  summarize(g.toUpperCase(), (r) => r.group === g, (e) => e.group === g);
}

writeFileSync("compare-summary.json", JSON.stringify({
  totals: Object.fromEntries(Object.values(stats).map((e) => [`${e.group}|${e.field}`, `${e.exact}/${e.total} maxUlp ${e.maxUlp}`])),
  branchMismatch,
}, null, 1));
console.log("\nwrote compare-summary.json");

/* Compact committed artifact: native oracle outputs per state (the full
   states are reproducible via gen-states.mjs; native.json itself is a
   generated file and is not committed). */
const csvHeader = [
  "index", "group", "branch",
  "acc_x", "acc_y", "acc_z", "timer_a00",
  "c0_x", "c0_y", "c0_z",
].join(",");
const csvRows = rows.map((row) => {
  const n = native[row.index];
  return [
    String(row.index), row.group, String(row.branch),
    n.acc_5fc[0], n.acc_5fc[1], n.acc_5fc[2], n.timer_a00,
    n.vec_c0[0], n.vec_c0[1], n.vec_c0[2],
  ].map((v) => (typeof v === "number" ? v.toPrecision(9) : v)).join(",");
});
writeFileSync("native-results.csv", [csvHeader, ...csvRows].join("\n") + "\n");
console.log(`wrote native-results.csv (${csvRows.length} rows)`);
