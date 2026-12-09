#!/usr/bin/env node
/*
 * Deterministic oracle state set for the GF3044 0xA39040 surface-0 kernel.
 *
 * Groups (all float inputs are f32-quantized):
 *   synthetic   - grip/drift/linger/trigger/low-speed/auto-slip/boundaries
 *   telemetry   - high-sideslip real states from the town-highway downhill
 *                 playtest (BV1aXfJBREz6), s ~ 3490..3568 incl. corner 11
 *                 (200+ km/h entry, deep-drift sideslip, ~30 m/s outward
 *                 slip); see docs/playtests/town-highway/drift-camera-gf3044.md
 *
 * Telemetry -> ABI mapping assumptions (documented in the report):
 *   v_forward = sqrt(speed^2 - lateral^2), v_lateral = lateral (body frame)
 *   yaw_rate   = d(yaw)/dt between consecutive rows
 *   phase 'trigger' -> trigger=1, trigger_timer=0 (seed), drift_input=1
 *   phase 'active'  -> drift_input=1, trigger=0, linger=0
 *   flag_6b9 unknown in telemetry -> 0; surface not recorded -> 0
 *   tuning = cotton6 S7 (mass 100, grip 49, maxSteer 10, constraint 22.8)
 *
 * Usage: node gen-states.mjs [out.json] [telemetry.json]
 */
import { readFileSync, writeFileSync } from "node:fs";

const outPath = process.argv[2] ?? "states.json";
const telemetryPath =
  process.argv[3] ??
  "/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/BV1aXfJBREz6/" +
    "camera-study/web-downhill-early/telemetry.json";

const f = Math.fround;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = mulberry32(0x9e3779b9);

const TUNING = {
  steer_mag: 1, steer_sign: 1, max_steer_deg: f(10), throttle: 1,
  v_forward: f(20), v_lateral: f(0), yaw_rate: f(0), speed_world: f(20),
  slip_force_640: 0,
  mass: f(100), front_grip: f(49), rear_grip: f(49),
  drift_trigger_factor: f(0.2), drift_trigger_time: f(0.2),
  drift_slip_factor: f(0.2), drift_lean_factor: f(0.06),
  steer_lean_factor: f(0.01), corner_draw_factor: f(0.18),
  steer_constraint: f(22.8), steer_factor: f(1),
  rec_div0: f(340), rec_div1: f(180), rec_div2: f(340),
  rec_blend_mul0: 0, rec_blend_mul1: f(0.5), rec_blend_mul2: f(0.5),
  rec_autoslip_gate0: f(0.6), rec_autoslip_gate1: f(0.6), rec_autoslip_gate2: f(0.6),
  rec_drift_div0: f(1), rec_drift_div1: f(1), rec_drift_div2: f(1),
  rec_front_add0: 0, rec_front_add1: 0, rec_front_add2: 0,
  rec_rear_add0: 0, rec_rear_add1: 0, rec_rear_add2: 0,
  rec_drift_mul0: f(1), rec_drift_mul1: f(1), rec_drift_mul2: f(1),
  rec_linger_front_add0: 0, rec_linger_front_add1: 0, rec_linger_front_add2: 0,
  rec_linger_rear_add0: 0, rec_linger_rear_add1: 0, rec_linger_rear_add2: 0,
  rec_linger_drift_mul0: f(1), rec_linger_drift_mul1: f(1), rec_linger_drift_mul2: f(1),
  rec_drift_steer_scale0: f(1), rec_drift_steer_scale1: f(1), rec_drift_steer_scale2: f(1),
  rec_linger_steer_scale0: f(1), rec_linger_steer_scale1: f(1), rec_linger_steer_scale2: f(1),
  drift_input: 0, linger: 0, trigger: 0, trigger_timer: 0, slip_state: 0,
  surface_mode: 0, flag_6b9: 0, drift_event: 0,
  miniboost_latch: 0, miniboost_window: 0,
  drift_cnt: 0, drift_cnt_rate: 0, drift_cnt_limit: 0,
  steer: 0, steer_prev: 0, time_now: 0, time_prev_drift: 0, dt: f(0.002),
  front_force: 0, rear_force: 0, lateral_force: 0, yaw_torque: 0,
  roll_torque: 0, corner_draw: 0, drift_intensity: 0, status: 0,
  drift_event_fired: 0,
  blend_a30: 0, blend_a34: 0,
  c634: f(2), c638: f(0.5),
  b63c: 0, timer_ac4: 0, e00_phase: 0,
  acc5fc_x: 0, acc5fc_y: 0, acc5fc_z: 0,
};

