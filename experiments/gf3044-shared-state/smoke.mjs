#!/usr/bin/env node
/*
 * First executable check: load the single shared module, populate a synthetic
 * cotton6-like canonical state, run one substep, and print the three kernels'
 * outputs. This is a wiring smoke test, not the oracle replay.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  OFFSETS,
  STATE_SIZE,
  readCore,
  writeCore,
} from "./layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const bytes = readFileSync(join(here, "gf3044-core-shared.wasm"));
const mod = new WebAssembly.Module(bytes);
const { instance } = await WebAssembly.instantiate(bytes);
const ex = instance.exports;
const mem = new DataView(ex.memory.buffer);
const base = ex.gf3044CoreStateOffset();

if (ex.gf3044CoreStateSize() !== STATE_SIZE) {
  throw new Error(`state size ${ex.gf3044CoreStateSize()} != ${STATE_SIZE}`);
}
if (OFFSETS.dt !== 0 || OFFSETS.gauge_status !== STATE_SIZE - 4) {
  throw new Error("layout endpoints do not match");
}

const state = {
  dt: 0.002,
  throttle: 1,
  brake: 0,
  v_forward: 25,
  v_lateral: 0,
  speed_world: 25,
  yaw_rate: 0,
  mass: 100,
  surface_mode: 0,
  steer_mag: 1,
  steer_sign: 1,
  max_steer_deg: 10,
  time_now: 1000,
  drift_input: 0,
  trigger: 1,
  trigger_timer: 0.2,
  linger: 0,
  slip_force_640: 0,
  slip_state: 0,
  front_grip: 5 * 9.8,
  rear_grip: 5 * 9.8,
  drift_trigger_factor: 0.2,
  drift_trigger_time: 0.2,
  drift_slip_factor: 0.2,
  drift_lean_factor: 0.07,
  steer_lean_factor: 0.01,
  corner_draw_factor: 0.18,
  steer_constraint: 22.25,
  steer_factor: 1,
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
  v_144: 0, b0c: 1, coef_6f4: 2070, coef_6f8: 1415, timer_a00: 0,
  a38_x: 1, a38_y: 0, a38_z: 0,
  c9c8_x: 0, c9c8_y: 1, c9c8_z: 0,
  a50_x: 0, a50_y: 0, a50_z: 1,
  a44_x: 0, a44_y: 0, a44_z: 25,
  c0_x: 0, c0_y: 1, c0_z: 0,
  g_80c: 30, g_818: 0, g_7dc: 0, g_7e8: 0, g_670: 0, g_658: 1,
  g_880: 0, g_8bc: 0, g_920: 0, g_720: 0, g_6c8: 1725,
  st_1c0: 0, st_580: 0, st_1a8: 0, st_938: 0,
  b_614: 0, b_6b8: 0, b_5a4: 0, b_1c: 0, e70: 0, x64_mode: 0,
  drivetrain_branch: 0, drivetrain_status: 0,
  /* A387C0 fixture: the only validated reader of +0x6bc folds the drive
     force here. The gauge's 6000 snapshot candidate is not read by A35D60. */
  field_6bc: 2150, field_b44: 1,
  phase_e00: 0, drift_event: 0, acc_x: 0, acc_y: 0, acc_z: 0,
  flag_6b9: 0, miniboost_latch: 0, miniboost_window: 0,
  drift_cnt: 0, drift_cnt_rate: 0, drift_cnt_limit: 0,
  steer: 0, steer_prev: 0, time_prev_drift: 0,
  front_force: 0, rear_force: 0, lateral_force: 0, yaw_torque: 0,
  roll_torque: 0, corner_draw: 0, drift_intensity: 0,
  lateral_status: 0, drift_event_fired: 0,
  blend_a30: 0, blend_a34: 0, c634: 2, c638: 0.5, b63c: 1, timer_ac4: 0,
  gauge_mode_1cc: 0, gauge_flag_188: 1, drift_max_gauge: 6000,
  gauge_elapsed: 0, gauge: 0, gauge_charge: 0, gauge_branch: 0,
  gauge_status: 1,
};

ex.gf3044CoreReset();
writeCore(mem, state, base);
const status = ex.gf3044CoreStepAt(base);
const out = readCore(mem, base);

console.log(JSON.stringify({
  status,
  copyBytes: ex.gf3044CoreLastCopyBytes(),
  drivetrain: {
    branch: out.drivetrain_branch,
    status: out.drivetrain_status,
    acc: [out.acc_x, out.acc_y, out.acc_z],
    timer: out.timer_a00,
  },
  lateral: {
    status: out.lateral_status,
    front: out.front_force,
    rear: out.rear_force,
    lateral: out.lateral_force,
    yaw: out.yaw_torque,
    roll: out.roll_torque,
    trigger: out.trigger,
    triggerTimer: out.trigger_timer,
    driftEvent: out.drift_event,
  },
  gauge: {
    status: out.gauge_status,
    branch: out.gauge_branch,
    charge: out.gauge_charge,
    gauge: out.gauge,
    elapsed: out.gauge_elapsed,
  },
}, null, 2));
