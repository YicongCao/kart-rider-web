#!/usr/bin/env node
/*
 * Continuous-substep experiment for the single-instance GF3044 core.
 *
 * What this proves:
 *   - one shared memory/instance can run drivetrain -> lateral -> gauge for
 *     consecutive substeps without TS rewriting kernel state each step;
 *   - the shared path is bit-identical to an independent three-module
 *     orchestrator (JS does the same canonical mapping that C does);
 *   - two vehicle/surface slots in the same memory are isolated and reset
 *     cleanly, including byte-for-byte non-interference of the other slot.
 *
 * The host integrator below is a deliberately minimal synthetic TS owner:
 * it applies the per-step force deltas to v_forward/v_lateral/yaw_rate. It is
 * not a claim that the production TS physics has been replaced.
 *
 * Usage: node experiments/gf3044-shared-state/continuous.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FIELDS as LATERAL_FIELDS,
  readState as readLateral,
  writeState as writeLateral,
} from "../gf3044-core/layout.mjs";
import {
  readState as readDrive,
  writeState as writeDrive,
} from "../gf3044-drivetrain/layout.mjs";
import {
  FIELDS,
  OFFSETS,
  STATE_SIZE,
  STEP_INPUT_FIELDS,
  STEP_OUTPUT_FIELDS,
  readCore,
  readFields,
  writeCore,
  writeFields,
} from "./layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const outputDir = process.env.GF3044_EVIDENCE_DIR ?? here;
const f = Math.fround;

class CountingView {
  constructor(view) {
    this.view = view;
    this.bytes = 0;
  }
  getFloat32(offset, littleEndian) {
    this.bytes += 4;
    return this.view.getFloat32(offset, littleEndian);
  }
  setFloat32(offset, value, littleEndian) {
    this.bytes += 4;
    this.view.setFloat32(offset, value, littleEndian);
  }
  getInt32(offset, littleEndian) {
    this.bytes += 4;
    return this.view.getInt32(offset, littleEndian);
  }
  setInt32(offset, value, littleEndian) {
    this.bytes += 4;
    this.view.setInt32(offset, value, littleEndian);
  }
}

function pick(obj, names) {
  const out = {};
  for (const name of names) out[name] = obj[name];
  return out;
}

function same(a, b) {
  return Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));
}

function compareRows(sharedRows, referenceRows, label) {
  const fields = STEP_OUTPUT_FIELDS;
  let compared = 0;
  let exact = 0;
  const mismatches = [];
  for (let i = 0; i < sharedRows.length; i += 1) {
    for (const field of fields) {
      compared += 1;
      if (same(sharedRows[i][field], referenceRows[i][field])) {
        exact += 1;
      } else if (mismatches.length < 8) {
        mismatches.push({
          step: i, field,
          shared: sharedRows[i][field],
          reference: referenceRows[i][field],
        });
      }
    }
  }
  return { label, steps: sharedRows.length, compared, exact, mismatches };
}

/* ------------------------------------------------------------------ */
/* canonical <-> existing kernel ABI mapping (JS reference path)       */
/* ------------------------------------------------------------------ */

const DRIVE_TO_CORE_FIELDS = [
  "timer_a00", "c0_x", "c0_y", "c0_z", "acc_x", "acc_y", "acc_z",
];

const VEHICLE_TO_CORE_FIELDS = [
  "steer", "steer_prev", "linger", "trigger", "trigger_timer",
  "slip_state", "surface_mode", "drift_event", "miniboost_latch",
  "miniboost_window", "drift_cnt", "drift_cnt_rate", "time_prev_drift",
  "front_force", "rear_force", "lateral_force", "yaw_torque", "roll_torque",
  "corner_draw", "drift_intensity", "drift_event_fired", "blend_a30",
  "blend_a34", "timer_ac4", "slip_force_640", "drift_input",
];

