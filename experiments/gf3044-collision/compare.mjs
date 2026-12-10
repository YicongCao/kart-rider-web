#!/usr/bin/env node
/*
 * Compare the native 0xA3C250 oracle with the WASM kernel.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STATE_SIZE, readState, writeState } from "./layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const statesPath = process.argv[2] ?? join(here, "states.json");
const nativePath = process.argv[3] ?? join(here, "native.json");
const states = JSON.parse(readFileSync(statesPath, "utf8")).states;
const native = JSON.parse(readFileSync(nativePath, "utf8"));

const wasmBytes = readFileSync(join(here, "gf3044-collision.wasm"));
const { instance } = await WebAssembly.instantiate(wasmBytes);
const size = instance.exports.gf3044CollisionStateSize();
if (size !== STATE_SIZE) {
  throw new Error(`ABI size mismatch: wasm ${size}, layout ${STATE_SIZE}`);
}
const memory = new DataView(instance.exports.memory.buffer);

const FLOAT_FIELDS = [
  "pos_x", "pos_y", "pos_z", "vel_cc", "vel_d0", "penetration",
  "out_depth", "event_cooldown_ms", "gauge", "gauge_balance",
  "yaw_steer", "assist_strength",
];
const INT_FIELDS = [
  "out_flag", "wall_count", "wall_contact_flag", "gauge_active",
  "miniboost_latch", "assist_flag", "collision", "deep_wall", "shallow_wall",
];

function ulpDistance(a, b) {
  if (a === b) return 0;
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  const ua = new Uint32Array(Float32Array.from([a]).buffer)[0];
  const ub = new Uint32Array(Float32Array.from([b]).buffer)[0];
  return Math.min(Math.abs(ua - ub), 0x100000000 - Math.abs(ua - ub));
}

const stats = new Map();
const rows = [];
let compared = 0;
let mismatches = 0;

for (let index = 0; index < states.length; index++) {
  const state = states[index];
  const expected = native[index];
  if (!expected || expected.error) continue;
  compared += 1;
  writeState(memory, state);
  instance.exports.gf3044A3C250Collision(0);
  const actual = readState(memory);
  const row = { index, group: state.group };
  for (const field of [...FLOAT_FIELDS, ...INT_FIELDS]) {
    const n = expected[field];
    const w = actual[field];
    const exact = n === w || (Number.isNaN(n) && Number.isNaN(w));
    const key = `${state.group}|${field}`;
    const st = stats.get(key) ?? {
      group: state.group, field, total: 0, exact: 0, maxUlp: 0,
    };
    st.total += 1;
    if (exact) st.exact += 1;
    else {
      st.maxUlp = Math.max(st.maxUlp, ulpDistance(n, w));
      if (!row.firstMismatch) {
        row.firstMismatch = { field, native: n, wasm: w };
      }
      mismatches += 1;
    }
    stats.set(key, st);
    row[field] = exact;
  }
  rows.push(row);
}

const groups = [...new Set(states.map((s) => s.group))];
const summary = [];
for (const group of groups) {
  const entries = [...stats.values()].filter((s) => s.group === group);
  const total = entries.reduce((n, s) => n + s.total, 0);
  const exact = entries.reduce((n, s) => n + s.exact, 0);
  const maxUlp = Math.max(0, ...entries.map((s) => s.maxUlp));
  const statesInGroup = states.filter((s) => s.group === group).length;
  console.log(`[${group}] states ${statesInGroup}, comparisons ${total}, ` +
    `bit-exact ${exact}, mismatches ${total - exact}, maxUlp ${maxUlp}`);
  summary.push({ group, states: statesInGroup, total, exact, maxUlp });
}
console.log(`ALL: states ${compared}, comparison mismatches ${mismatches}`);
const bad = rows.filter((r) => r.firstMismatch).slice(0, 12);
for (const row of bad) {
  const m = row.firstMismatch;
  console.log(`  #${row.index} ${row.group} ${m.field}: ` +
    `native=${m.native} wasm=${m.wasm}`);
}

writeFileSync(join(here, "compare-summary.json"),
  JSON.stringify({ schema: 1, compared, mismatches, summary, rows }, null, 1) + "\n");
console.log("wrote compare-summary.json");
process.exitCode = mismatches === 0 ? 0 : 1;
