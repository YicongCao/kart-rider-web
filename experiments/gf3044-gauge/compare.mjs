#!/usr/bin/env node
/*
 * Bit-exact comparison of the GF3044 0xA35D60 WASM kernel against the
 * Unicorn/native oracle (native.json) on the synthetic state set.
 *
 * Compared outputs, per state:
 *   - gauge (+0xaac)                       : native read vs WASM
 *   - elapsed (+0xaa0)                     : native read vs WASM
 *   - charge (native 0x9627A0 add argument): native vs WASM gauge_charge
 *   - branch label                          : expected vs observed
 *
 * "0 ulp" means the f32 bit patterns are identical; every mismatch is
 * printed and makes the script exit non-zero (PHYS-B07 must stay unchecked).
 *
 * Usage:
 *   node compare.mjs [--build] [states.json] [native.json]
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OFFSETS, STATE_SIZE, readState, writeState } from "../gf3044-core/layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const args = process.argv.slice(2);
if (args.includes("--build")) {
  execFileSync("node", [join(repo, "wasm-src", "build-gauge.mjs")], {
    stdio: "inherit",
  });
}
const positional = args.filter((a) => a !== "--build");
const statesPath = positional[0] ?? join(here, "states.json");
const nativePath = positional[1] ?? join(here, "native.json");
const states = JSON.parse(readFileSync(statesPath, "utf8"));
const native = JSON.parse(readFileSync(nativePath, "utf8"));
const wasmPath = join(here, "gf3044-gauge.wasm");
const wasmBytes = readFileSync(wasmPath);
const { instance } = await WebAssembly.instantiate(wasmBytes);
const ex = instance.exports;
const memory = new DataView(ex.memory.buffer);

if (ex.gf3044GaugeStateSize() !== STATE_SIZE) {
  throw new Error(
    `WASM state size ${ex.gf3044GaugeStateSize()} != layout ${STATE_SIZE}`,
  );
}

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);

function f32(value) {
  F32[0] = value;
  return F32[0];
}

function bits(value) {
  F32[0] = value;
  return U32[0];
}

function ulp(a, b) {
  if (Object.is(a, b)) return 0;
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  const ua = bits(a);
  const ub = bits(b);
  const diff = Math.abs(ua - ub);
  return Math.min(diff, 0x100000000 - diff);
}

function gateOpen(state) {
  if (!(state.gauge_mode_1cc !== 0 || state.gauge_flag_188 !== 0)) return false;
  if (state.gauge_state_e00 !== 0) return false;
  if (!(state.drift_event !== 0)) return false;
  return state.v_forward >= 0;
}

function nativeBranch(state, out) {
  if (out.adds.length === 0) {
    /* The shortcut still runs the gate; distinguish it from a rejected call
       by looking at the inputs only (gauge is forced to 1.0 there). */
    return gateOpen(state) && state.drift_max_gauge <= 1 ? 4 : 0;
  }
  const updated = f32(state.gauge_elapsed + state.dt);
  if (updated < 0.2) return 1;
  if (updated < 0.5) return 2;
  return 3;
}

const rows = [];
const branches = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
let mismatches = 0;
let zeroUlpRows = 0;

for (let i = 0; i < states.length; i++) {
  const state = states[i];
  const nativeOut = native[i];
  if (!nativeOut || nativeOut.error) {
    throw new Error(`missing native oracle result for ${state.id}`);
  }
  writeState(memory, state);
  const status = ex.gf3044A35D60Gauge(0);
  const wasmOut = readState(memory);

  const nativeCharge = nativeOut.gauge_add ?? 0;
  const wasmCharge = wasmOut.gauge_charge;
  const gaugeUlp = ulp(nativeOut.gauge, wasmOut.gauge);
  const elapsedUlp = ulp(nativeOut.elapsed, wasmOut.gauge_elapsed);
  const chargeUlp = ulp(nativeCharge, wasmCharge);
  const observedBranch = nativeBranch(state, nativeOut);
  const branchOk = observedBranch === wasmOut.gauge_branch;
  const statusOk = nativeOut.gated ? status === 1 : status === 0;
  const exact = gaugeUlp === 0 && elapsedUlp === 0 && chargeUlp === 0;

  if (!exact || !branchOk || !statusOk) mismatches += 1;
  else zeroUlpRows += 1;
  branches[observedBranch] += 1;

  const row = {
    id: state.id,
    group: state.group,
    dt: state.dt,
    v_forward: state.v_forward,
    v_lateral: state.v_lateral,
    gauge_in: state.gauge,
    elapsed_in: state.gauge_elapsed,
    expected_branch: state.expected_branch,
    native_branch: observedBranch,
    wasm_branch: wasmOut.gauge_branch,
    native_gated: nativeOut.gated,
    wasm_status: status,
    native_gauge: nativeOut.gauge,
    wasm_gauge: wasmOut.gauge,
    gauge_ulp: gaugeUlp,
    native_elapsed: nativeOut.elapsed,
    wasm_elapsed: wasmOut.gauge_elapsed,
    elapsed_ulp: elapsedUlp,
    native_charge: nativeCharge,
    wasm_charge: wasmCharge,
    charge_ulp: chargeUlp,
    gauge_exact: gaugeUlp === 0,
    elapsed_exact: elapsedUlp === 0,
    charge_exact: chargeUlp === 0,
    branch_exact: branchOk,
    status_exact: statusOk,
    row_exact: exact && branchOk && statusOk,
  };
  rows.push(row);
  if (!row.row_exact) {
    console.log(
      `MISMATCH ${state.id} ${state.group} ` +
      `gauge ${nativeOut.gauge} vs ${wasmOut.gauge} (${gaugeUlp} ulp) ` +
      `elapsed ${nativeOut.elapsed} vs ${wasmOut.gauge_elapsed} (${elapsedUlp} ulp) ` +
      `charge ${nativeCharge} vs ${wasmCharge} (${chargeUlp} ulp) ` +
      `branch ${observedBranch} vs ${wasmOut.gauge_branch} status ${status}`,
    );
  }
}