function coreToDrive(c) {
  return {
    dt: c.dt, throttle: c.throttle, brake: c.brake,
    v_forward: c.v_forward, v_lateral: c.v_lateral,
    speed_world: c.speed_world, mass: c.mass,
    v_144: c.v_144, b0c: c.b0c, coef_6f4: c.coef_6f4,
    coef_6f8: c.coef_6f8, timer_a00: c.timer_a00,
    a38_x: c.a38_x, a38_y: c.a38_y, a38_z: c.a38_z,
    c9c8_x: c.c9c8_x, c9c8_y: c.c9c8_y, c9c8_z: c.c9c8_z,
    a50_x: c.a50_x, a50_y: c.a50_y, a50_z: c.a50_z,
    a44_x: c.a44_x, a44_y: c.a44_y, a44_z: c.a44_z,
    c0_x: c.c0_x, c0_y: c.c0_y, c0_z: c.c0_z,
    acc_x: c.acc_x, acc_y: c.acc_y, acc_z: c.acc_z,
    g_6bc: c.field_6bc, g_b44: c.field_b44,
    g_80c: c.g_80c, g_818: c.g_818, g_7dc: c.g_7dc, g_7e8: c.g_7e8,
    g_670: c.g_670, g_658: c.g_658, g_880: c.g_880, g_8bc: c.g_8bc,
    g_920: c.g_920, g_720: c.g_720, g_6c8: c.g_6c8,
    st_1c0: c.st_1c0, st_580: c.st_580, st_1a8: c.st_1a8,
    st_938: c.st_938, st_e00: c.phase_e00,
    st_a7c: c.slip_state | 0,
    b_614: c.b_614, b_6b8: c.b_6b8, b_5a4: c.b_5a4, b_1c: c.b_1c,
    a74: c.drift_input | 0, e70: c.e70, x64_mode: c.x64_mode,
    branch: c.drivetrain_branch, status: c.drivetrain_status,
  };
}

function driveToCore(d, c) {
  for (const field of DRIVE_TO_CORE_FIELDS) c[field] = d[field];
  c.drivetrain_branch = d.branch;
  c.drivetrain_status = d.status;
}

function coreToVehicle(c) {
  const v = {};
  for (const field of LATERAL_FIELDS) {
    if (field in c) v[field] = c[field];
  }
  v.e00_phase = c.phase_e00;
  v.acc5fc_x = c.acc_x;
  v.acc5fc_y = c.acc_y;
  v.acc5fc_z = c.acc_z;
  v.gauge_state_e00 = c.phase_e00;
  v.per_drift_cap_6bc = c.field_6bc;
  v.drift_cap_b44 = c.field_b44;
  v.status = c.lateral_status;
  return v;
}

function vehicleToCore(v, c) {
  for (const field of VEHICLE_TO_CORE_FIELDS) c[field] = v[field];
  c.lateral_status = v.status;
  c.acc_x = v.acc5fc_x;
  c.acc_y = v.acc5fc_y;
  c.acc_z = v.acc5fc_z;
}

function gaugeToCore(v, c) {
  c.gauge_charge = v.gauge_charge;
  c.gauge_branch = v.gauge_branch;
  c.gauge_status = v.gauge_status;
  c.gauge = v.gauge;
  c.gauge_elapsed = v.gauge_elapsed;
}

/* ------------------------------------------------------------------ */
/* profiles and initial canonical state                               */
/* ------------------------------------------------------------------ */

const PROFILE_COTTON6_S7 = {
  id: "cotton6-s7",
  mass: 100,
  forwardAccel: 2150,
  backwardAccel: 1725,
  gripBrake: 2070,
  slipBrake: 1415,
  maxSteerDeg: 10,
  steerConstraint: 22.25,
  frontGripFactor: 5,
  rearGripFactor: 5,
  driftTriggerFactor: 0.2,
  driftTriggerTime: 0.2,
  driftSlipFactor: 0.2,
  driftLeanFactor: 0.07,
  steerLeanFactor: 0.01,
  cornerDrawFactor: 0.18,
  driftMaxGauge: 6000,
  surfaceMode: 0,
  gaugeEnabled: true,
};

const PROFILE_RETRO_L3 = {
  id: "retro-l3",
  mass: 100,
  forwardAccel: 2400,
  backwardAccel: 1950,
  gripBrake: 2340,
  slipBrake: 1560,
  maxSteerDeg: 10,
  steerConstraint: 22.8,
  frontGripFactor: 5,
  rearGripFactor: 5,
  driftTriggerFactor: 0.2,
  driftTriggerTime: 0.2,
  driftSlipFactor: 0.2,
  driftLeanFactor: 0.07,
  steerLeanFactor: 0.01,
  cornerDrawFactor: 0.2,
  driftMaxGauge: 5000,
  surfaceMode: 2,
  gaugeEnabled: false,
};