const base = () => ({ ...TUNING });

function synthState(overrides) {
  const s = base();
  Object.assign(s, overrides);
  for (const k of Object.keys(s)) {
    if (k === "drift_cnt_limit" || k === "status" || k === "drift_event_fired") {
      s[k] = s[k] | 0;
    } else if (typeof s[k] === "number") {
      s[k] = f(s[k]);
    }
  }
  return s;
}

const synthetic = [];
const R = (a, b) => a + (b - a) * rnd();
const group = "synthetic";

// grip: fast/medium, both travel signs, flag6B9 both, elapsed both sides
for (let i = 0; i < 34; i++) {
  const vF = i % 2 ? f(R(5.5, 60)) : f(-R(5.5, 60));
  const vL = f(R(-14, 14));
  const yaw = f(R(-2.5, 2.5));
  const steer = R(-1, 1);
  const flag = i % 3 === 0 ? 1 : 0;
  synthetic.push(synthState({
    group,
    v_forward: vF, v_lateral: vL, yaw_rate: yaw,
    speed_world: f(Math.hypot(vF, vL)),
    steer_mag: f(Math.abs(steer)), steer_sign: steer < 0 ? -1 : 1,
    throttle: i % 4 === 0 ? 0 : 1,
    flag_6b9: flag,
    time_now: f(2000), time_prev_drift: f(i % 2 ? 1000 : 3000),
  }));
}

// active drift, flag/rec variations, roll threshold both sides
for (let i = 0; i < 18; i++) {
  const vF = f(R(8, 55));
  const vL = f(R(-24, 24));
  const flag = i % 2;
  synthetic.push(synthState({
    group,
    drift_input: 1,
    v_forward: vF, v_lateral: vL, yaw_rate: f(R(-2, 2)),
    speed_world: f(i % 2 ? R(4, 10) : R(10, 60)),
    steer_mag: f(R(0.2, 1)), steer_sign: i % 5 === 0 ? -1 : 1,
    flag_6b9: flag,
    rec_front_add0: f(R(-5, 5)), rec_rear_add0: f(R(-5, 5)),
    rec_drift_mul0: f(R(0.5, 1.5)),
    drift_cnt: f(R(-1, 1)), drift_cnt_rate: f(R(0, 1)),
    drift_cnt_limit: (R(0, 30)) | 0,
  }));
}

// linger
for (let i = 0; i < 14; i++) {
  const vF = f(R(6, 50));
  const vL = f(R(-20, 20));
  synthetic.push(synthState({
    group,
    linger: f(R(0.001, 0.5)),
    v_forward: vF, v_lateral: vL, yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, vL)),
    steer_mag: f(R(0, 1)), flag_6b9: i % 2,
  }));
}

// trigger: seed, decrement, expiry
for (let i = 0; i < 16; i++) {
  const mode = i % 3;
  const timer = mode === 0 ? 0 : mode === 1 ? f(0.005) : f(0.0015);
  synthetic.push(synthState({
    group,
    trigger: 1,
    trigger_timer: timer,
    v_forward: f(R(8, 55)), v_lateral: f(R(-15, 15)),
    yaw_rate: f(R(-2, 2)),
    steer_mag: f(R(0.2, 1)), steer_sign: i % 4 === 0 ? -1 : 1,
    flag_6b9: i % 2,
    drift_event: i % 5 === 0 ? 1 : 0,
  }));
}

// low speed + sub-0.5 boundary
for (let i = 0; i < 12; i++) {
  const vF = i < 4 ? f(R(0.1, 0.49)) : f(R(0.5, 5));
  synthetic.push(synthState({
    group,
    v_forward: vF, v_lateral: f(R(-4, 4)), yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, 4)),
    steer_mag: f(R(0, 1)),
    drift_input: i % 3 === 0 ? 1 : 0,
    linger: i % 3 === 1 ? f(0.4) : 0,
    trigger: i % 3 === 2 ? 1 : 0,
    trigger_timer: i % 3 === 2 ? f(0.1) : 0,
    miniboost_latch: i % 4 === 0 ? 1 : 0,
    drift_cnt: f(R(-1, 1)),
  }));
}

