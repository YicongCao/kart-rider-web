#!/usr/bin/env node
/*
 * Replay the archived GF3044 vectors through:
 *   1. each kernel's independent WASM module,
 *   2. the single-instance shared module (same memory, same instance),
 *   3. the archived native Unicorn output (lateral/gauge native.json,
 *      drivetrain native-results.csv + deterministic gen-states.mjs).
 *
 * All comparisons are f32 bitwise (Object.is, including -0; NaN==NaN).
 * Exits non-zero on any mismatch.
 *
 * Usage: node experiments/gf3044-shared-state/replay-vectors.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FIELDS as LATERAL_FIELDS,
  STATE_SIZE as LATERAL_SIZE,
  readState as readLateral,
  writeState as writeLateral,
} from "../gf3044-core/layout.mjs";
import {
  FIELDS as DRIVE_FIELDS,
  STATE_SIZE as DRIVE_SIZE,
  readState as readDrive,
  writeState as writeDrive,
  withVectors,
} from "../gf3044-drivetrain/layout.mjs";
import { FIELDS as CORE_FIELDS, STATE_SIZE as CORE_SIZE } from "./layout.mjs";
import { generateStates } from "../gf3044-drivetrain/native-oracle/gen-states.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");

const LATERAL_STAGING = 0x21000;
const DRIVE_STAGING = 0x22000;
const GAUGE_STAGING = 0x23000;

const lateralNativeFields = [
  "steer", "steer_prev", "linger", "trigger", "trigger_timer", "drift_cnt",
  "drift_cnt_rate", "drift_intensity", "time_prev_drift", "miniboost_latch",
  "miniboost_window", "drift_event", "drift_input", "slip_state",
  "front_force", "rear_force", "lateral_force", "yaw_torque", "roll_torque",
  "corner_draw", "slip_force_640", "blend_a30", "blend_a34", "timer_ac4",
  "surface_mode", "acc5fc_x", "acc5fc_y", "acc5fc_z",
];

const INT_CORE = new Set([
  "st_1c0", "st_580", "st_1a8", "st_938", "b_614", "b_6b8", "b_5a4",
  "b_1c", "e70", "x64_mode", "drivetrain_branch", "drivetrain_status",
  "phase_e00", "drift_cnt_limit", "lateral_status", "drift_event_fired",
  "gauge_branch", "gauge_status",
]);
const INT_DRIVE = new Set([
  "st_1c0", "st_580", "st_1a8", "st_938", "st_e00", "st_a7c",
  "b_614", "b_6b8", "b_5a4", "b_1c", "a74", "e70", "x64_mode",
  "branch", "status",
]);
const INT_LATERAL = new Set([
  "drift_cnt_limit", "status", "drift_event_fired", "gauge_branch",
  "gauge_status",
]);

function same(a, b) {
  return Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));
}

function compareFields(prefix, a, b, fields, intFields, stats) {
  for (const field of fields) {
    const key = `${prefix}|${field}`;
    const st = (stats[key] ??= { total: 0, exact: 0 });
    st.total += 1;
    const ok = same(a[field], b[field]);
    if (ok) st.exact += 1;
    else {
      st.mismatch = st.mismatch ?? [];
      if (st.mismatch.length < 5) {
        st.mismatch.push({ a: a[field], b: b[field] });
      }
    }
  }
}

function sumStats(stats) {
  let total = 0;
  let exact = 0;
  const bad = [];
  for (const [key, st] of Object.entries(stats)) {
    total += st.total;
    exact += st.exact;
    if (st.exact !== st.total) bad.push({ key, ...st });
  }
  return { total, exact, mismatches: total - exact, bad };
}

const sharedBytes = readFileSync(join(here, "gf3044-core-shared.wasm"));
const sharedModule = new WebAssembly.Module(sharedBytes);
const { instance: shared } = await WebAssembly.instantiate(sharedBytes);
const sharedMem = new DataView(shared.exports.memory.buffer);

if (shared.exports.gf3044CoreStateSize() !== CORE_SIZE) {
  throw new Error(`core size ${shared.exports.gf3044CoreStateSize()} != ${CORE_SIZE}`);
}
if (CORE_FIELDS.length * 4 !== CORE_SIZE) {
  throw new Error("canonical layout is not 4-byte packed");
}

const results = {
  generatedAt: new Date().toISOString(),
  sharedWasm: {
    bytes: sharedBytes.length,
    imports: WebAssembly.Module.imports(sharedModule).length,
    memoryPages: shared.exports.memory.buffer.byteLength / 65536,
    coreStateBytes: CORE_SIZE,
  },
};
const csv = [["core", "comparison", "total", "exact", "mismatches"].join(",")];

/* ------------------------------------------------------------------ */
/* 0xA39040 lateral                                                    */
/* ------------------------------------------------------------------ */
{
  const bytes = readFileSync(join(repo, "experiments", "gf3044-core", "gf3044-core.wasm"));
  const { instance: independent } = await WebAssembly.instantiate(bytes);
  if (independent.exports.gf3044StateSize() !== LATERAL_SIZE) {
    throw new Error("independent lateral size mismatch");
  }
  const independentMem = new DataView(independent.exports.memory.buffer);

  const payload = JSON.parse(readFileSync(
    join(repo, "experiments", "gf3044-core", "native-oracle", "states.json"),
    "utf8",
  ));
  const states = payload.states ?? payload;
  const native = JSON.parse(readFileSync(
    join(repo, "experiments", "gf3044-core", "native-oracle", "native.json"),
    "utf8",
  ));

  const fullStats = {};
  const nativeStats = {};
  const groups = {};
  let rowsExact = 0;

  for (let i = 0; i < states.length; i += 1) {
    const state = states[i];
    const nativeOut = native[i];
    if (!nativeOut || nativeOut.error) {
      throw new Error(`lateral native row ${i} missing/error`);
    }
    writeLateral(independentMem, state);
    writeLateral(sharedMem, state, LATERAL_STAGING);
    independent.exports.gf3044A39040Surface0(0);
    shared.exports.gf3044A39040Surface0(LATERAL_STAGING);
    const independentOut = readLateral(independentMem);
    const sharedOut = readLateral(sharedMem, LATERAL_STAGING);

    const before = sumStats(fullStats).mismatches;
    compareFields("shared-vs-independent", sharedOut, independentOut,
      LATERAL_FIELDS, INT_LATERAL, fullStats);
    compareFields("shared-vs-native", sharedOut, nativeOut,
      lateralNativeFields, INT_LATERAL, nativeStats);
    if (sumStats(fullStats).mismatches === before &&
        sumStats(nativeStats).mismatches === 0) rowsExact += 1;
    groups[state.group] = (groups[state.group] ?? 0) + 1;
  }

  const full = sumStats(fullStats);
  const nat = sumStats(nativeStats);
  results.lateral = {
    states: states.length,
    rowsExact,
    groups,
    sharedVsIndependent: full,
    sharedVsNative: nat,
  };
  csv.push(`0xA39040,shared-vs-independent,${full.total},${full.exact},${full.mismatches}`);
  csv.push(`0xA39040,shared-vs-native,${nat.total},${nat.exact},${nat.mismatches}`);
}