const REC_ROWS = {
  rec_div0: 340, rec_div1: 340, rec_div2: 180,
  rec_blend_mul0: 0, rec_blend_mul1: 0, rec_blend_mul2: 0.5,
  rec_autoslip_gate0: 0.6, rec_autoslip_gate1: 0.6, rec_autoslip_gate2: 0.6,
  rec_drift_div0: 1, rec_drift_div1: 1, rec_drift_div2: 1,
  rec_front_add0: 0, rec_front_add1: 0, rec_front_add2: 0,
  rec_rear_add0: 0, rec_rear_add1: 0, rec_rear_add2: 0,
  rec_drift_mul0: 1, rec_drift_mul1: 1, rec_drift_mul2: 1,
  rec_linger_front_add0: 0, rec_linger_front_add1: 0, rec_linger_front_add2: 0,
  rec_linger_rear_add0: 0, rec_linger_rear_add1: 0, rec_linger_rear_add2: 0,
  rec_linger_drift_mul0: 1, rec_linger_drift_mul1: 1, rec_linger_drift_mul2: 1,
  rec_drift_steer_scale0: 1, rec_drift_steer_scale1: 1, rec_drift_steer_scale2: 1,
  rec_linger_steer_scale0: 1, rec_linger_steer_scale1: 1, rec_linger_steer_scale2: 1,
};

function initialState(profile, variant) {
  const drift = variant === "drift";
  return {
    dt: 0.002,
    throttle: 0,
    brake: 0,
    v_forward: drift ? 25 : 18,
    v_lateral: drift ? 8 : 2,
    speed_world: drift ? f(Math.hypot(25, 8)) : f(Math.hypot(18, 2)),
    yaw_rate: drift ? 0.15 : 0.05,
    mass: profile.mass,
    surface_mode: profile.surfaceMode,
    steer_mag: drift ? 1 : 0.6,
    steer_sign: drift ? 1 : -1,
    max_steer_deg: profile.maxSteerDeg,
    time_now: 0,
    drift_input: 0,
    trigger: drift ? 1 : 0,
    trigger_timer: drift ? profile.driftTriggerTime : 0,
    linger: 0,
    slip_force_640: 0,
    slip_state: 0,
    front_grip: profile.frontGripFactor * 9.8,
    rear_grip: profile.rearGripFactor * 9.8,
    drift_trigger_factor: profile.driftTriggerFactor,
    drift_trigger_time: profile.driftTriggerTime,
    drift_slip_factor: profile.driftSlipFactor,
    drift_lean_factor: profile.driftLeanFactor,
    steer_lean_factor: profile.steerLeanFactor,
    corner_draw_factor: profile.cornerDrawFactor,
    steer_constraint: profile.steerConstraint,
    steer_factor: 1,
    ...REC_ROWS,
    v_144: 0,
    b0c: 1,
    coef_6f4: profile.gripBrake,
    coef_6f8: profile.slipBrake,
    timer_a00: 0,
    a38_x: 1, a38_y: 0, a38_z: 0,
    c9c8_x: 0, c9c8_y: 1, c9c8_z: 0,
    a50_x: 0, a50_y: 0, a50_z: 1,
    a44_x: 0, a44_y: 0, a44_z: drift ? 25 : 18,
    c0_x: 0, c0_y: 1, c0_z: 0,
    g_80c: 30, g_818: 0, g_7dc: 0, g_7e8: 0, g_670: 0, g_658: 1,
    g_880: 0, g_8bc: 0, g_920: 0, g_720: 0,
    g_6c8: profile.backwardAccel,
    st_1c0: 0, st_580: 0, st_1a8: 0, st_938: 0,
    b_614: 0, b_6b8: 0, b_5a4: 0, b_1c: 0, e70: 0, x64_mode: 0,
    drivetrain_branch: 0, drivetrain_status: 0,
    /* A387C0 fixture: +0x6bc is the only validated folded drive-force input.
       The gauge's 6000 snapshot candidate is not read by 0xA35D60. */
    field_6bc: profile.forwardAccel,
    field_b44: 1,
    phase_e00: 0,
    drift_event: 0,
    acc_x: 0, acc_y: 0, acc_z: 0,
    flag_6b9: 0,
    miniboost_latch: 0, miniboost_window: 0,
    drift_cnt: 0, drift_cnt_rate: 0, drift_cnt_limit: 0,
    steer: 0, steer_prev: 0, time_prev_drift: 0,
    front_force: 0, rear_force: 0, lateral_force: 0, yaw_torque: 0,
    roll_torque: 0, corner_draw: 0, drift_intensity: 0,
    lateral_status: 0, drift_event_fired: 0,
    blend_a30: 0, blend_a34: 0, c634: 2, c638: 0.5, b63c: 1, timer_ac4: 0,
    gauge_mode_1cc: 0,
    gauge_flag_188: profile.gaugeEnabled ? 1 : 0,
    drift_max_gauge: profile.driftMaxGauge,
    gauge_elapsed: 0, gauge: 0, gauge_charge: 0,
    gauge_branch: 0, gauge_status: 1,
  };
}

