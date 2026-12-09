#!/usr/bin/env node
/*
 * Compare the native Unicorn oracle outputs (native.json) against the WASM
 * longitudinal kernel on the same deterministic states (states.json).
 *
 * Reports, per group and per field: bit-exact count, max ulp distance,
 * max relative error, plus the path-signature coverage per group. Also
 * writes a compact group-summary.csv (one row per group) and prints a
 * total summary row.
 *
 * Usage: node compare.mjs [states.json] [native.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OFFSETS, STATE_SIZE, readState, writeState } from "./layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const statesPath = process.argv[2] ?? join(here, "states.json");
const nativePath = process.argv[3] ?? join(here, "native.json");

const payload = JSON.parse(readFileSync(statesPath, "utf8"));
const states = payload.states ?? payload;
const native = JSON.parse(readFileSync(nativePath, "utf8"));

const wasmBytes = readFileSync(join(here, "gf3044-longitudinal.wasm"));
const { instance } = await WebAssembly.instantiate(wasmBytes);
const memory = new DataView(instance.exports.memory.buffer);

const FIELDS = ["a00", "acc_x", "acc_y", "acc_z", "c0_x", "c0_y", "c0_z",
  "path", "f14", "thrust"];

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

const stats = {};
const pathCounts = {};
const rows = [];
let compared = 0;
for (let i = 0; i < states.length; i++) {
  const state = states[i];
  const nativeOut = native[i];
  if (!nativeOut || nativeOut.error) continue;
  compared += 1;
  writeState(memory, state);
  instance.exports.gf3044A387C0Longitudinal(0);
  const wasmOut = readState(memory);
  const row = { index: i, group: state.group };
  for (const field of FIELDS) {
    if (nativeOut[field] === undefined) continue; /* f14/thrust off-path */
    const n = nativeOut[field];
    const w = wasmOut[field];
    const exact = n === w || (Number.isNaN(n) && Number.isNaN(w));
    const key = `${state.group}|${field}`;
    const st = (stats[key] ??= {
      group: state.group, field, total: 0, exact: 0, maxUlp: 0, maxRel: 0,
    });
    st.total += 1;
    if (exact) st.exact += 1;
    else {
      st.maxUlp = Math.max(st.maxUlp, ulpDistance(n, w));
      st.maxRel = Math.max(st.maxRel, relErr(n, w));
    }
    row[`${field}_exact`] = exact;
  }
  const g = state.group;
  pathCounts[g] = (pathCounts[g] ?? 0) | nativeOut.path;
  rows.push(row);
}

console.log(`states checked: ${compared}/${states.length}`);
const groups = [...new Set(states.map((s) => s.group))];
let total = 0, exact = 0;
const bad = [];
const groupRows = [];
for (const g of groups) {
  const entries = Object.values(stats).filter((e) => e.group === g);
  let t = 0, x = 0;
  let maxUlp = 0, maxRel = 0;
  for (const e of entries) {
    t += e.total;
    x += e.exact;
    maxUlp = Math.max(maxUlp, e.maxUlp);
    maxRel = Math.max(maxRel, e.maxRel);
    if (e.exact < e.total) {
      bad.push(
        `${g}/${e.field}: exact ${e.exact}/${e.total} maxUlp ${e.maxUlp} ` +
        `maxRel ${e.maxRel.toExponential(3)}`,
      );
    }
  }
  total += t;
  exact += x;
  const gStates = states.filter((s) => s.group === g).length;
  groupRows.push([g, gStates, t, x, maxUlp, maxRel]);
  console.log(
    `[${g}] states ${gStates}, comparisons ${t}, bit-exact ${x}, ` +
    `mismatch ${t - x}, maxUlp ${maxUlp}, maxRel ${maxRel.toExponential(3)}, ` +
    `path 0x${(pathCounts[g] ?? 0).toString(16)}`,
  );
}
const totalMaxUlp = Math.max(0,
  ...Object.values(stats).map((e) => e.maxUlp));
const totalMaxRel = Math.max(0,
  ...Object.values(stats).map((e) => e.maxRel));
console.log(
  `\nALL: states ${compared}, comparisons ${total}, bit-exact ${exact}, ` +
  `mismatched ${total - exact}, maxUlp ${totalMaxUlp}, ` +
  `maxRel ${totalMaxRel.toExponential(3)}`,
);
for (const line of bad.slice(0, 40)) console.log("  " + line);

const csv = [
  "group,states,compared,bit_exact,max_ulp,max_rel",
  ...groupRows.map((r) =>
    [r[0], r[1], r[2], r[3], r[4], r[5].toExponential(3)].join(",")),
  `TOTAL,${compared},${total},${exact},${totalMaxUlp},` +
    `${totalMaxRel.toExponential(3)}`,
].join("\n") + "\n";
writeFileSync(join(here, "group-summary.csv"), csv);
console.log("wrote group-summary.csv");

writeFileSync(join(here, "compare-rows.json"),
  JSON.stringify(rows, null, 1));
console.log("wrote compare-rows.json");
process.exitCode = total - exact === 0 ? 0 : 1;