/* ------------------------------------------------------------------ */
/* 0xA387C0 drivetrain                                                 */
/* ------------------------------------------------------------------ */
{
  const bytes = readFileSync(join(
    repo, "experiments", "gf3044-drivetrain", "gf3044-drivetrain.wasm",
  ));
  const { instance: independent } = await WebAssembly.instantiate(bytes);
  if (independent.exports.gf3044DrivetrainStateSize() !== DRIVE_SIZE) {
    throw new Error("independent drivetrain size mismatch");
  }
  const independentMem = new DataView(independent.exports.memory.buffer);

  const telemetry = join(
    repo, "..", "work", "playtests", "BV1aXfJBREz6", "camera-study",
    "web-downhill-early", "telemetry.json",
  );
  const { states, telemetryError } = generateStates(telemetry);
  if (telemetryError) throw new Error(`telemetry missing: ${telemetryError}`);
  if (states.length !== 291) {
    throw new Error(`drivetrain states ${states.length} != archived 291`);
  }

  const csvRows = readFileSync(join(
    repo, "experiments", "gf3044-drivetrain", "native-oracle",
    "native-results.csv",
  ), "utf8").trim().split("\n").slice(1).map((line) => {
    const [index, group, branch, ax, ay, az, timer, cx, cy, cz] =
      line.split(",");
    return {
      index: Number(index), group, branch: Number(branch),
      acc_x: Math.fround(Number(ax)),
      acc_y: Math.fround(Number(ay)),
      acc_z: Math.fround(Number(az)),
      timer_a00: Math.fround(Number(timer)),
      c0_x: Math.fround(Number(cx)),
      c0_y: Math.fround(Number(cy)),
      c0_z: Math.fround(Number(cz)),
    };
  });
  if (csvRows.length !== states.length) {
    throw new Error(`CSV rows ${csvRows.length} != states ${states.length}`);
  }

  const fullStats = {};
  const archiveStats = {};
  const branchStats = { total: 0, exact: 0 };
  const groups = {};

  for (let i = 0; i < states.length; i += 1) {
    const state = withVectors({ ...states[i] });
    const archived = csvRows[i];
    writeDrive(independentMem, state);
    writeDrive(sharedMem, state, DRIVE_STAGING);
    independent.exports.gf3044A387C0Drivetrain(0);
    shared.exports.gf3044A387C0Drivetrain(DRIVE_STAGING);
    const independentOut = readDrive(independentMem);
    const sharedOut = readDrive(sharedMem, DRIVE_STAGING);

    compareFields("shared-vs-independent", sharedOut, independentOut,
      DRIVE_FIELDS, INT_DRIVE, fullStats);
    compareFields("shared-vs-archive", sharedOut, archived,
      ["acc_x", "acc_y", "acc_z", "timer_a00", "c0_x", "c0_y", "c0_z"],
      INT_DRIVE, archiveStats);
    branchStats.total += 1;
    if (sharedOut.branch === archived.branch &&
        independentOut.branch === archived.branch) branchStats.exact += 1;
    groups[state.group] = (groups[state.group] ?? 0) + 1;
  }

  const full = sumStats(fullStats);
  const arc = sumStats(archiveStats);
  results.drivetrain = {
    states: states.length,
    groups,
    sharedVsIndependent: full,
    sharedVsArchive: arc,
    branch: branchStats,
  };
  csv.push(`0xA387C0,shared-vs-independent,${full.total},${full.exact},${full.mismatches}`);
  csv.push(`0xA387C0,shared-vs-archive,${arc.total},${arc.exact},${arc.mismatches}`);
  csv.push(`0xA387C0,branch,${branchStats.total},${branchStats.exact},${branchStats.total - branchStats.exact}`);
}