function hostFromState(state) {
  return {
    dt: state.dt,
    throttle: state.throttle,
    brake: state.brake,
    v_forward: state.v_forward,
    v_lateral: state.v_lateral,
    speed_world: state.speed_world,
    yaw_rate: state.yaw_rate,
    surface_mode: state.surface_mode,
    steer_mag: state.steer_mag,
    steer_sign: state.steer_sign,
    time_now: state.time_now,
    drift_input: state.drift_input,
  };
}

function advanceHost(host, out, previousAcc, mass) {
  const dt = host.dt;
  const ax = f(out.acc_x - previousAcc.x);
  const az = f(out.acc_z - previousAcc.z);
  host.v_forward = f(host.v_forward + f(f(az / mass) * dt));
  host.v_lateral = f(host.v_lateral + f(f(ax / mass) * dt));
  host.speed_world = f(Math.sqrt(
    f(f(host.v_forward * host.v_forward) + f(host.v_lateral * host.v_lateral)),
  ));
  host.yaw_rate = f(host.yaw_rate + f(f(out.yaw_torque / mass) * dt));
  host.time_now = f(host.time_now + f(dt * 1000));
  previousAcc.x = f(out.acc_x);
  previousAcc.y = f(out.acc_y);
  previousAcc.z = f(out.acc_z);
}

function scenarioA(step, host) {
  host.throttle = 1;
  host.brake = 0;
  host.steer_mag = 1;
  host.steer_sign = 1;
  host.drift_input = 0;
}

function scenarioB(step, host) {
  host.steer_mag = 0.6;
  host.steer_sign = -1;
  host.drift_input = 0;
  if (step < 100) {
    host.throttle = 1;
    host.brake = 0;
  } else if (step < 150) {
    host.throttle = 0;
    host.brake = 1;
  } else {
    host.throttle = 1;
    host.brake = 0;
  }
}

/* ------------------------------------------------------------------ */
/* shared runner                                                       */
/* ------------------------------------------------------------------ */

const sharedBytes = readFileSync(join(here, "gf3044-core-shared.wasm"));
const sharedModule = new WebAssembly.Module(sharedBytes);
const { instance: shared } = await WebAssembly.instantiate(sharedBytes);
const ex = shared.exports;
const rawMem = new DataView(ex.memory.buffer);
const sharedMem = new CountingView(rawMem);
const base = ex.gf3044CoreStateOffset();
const slotA = base;
const slotB = base + STATE_SIZE;

if (ex.gf3044CoreStateSize() !== STATE_SIZE) {
  throw new Error(`shared state size ${ex.gf3044CoreStateSize()} != ${STATE_SIZE}`);
}
if (slotB + STATE_SIZE > base + ex.gf3044CoreStorageBytes() - 0x100) {
  throw new Error("two canonical slots do not fit in the reserved storage");
}