const anchors = {};
for (const id of [
  "anchor_t0", "anchor_t198", "anchor_t498", "anchor_t500",
  "anchor_t1000", "anchor_flag188_mode0", "anchor_flag188_mode1",
  "anchor_maxgauge_shortcut",
]) {
  const row = rows.find((r) => r.id === id);
  if (row) {
    anchors[id] = {
      native_gauge: row.native_gauge,
      wasm_gauge: row.wasm_gauge,
      exact: row.row_exact,
    };
  }
}

const summary = {
  states: states.length,
  compared: rows.length,
  zero_ulp_states: zeroUlpRows,
  mismatches,
  fields: {
    gauge: rows.filter((r) => r.gauge_exact).length,
    elapsed: rows.filter((r) => r.elapsed_exact).length,
    charge: rows.filter((r) => r.charge_exact).length,
    branch: rows.filter((r) => r.branch_exact).length,
    status: rows.filter((r) => r.status_exact).length,
  },
  branch_coverage: {
    gated_0: branches[0],
    mul3_1: branches[1],
    mul15_2: branches[2],
    reciprocal_3: branches[3],
    maxgauge_shortcut_4: branches[4],
  },
  anchors,
  wasm_bytes: wasmBytes.length,
  wasm_imports: WebAssembly.Module.imports(new WebAssembly.Module(wasmBytes))
    .length,
  abi_version_offset_check: {
    gauge_offset: OFFSETS.gauge,
    gauge_charge_offset: OFFSETS.gauge_charge,
    state_size: STATE_SIZE,
  },
};

const fields = [
  "id", "group", "dt", "v_forward", "v_lateral", "gauge_in", "elapsed_in",
  "expected_branch", "native_branch", "wasm_branch", "native_gated",
  "wasm_status", "native_gauge", "wasm_gauge", "gauge_ulp",
  "native_elapsed", "wasm_elapsed", "elapsed_ulp", "native_charge",
  "wasm_charge", "charge_ulp", "gauge_exact", "elapsed_exact", "charge_exact",
  "branch_exact", "status_exact", "row_exact",
];
const csv = [
  fields.join(","),
  ...rows.map((row) => fields.map((key) => {
    const value = row[key];
    return typeof value === "string" && value.includes(",") ? `"${value}"` : value;
  }).join(",")),
].join("\n") + "\n";

writeFileSync(join(here, "compare-rows.json"), JSON.stringify(rows, null, 2) + "\n");
writeFileSync(join(here, "compare-results.csv"), csv);
writeFileSync(join(here, "compare-summary.json"), JSON.stringify(summary, null, 2) + "\n");

console.log(`\nstates: ${states.length}, zero-ulp rows: ${zeroUlpRows}, ` +
  `mismatches: ${mismatches}`);
console.log("branch coverage:", summary.branch_coverage);
console.log("anchors:", JSON.stringify(anchors, null, 2));
console.log("wrote compare-rows.json, compare-results.csv, compare-summary.json");

if (mismatches !== 0) process.exit(1);
if (branches[1] === 0 || branches[2] === 0 || branches[3] === 0) {
  console.error("missing coverage for one of the three time branches");
  process.exit(1);
}