// auto slip: high lateral, speed > 15
for (let i = 0; i < 8; i++) {
  const vF = f(R(8, 40));
  const vL = f(R(1.3 * vF + 1, 40));
  synthetic.push(synthState({
    group,
    v_forward: vF, v_lateral: vL, yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, vL)),
    steer_mag: f(R(0, 1)),
  }));
}

// slip-state / slip_force_640 entries
for (let i = 0; i < 6; i++) {
  synthetic.push(synthState({
    group,
    v_forward: f(R(8, 40)), v_lateral: f(R(-10, 10)), yaw_rate: f(R(-2, 2)),
    slip_state: 1, slip_force_640: i % 2 ? f(R(0.1, 10)) : 0,
    drift_input: 0, linger: 0, trigger: 0,
  }));
}

// speed boundaries: 5, 15 and speed_world 10
for (const vF of [4.9999, 5.0, 5.0001, 15.0, 15.0001, 20.0]) {
  synthetic.push(synthState({
    group,
    v_forward: f(vF), v_lateral: f(vF * 0.25), yaw_rate: f(0.7),
    speed_world: f(10.0),
    steer_mag: f(0.8), throttle: 1,
  }));
}

// miniboost latch combos
for (let i = 0; i < 6; i++) {
  synthetic.push(synthState({
    group,
    miniboost_latch: 1, miniboost_window: 0,
    drift_input: 0, linger: 0, trigger: 0, slip_state: i % 2,
    v_forward: f(i % 2 ? 30 : -30), v_lateral: f(2), yaw_rate: f(0.5),
    speed_world: f(30),
  }));
}

// ---- P3-A surface modes -------------------------------------------------
// mode-1 active drift: blend accumulators, accumulator scaling, slip decay
for (let i = 0; i < 12; i++) {
  const vF = f(R(8, 60));
  const vL = f(R(-24, 24));
  synthetic.push(synthState({
    group,
    surface_mode: 1,
    drift_input: 1,
    v_forward: vF, v_lateral: vL, yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, vL)),
    steer_mag: f(R(0.2, 1)), steer_sign: i % 4 === 0 ? -1 : 1,
    rec_drift_div1: f(R(60, 400)),
    rec_front_add1: f(R(-5, 5)), rec_rear_add1: f(R(-5, 5)),
    rec_drift_steer_scale1: f(R(0.5, 2)),
    blend_a30: f(R(0, 1)), blend_a34: f(R(0, 1)),
    slip_force_640: i % 3 === 0 ? f(R(0.01, 2)) : 0,
    acc5fc_x: f(R(-500, 500)), acc5fc_y: f(R(-500, 500)),
    acc5fc_z: f(R(-500, 500)),
    flag_6b9: i % 2,
  }));
}

// mode-1 linger: a30/a34 blend, row 0x3c/0x40/0x54, slip decay
for (let i = 0; i < 10; i++) {
  const vF = f(R(6, 60));
  synthetic.push(synthState({
    group,
    surface_mode: 1,
    linger: f(R(0.001, 0.6)),
    v_forward: vF, v_lateral: f(R(-20, 20)), yaw_rate: f(R(-2, 2)),
    speed_world: f(R(10, 70)),
    steer_mag: f(R(0, 1)), steer: f(R(-0.6, 0.6)),
    rec_drift_div1: f(R(60, 400)),
    rec_linger_front_add1: f(R(-5, 5)), rec_linger_rear_add1: f(R(-5, 5)),
    rec_linger_steer_scale1: f(R(0.5, 2)),
    blend_a30: f(R(0, 1)), blend_a34: f(R(0, 0.9)),
    slip_force_640: i % 3 === 0 ? f(R(0.01, 2)) : 0,
    acc5fc_x: f(R(-500, 500)), acc5fc_y: f(R(-500, 500)),
    flag_6b9: i % 2,
  }));
}

// mode-2 active drift + linger: row 2 rec add/mul only
for (let i = 0; i < 8; i++) {
  const vF = f(R(8, 60));
  synthetic.push(synthState({
    group,
    surface_mode: 2,
    drift_input: i % 2,
    linger: i % 2 ? 0 : f(R(0.001, 0.5)),
    v_forward: vF, v_lateral: f(R(-20, 20)), yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, 20)),
    steer_mag: f(R(0.2, 1)), steer_sign: i % 3 === 0 ? -1 : 1,
    rec_front_add2: f(R(-5, 5)), rec_rear_add2: f(R(-5, 5)),
    rec_drift_mul2: f(R(0.5, 1.5)),
    flag_6b9: i % 2,
  }));
}