function makeSharedRunner(slot, profile, variant, scenario) {
  ex.gf3044CoreResetAt(slot);
  const state = initialState(profile, variant);
  writeCore(rawMem, state, slot);
  const host = hostFromState(state);
  const previousAcc = { x: 0, y: 0, z: 0 };
  const rows = [];
  let boundaryBytes = 0;
  let internalBytes = 0;
  let step = 0;
  return {
    slot,
    profile,
    rows,
    get boundaryBytes() { return boundaryBytes; },
    get internalBytes() { return internalBytes; },
    stepOne() {
      scenario(step, host);
      boundaryBytes += writeFields(sharedMem, slot, host, STEP_INPUT_FIELDS);
      ex.gf3044CoreStepAt(slot);
      const { values, bytes } = readFields(sharedMem, slot, STEP_OUTPUT_FIELDS);
      boundaryBytes += bytes;
      internalBytes += ex.gf3044CoreLastCopyBytes();
      advanceHost(host, values, previousAcc, profile.mass);
      rows.push({
        step, ...values,
        v_forward: host.v_forward, v_lateral: host.v_lateral,
      });
      step += 1;
    },
  };
}

/* ------------------------------------------------------------------ */
/* independent three-module reference runner                           */
/* ------------------------------------------------------------------ */

const lateralModule = await WebAssembly.instantiate(readFileSync(
  join(repo, "experiments", "gf3044-core", "gf3044-core.wasm"),
));
const driveModule = await WebAssembly.instantiate(readFileSync(
  join(repo, "experiments", "gf3044-drivetrain", "gf3044-drivetrain.wasm"),
));
const gaugeModule = await WebAssembly.instantiate(readFileSync(
  join(repo, "experiments", "gf3044-gauge", "gf3044-gauge.wasm"),
));

const refLateralMemRaw = new DataView(lateralModule.instance.exports.memory.buffer);
const refDriveMemRaw = new DataView(driveModule.instance.exports.memory.buffer);
const refGaugeMemRaw = new DataView(gaugeModule.instance.exports.memory.buffer);
const refLateralMem = new CountingView(refLateralMemRaw);
const refDriveMem = new CountingView(refDriveMemRaw);
const refGaugeMem = new CountingView(refGaugeMemRaw);

function independentStep(c) {
  const d = coreToDrive(c);
  writeDrive(refDriveMem, d);
  driveModule.instance.exports.gf3044A387C0Drivetrain(0);
  const dOut = readDrive(refDriveMem);
  driveToCore(dOut, c);

  const v = coreToVehicle(c);
  writeLateral(refLateralMem, v);
  lateralModule.instance.exports.gf3044A39040Surface0(0);
  const vOut = readLateral(refLateralMem);
  vehicleToCore(vOut, c);

  /* The gauge reads the same gf3044_state value the lateral kernel wrote. */
  writeLateral(refGaugeMem, vOut);
  gaugeModule.instance.exports.gf3044A35D60Gauge(0);
  const gOut = readLateral(refGaugeMem);
  gaugeToCore(gOut, c);

  return pick(c, STEP_OUTPUT_FIELDS);
}

function makeReferenceRunner(profile, variant, scenario) {
  const state = initialState(profile, variant);
  const c = { ...state };
  const host = hostFromState(state);
  const previousAcc = { x: 0, y: 0, z: 0 };
  const rows = [];
  let boundaryBytes = 0;
  let step = 0;
  return {
    profile,
    rows,
    get boundaryBytes() { return boundaryBytes; },
    stepOne() {
      scenario(step, host);
      for (const field of STEP_INPUT_FIELDS) c[field] = host[field];
      const before = refDriveMem.bytes + refLateralMem.bytes + refGaugeMem.bytes;
      const out = independentStep(c);
      boundaryBytes +=
        refDriveMem.bytes + refLateralMem.bytes + refGaugeMem.bytes - before;
      advanceHost(host, out, previousAcc, profile.mass);
      rows.push({
        step, ...out,
        v_forward: host.v_forward, v_lateral: host.v_lateral,
      });
      step += 1;
    },
  };
}

function runAll(runner, steps) {
  for (let i = 0; i < steps; i += 1) runner.stepOne();
  return runner.rows;
}

function firstDriftEvent(rows) {
  const row = rows.find((r) => r.drift_event !== 0);
  return row ? row.step : null;
}

function gaugeBranches(rows) {
  const out = {};
  for (const row of rows) out[row.gauge_branch] = (out[row.gauge_branch] ?? 0) + 1;
  return out;
}

