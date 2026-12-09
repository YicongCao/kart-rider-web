#!/usr/bin/env node
/*
 * Compare the native Unicorn oracle outputs (native.json) against the WASM
 * kernel on the same deterministic states (states.json).
 *
 * Reports, per field and per group (synthetic / telemetry):
 *   bit-exact count, max ulp distance, max relative error.
 * exp-dependent fields (anything fed by the attenuated steer) are reported
 * separately from the pure-f32 fields.
 *
 * Usage: node compare.mjs states.json native.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const { OFFSETS, readState, writeState } = await import(
  join(repo, "layout.mjs")
);

const statesPath = process.argv[2] ?? "states.json";
const nativePath = process.argv[3] ?? "native.json";

const payload = JSON.parse(readFileSync(statesPath, "utf8"));
const states = payload.states ?? payload;
const native = JSON.parse(readFileSync(nativePath, "utf8"));

const wasmBytes = readFileSync(
  join(repo, "gf3044-core.wasm"),
);
const { instance } = await WebAssembly.instantiate(wasmBytes);
const memory = new DataView(instance.exports.memory.buffer);

const FIELDS = [
  "steer", "steer_prev", "linger", "trigger", "trigger_timer", "drift_cnt",
  "drift_cnt_rate", "drift_intensity", "time_prev_drift", "miniboost_latch",
  "miniboost_window", "drift_event", "drift_input", "slip_state",
  "front_force", "rear_force", "lateral_force", "yaw_torque", "roll_torque",
  "corner_draw", "slip_force_640", "blend_a30", "blend_a34", "timer_ac4",
  "surface_mode", "acc5fc_x", "acc5fc_y", "acc5fc_z",
];

/* front/rear are only intermediates in native code; the oracle captures the
   internal f32 values at the two tail entries, so they compare exactly. */
const DERIVED = new Set(["front_force", "rear_force"]);

const EXP_ALWAYS = new Set(["steer", "steer_prev"]);

function branchOf(s) {
  const speed = Math.hypot(s.v_forward, s.v_lateral);
  if (speed <= 5) return "low";
  if (s.trigger) return "trigger";
  if (s.drift_input || s.linger > 0 || s.slip_state !== 0 ||
      s.slip_force_640 > 0) {
    return s.drift_input ? "drift" : "linger";
  }
  return "grip";
}

function isExpDependent(s, field) {
  if (EXP_ALWAYS.has(field)) return true;
  const branch = branchOf(s);
  return branch === "grip" || branch === "linger" || branch === "low";
}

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
const rows = [];
for (let i = 0; i < states.length; i++) {
  const state = states[i];
  const nativeOut = native[i];
  if (!nativeOut || nativeOut.error) continue;
  writeState(memory, state);
  instance.exports.gf3044A39040Surface0(0);
  const wasmOut = readState(memory);
  const row = { index: i, group: state.group, branch: branchOf(state) };
  for (const field of FIELDS) {
    const n = nativeOut[field];
    const w = wasmOut[field];
    const exact = n === w || (Number.isNaN(n) && Number.isNaN(w));
    const ok = exact;
    const key = `${state.group}|${field}`;
    const st = (stats[key] ??= {
      group: state.group, field, total: 0, exact: 0, derived: DERIVED.has(field),
      maxUlp: 0, maxRel: 0, exp: isExpDependent(state, field),
    });
    st.total += 1;
    if (ok) st.exact += 1;
    else {
      st.maxUlp = Math.max(st.maxUlp, ulpDistance(n, w));
      st.maxRel = Math.max(st.maxRel, relErr(n, w));
    }
    row[`${field}_exact`] = ok;
    if (!ok) row[`${field}_rel`] = relErr(n, w);
  }
  rows.push(row);
}

function summarize(label, rowFilter, entryFilter) {
  const groupRows = rows.filter(rowFilter);
  const entries = Object.values(stats).filter(entryFilter);
  let total = 0, exact = 0;
  const expBad = [];
  const pureBad = [];
  for (const e of entries) {
    total += e.total;
    exact += e.exact;
    if (e.exact < e.total) {
      const tag = e.derived ? "derived(1ulp)" : e.exp ? "exp" : "pure";
      (tag === "exp" ? expBad : pureBad).push(
        `${e.group}/${e.field} ${tag} exact ${e.exact}/${e.total} maxUlp ${e.maxUlp} maxRel ${e.maxRel.toExponential(3)}`,
      );
    }
  }
  console.log(`\n[${label}] states checked: ${groupRows.length}`);
  console.log(`  comparisons: ${total}, bit-exact: ${exact}, mismatched: ${total - exact}`);
  console.log(`  pure-f32 mismatches: ${pureBad.length}`);
  for (const line of pureBad.slice(0, 20)) console.log("    " + line);
  console.log(`  exp-dependent mismatches: ${expBad.length}`);
  for (const line of expBad.slice(0, 20)) console.log("    " + line);
  return { total, exact, pureBad, expBad };
}

summarize("ALL", () => true, () => true);
summarize("SYNTHETIC", (r) => r.group === "synthetic", (e) => e.group === "synthetic");
const tele = summarize(
  "TELEMETRY (high-sideslip, town-highway corner 11)",
  (r) => r.group === "telemetry",
  (e) => e.group === "telemetry",
);

writeFileSync("compare-rows.json", JSON.stringify(rows, null, 1));
console.log("\nwrote compare-rows.json");