// surface grip blend: mode 1 (attenuated steer) and mode 2 (raw steer)
for (let i = 0; i < 16; i++) {
  const mode = i % 2 ? 2 : 1;
  const vF = f(R(6, 60));
  const vL = f(R(-14, 14));
  synthetic.push(synthState({
    group,
    surface_mode: mode,
    v_forward: vF, v_lateral: vL, yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, vL)),
    steer_mag: f(R(0, 1)), steer_sign: i % 4 === 0 ? -1 : 1,
    steer: f(R(-0.6, 0.6)),
    c634: f(R(0.5, 3)), c638: f(R(-1, 1)),
    rec_div1: f(R(60, 400)), rec_div2: f(R(60, 400)),
    rec_blend_mul1: f(R(0.1, 2)), rec_blend_mul2: f(R(0.1, 2)),
    flag_6b9: i % 2,
  }));
}

// auto-slip surface switch: gate straddle, timer/phase gates, mode restore
for (let i = 0; i < 14; i++) {
  const mode = i % 2 ? 2 : 1;
  const vF = f(R(8, 40));
  const latRatio = [0.4, 0.9, 1.1, 1.8][i % 4];
  synthetic.push(synthState({
    group,
    surface_mode: mode,
    b63c: 1,
    v_forward: vF,
    v_lateral: f(vF * latRatio),
    yaw_rate: f(R(-2, 2)),
    speed_world: f(Math.hypot(vF, vF * latRatio)),
    steer_mag: f(R(0.2, 1)),
    rec_autoslip_gate1: f(R(0.3, 1.2)), rec_autoslip_gate2: f(R(0.3, 1.2)),
    timer_ac4: [0, 0.5, -1][i % 3],
    e00_phase: i % 5 === 0 ? 1 : 0,
    miniboost_window: i % 3 === 0 ? f(0.3) : 0,
    drift_input: i % 3 === 1 ? 1 : 0,
    linger: i % 3 === 2 ? f(0.2) : 0,
    trigger: 0, trigger_timer: 0,
    flag_6b9: i % 2,
    drift_cnt: f(R(-1, 1)), drift_cnt_rate: f(R(0, 1)),
    drift_cnt_limit: (R(0, 30)) | 0,
  }));
}

// ---- high-sideslip telemetry group --------------------------------------
const telemetry = [];
let telemetryError = null;
try {
  const t = JSON.parse(readFileSync(telemetryPath, "utf8"));
  const rows = t.rows.filter(
    (r) => typeof r.s === "number" && r.s >= 3490 && r.s <= 3568,
  ).sort((a, b) => a.t - b.t);
  let prev = null;
  for (const r of rows) {
    const s = synthState({
      group: "telemetry",
      v_forward: f(Math.sqrt(Math.max(0, r.speed * r.speed - r.lateral * r.lateral))),
      v_lateral: f(r.lateral),
      speed_world: f(r.speed),
      steer_mag: f(Math.abs(r.steer)),
      steer_sign: r.steer < 0 ? -1 : 1,
      throttle: r.throttle ? 1 : 0,
      drift_input: r.drifting ? 1 : 0,
      trigger: r.driftPhase === "trigger" ? 1 : 0,
      trigger_timer: 0,
      linger: 0,
      flag_6b9: 0,
      surface_mode: 0,
      time_now: f(r.t * 1000),
      time_prev_drift: f(0),
    });
    if (prev !== null && r.t > prev.t) {
      let dy = r.yaw - prev.yaw;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      s.yaw_rate = f(dy / (r.t - prev.t));
    } else {
      s.yaw_rate = f(0);
    }
    if (r.drifting || r.driftPhase !== "none") {
      telemetry.push(s);
    }
    prev = r;
  }
} catch (err) {
  telemetryError = String(err);
}

const states = [...synthetic, ...telemetry];
writeFileSync(
  outPath,
  JSON.stringify({ groups: { synthetic: synthetic.length, telemetry: telemetry.length }, states }, null, 1),
);
console.log(
  `states: ${states.length} (synthetic ${synthetic.length}, telemetry ${telemetry.length}) -> ${outPath}`,
);
if (telemetryError) console.log("telemetry skipped:", telemetryError);