/* ------------------------------------------------------------------ */
/* A: 400 continuous substeps, cotton6 / surface 0 / drift             */
/* ------------------------------------------------------------------ */

const sharedA = makeSharedRunner(slotA, PROFILE_COTTON6_S7, "drift", scenarioA);
const refA = makeReferenceRunner(PROFILE_COTTON6_S7, "drift", scenarioA);
runAll(sharedA, 400);
runAll(refA, 400);
const compareA = compareRows(sharedA.rows, refA.rows, "A-shared-vs-independent");

/* ------------------------------------------------------------------ */
/* B: 200 continuous substeps, retro L3 / surface 2 / traction-brake   */
/* ------------------------------------------------------------------ */

const sharedB = makeSharedRunner(slotB, PROFILE_RETRO_L3, "grip", scenarioB);
const refB = makeReferenceRunner(PROFILE_RETRO_L3, "grip", scenarioB);
runAll(sharedB, 200);
runAll(refB, 200);
const compareB = compareRows(sharedB.rows, refB.rows, "B-shared-vs-independent");

/* ------------------------------------------------------------------ */
/* cross-slot byte isolation                                           */
/* ------------------------------------------------------------------ */

const slotABytesBeforeB = new Uint8Array(
  ex.memory.buffer, slotA, STATE_SIZE,
).slice();
const slotBBytesBeforeA = new Uint8Array(
  ex.memory.buffer, slotB, STATE_SIZE,
).slice();

/* Re-run a fresh B in the same slot and verify slot A is byte-identical. */
const bProbe = makeSharedRunner(slotB, PROFILE_RETRO_L3, "grip", scenarioB);
runAll(bProbe, 20);
const slotABytesAfterB = new Uint8Array(
  ex.memory.buffer, slotA, STATE_SIZE,
).slice();
const slotAUnchanged = Buffer.compare(
  Buffer.from(slotABytesBeforeB), Buffer.from(slotABytesAfterB),
) === 0;

/* Reset slot A; slot B's current bytes must not change. */
const slotBBytesBeforeResetA = new Uint8Array(
  ex.memory.buffer, slotB, STATE_SIZE,
).slice();
ex.gf3044CoreResetAt(slotA);
const slotBBytesAfterResetA = new Uint8Array(
  ex.memory.buffer, slotB, STATE_SIZE,
).slice();
const slotBUnchangedByReset = Buffer.compare(
  Buffer.from(slotBBytesBeforeResetA), Buffer.from(slotBBytesAfterResetA),
) === 0;

/* Reset isolation: reload both profiles and interleave A/B, compare to the
   independent runs above. */
ex.gf3044CoreResetAt(slotA);
ex.gf3044CoreResetAt(slotB);
const zeroA = readCore(rawMem, slotA);
const zeroB = readCore(rawMem, slotB);
const zeroAFields = FIELDS.filter((field) => !Object.is(zeroA[field], 0));
const zeroBFields = FIELDS.filter((field) => !Object.is(zeroB[field], 0));

const sharedA2 = makeSharedRunner(slotA, PROFILE_COTTON6_S7, "drift", scenarioA);
const sharedB2 = makeSharedRunner(slotB, PROFILE_RETRO_L3, "grip", scenarioB);
for (let i = 0; i < 400; i += 1) {
  sharedA2.stepOne();
  if (i < 200) sharedB2.stepOne();
}
const compareA2 = compareRows(
  sharedA2.rows, sharedA.rows,
  "A-reset-interleaved-vs-first",
);
const compareB2 = compareRows(
  sharedB2.rows, sharedB.rows.slice(0, sharedB2.rows.length),
  "B-reset-interleaved-vs-first",
);

/* ------------------------------------------------------------------ */
/* report                                                              */
/* ------------------------------------------------------------------ */