/* ------------------------------------------------------------------ */
/* 0xA35D60 gauge                                                      */
/* ------------------------------------------------------------------ */
{
  const bytes = readFileSync(join(
    repo, "experiments", "gf3044-gauge", "gf3044-gauge.wasm",
  ));
  const { instance: independent } = await WebAssembly.instantiate(bytes);
  if (independent.exports.gf3044GaugeStateSize() !== LATERAL_SIZE) {
    throw new Error("independent gauge size mismatch");
  }
  const independentMem = new DataView(independent.exports.memory.buffer);

  const states = JSON.parse(readFileSync(
    join(repo, "experiments", "gf3044-gauge", "states.json"), "utf8",
  ));
  const native = JSON.parse(readFileSync(
    join(repo, "experiments", "gf3044-gauge", "native.json"), "utf8",
  ));

  const fullStats = {};
  const nativeStats = {};
  const branches = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  let rowsExact = 0;

  for (let i = 0; i < states.length; i += 1) {
    const state = states[i];
    const nativeOut = native[i];
    if (!nativeOut || nativeOut.error) {
      throw new Error(`gauge native row ${i} missing/error`);
    }
    writeLateral(independentMem, state);
    writeLateral(sharedMem, state, GAUGE_STAGING);
    const independentStatus = independent.exports.gf3044A35D60Gauge(0);
    const sharedStatus = shared.exports.gf3044A35D60Gauge(GAUGE_STAGING);
    const independentOut = readLateral(independentMem);
    const sharedOut = readLateral(sharedMem, GAUGE_STAGING);

    compareFields("shared-vs-independent", sharedOut, independentOut,
      LATERAL_FIELDS, INT_LATERAL, fullStats);

    const nativeCompare = {
      gauge: nativeOut.gauge,
      gauge_elapsed: nativeOut.elapsed,
      gauge_charge: nativeOut.gauge_add ?? 0,
      gauge_branch: nativeOut.expected_branch,
      gauge_status: nativeOut.gated ? 1 : 0,
    };
    compareFields("shared-vs-native", sharedOut, nativeCompare,
      Object.keys(nativeCompare), INT_LATERAL, nativeStats);

    if (sharedStatus !== (nativeOut.gated ? 1 : 0) ||
        independentStatus !== sharedStatus) {
      nativeStats["shared-vs-native|gauge_status_call"] ??= { total: 0, exact: 0 };
      nativeStats["shared-vs-native|gauge_status_call"].total += 1;
    } else {
      nativeStats["shared-vs-native|gauge_status_call"] ??= { total: 0, exact: 0 };
      nativeStats["shared-vs-native|gauge_status_call"].total += 1;
      nativeStats["shared-vs-native|gauge_status_call"].exact += 1;
    }

    const branch = sharedOut.gauge_branch;
    branches[branch] = (branches[branch] ?? 0) + 1;
    const rowExact = LATERAL_FIELDS.every((f) => same(sharedOut[f], independentOut[f])) &&
      Object.entries(nativeCompare).every(([f, v]) => same(sharedOut[f], v)) &&
      sharedStatus === (nativeOut.gated ? 1 : 0);
    if (rowExact) rowsExact += 1;
  }

  const full = sumStats(fullStats);
  const nat = sumStats(nativeStats);
  results.gauge = {
    states: states.length,
    rowsExact,
    branches,
    sharedVsIndependent: full,
    sharedVsNative: nat,
  };
  csv.push(`0xA35D60,shared-vs-independent,${full.total},${full.exact},${full.mismatches}`);
  csv.push(`0xA35D60,shared-vs-native,${nat.total},${nat.exact},${nat.mismatches}`);
}

/* ------------------------------------------------------------------ */
/* report                                                              */
/* ------------------------------------------------------------------ */
const all = [
  results.lateral.sharedVsIndependent,
  results.lateral.sharedVsNative,
  results.drivetrain.sharedVsIndependent,
  results.drivetrain.sharedVsArchive,
  results.gauge.sharedVsIndependent,
  results.gauge.sharedVsNative,
];
results.total = {
  values: all.reduce((n, x) => n + x.total, 0),
  exact: all.reduce((n, x) => n + x.exact, 0),
  mismatches: all.reduce((n, x) => n + x.mismatches, 0),
};

writeFileSync(join(here, "vector-results.json"), JSON.stringify(results, null, 2));
writeFileSync(join(here, "vector-results.csv"), csv.join("\n") + "\n");

console.log(JSON.stringify({
  shared: results.sharedWasm,
  lateral: results.lateral,
  drivetrain: results.drivetrain,
  gauge: results.gauge,
  total: results.total,
}, null, 2));

if (results.total.mismatches !== 0) {
  process.exitCode = 1;
}