const results = {
  generatedAt: new Date().toISOString(),
  sharedWasm: {
    bytes: sharedBytes.length,
    imports: WebAssembly.Module.imports(sharedModule).length,
    memoryPages: ex.memory.buffer.byteLength / 65536,
    stateBytes: STATE_SIZE,
    slots: { A: slotA, B: slotB },
  },
  profiles: {
    A: { id: PROFILE_COTTON6_S7.id, surfaceMode: PROFILE_COTTON6_S7.surfaceMode },
    B: { id: PROFILE_RETRO_L3.id, surfaceMode: PROFILE_RETRO_L3.surfaceMode },
  },
  continuousA: {
    steps: sharedA.rows.length,
    firstDriftEventShared: firstDriftEvent(sharedA.rows),
    firstDriftEventReference: firstDriftEvent(refA.rows),
    gaugeBranchesShared: gaugeBranches(sharedA.rows),
    gaugeBranchesReference: gaugeBranches(refA.rows),
    compare: compareA,
    final: sharedA.rows.at(-1),
  },
  continuousB: {
    steps: sharedB.rows.length,
    compare: compareB,
    final: sharedB.rows.at(-1),
  },
  boundaryBytes: {
    sharedPerStep: {
      hostWrites: STEP_INPUT_FIELDS.length * 4,
      hostReads: STEP_OUTPUT_FIELDS.length * 4,
      total: (STEP_INPUT_FIELDS.length + STEP_OUTPUT_FIELDS.length) * 4,
    },
    sharedRunA: {
      steps: sharedA.rows.length,
      hostBytes: sharedA.boundaryBytes,
      hostBytesPerStep: sharedA.boundaryBytes / sharedA.rows.length,
      cInternalBytes: sharedA.internalBytes,
      cInternalBytesPerStep: sharedA.internalBytes / sharedA.rows.length,
    },
    independentRunA: {
      steps: refA.rows.length,
      hostBytes: refA.boundaryBytes,
      hostBytesPerStep: refA.boundaryBytes / refA.rows.length,
    },
  },
  isolation: {
    slotAUnchangedByBSteps: slotAUnchanged,
    slotBUnchangedByResetA: slotBUnchangedByReset,
    resetAZeroFields: zeroAFields,
    resetBZeroFields: zeroBFields,
    resetInterleavedA: compareA2,
    resetInterleavedB: compareB2,
  },
};

writeFileSync(join(outputDir, "continuous-results.json"), JSON.stringify(results, null, 2));

function writeStepCsv(name, rows) {
  const columns = [
    "step", "v_forward", "v_lateral", "front_force", "rear_force",
    "lateral_force", "yaw_torque", "roll_torque", "acc_x", "acc_y", "acc_z",
    "timer_a00", "drift_event", "linger", "drift_cnt", "gauge",
    "gauge_elapsed", "gauge_charge", "gauge_branch", "gauge_status",
    "drivetrain_branch", "drivetrain_status", "lateral_status",
  ];
  const lines = [columns.join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => {
      if (column === "step") return row.step;
      return row[column];
    }).join(","));
  }
  writeFileSync(join(outputDir, name), lines.join("\n") + "\n");
}

writeStepCsv("continuous-a.csv", sharedA.rows);
writeStepCsv("continuous-b.csv", sharedB.rows);

console.log(JSON.stringify({
  shared: results.sharedWasm,
  A: {
    steps: sharedA.rows.length,
    firstDriftEvent: results.continuousA.firstDriftEventShared,
    branches: results.continuousA.gaugeBranchesShared,
    compare: compareA,
    boundary: results.boundaryBytes,
  },
  B: {
    steps: sharedB.rows.length,
    compare: compareB,
  },
  isolation: {
    slotAUnchangedByBSteps: slotAUnchanged,
    slotBUnchangedByResetA: slotBUnchangedByReset,
    resetAZeroFields: zeroAFields,
    resetBZeroFields: zeroBFields,
    resetInterleavedA: {
      compared: compareA2.compared, exact: compareA2.exact,
      mismatches: compareA2.mismatches.length,
    },
    resetInterleavedB: {
      compared: compareB2.compared, exact: compareB2.exact,
      mismatches: compareB2.mismatches.length,
    },
  },
}, null, 2));

const problems = [
  compareA.mismatches.length,
  compareB.mismatches.length,
  compareA2.mismatches.length,
  compareB2.mismatches.length,
  slotAUnchanged ? 0 : 1,
  slotBUnchangedByReset ? 0 : 1,
  zeroAFields.length,
  zeroBFields.length,
];
if (problems.some((n) => n !== 0)) process.exitCode = 1;
