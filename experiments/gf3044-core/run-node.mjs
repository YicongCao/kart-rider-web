#!/usr/bin/env node
/*
 * Node smoke run of the GF3044 0xA39040 surface-0 kernel.
 * Prints the canonical numbers cited in docs/gf3044-drift-wasm-research.md.
 *
 * Usage: node experiments/gf3044-core/run-node.mjs [--build]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OFFSETS, STATE_SIZE, readState, writeState } from "./layout.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
if (process.argv.includes("--build")) {
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "inherit",
  });
}

const bytes = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "gf3044-core.wasm"));
const { instance } = await WebAssembly.instantiate(bytes);
const ex = instance.exports;
const memory = new DataView(ex.memory.buffer);

console.log("module size:", bytes.length, "bytes");
console.log("exports:", Object.keys(ex).join(", "));
console.log("imports:", WebAssembly.Module.imports(new WebAssembly.Module(bytes)).length);
console.log("state size:", ex.gf3044StateSize(), "(layout:", STATE_SIZE, ")");

function run(name, state) {
  writeState(memory, state);
  const status = ex.gf3044A39040Surface0(0);
  const out = readState(memory);
  console.log(`\n[${name}] status=${status}`);
  for (const key of [
    "steer", "front_force", "rear_force", "lateral_force", "yaw_torque",
    "roll_torque", "corner_draw", "linger", "trigger_timer", "slip_state",
  ]) {
    console.log(`  ${key} = ${out[key]}`);
  }
  return out;
}

const cotton6 = {
  /* cotton6 S7: mass 100 kg, Front/RearGrip 5 x 9.8 folded into the GF3044
     grip fields (see research doc), MaxSteerAngle 10 deg. */
  steer_mag: 1, steer_sign: 1, max_steer_deg: 10, throttle: 1,
  v_forward: 20, v_lateral: 0, yaw_rate: 0, speed_world: 20,
  slip_force_640: 0,
  mass: 100, front_grip: 49, rear_grip: 49,
  drift_trigger_factor: 0.2, drift_trigger_time: 0.2,
  drift_slip_factor: 0.2, drift_lean_factor: 0.06,
  steer_lean_factor: 0.01, corner_draw_factor: 0.18,
  steer_constraint: 22.8, steer_factor: 1,
  rec_div0: 340, rec_div1: 180, rec_div2: 340,
  rec_blend_mul0: 0, rec_blend_mul1: 0.5, rec_blend_mul2: 0.5,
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
  drift_input: 0, linger: 0, trigger: 0, trigger_timer: 0, slip_state: 0,
  surface_mode: 0, flag_6b9: 0, drift_event: 0,
  miniboost_latch: 0, miniboost_window: 0,
  drift_cnt: 0, drift_cnt_rate: 0, drift_cnt_limit: 0,
  steer: 0, steer_prev: 0, time_now: 0, time_prev_drift: 0, dt: 0.002,
};

const grip = run("grip 20 m/s full steer", { ...cotton6 });
const drift = run("active drift 20 m/s", {
  ...cotton6, drift_input: 1, flag_6b9: 1, v_lateral: 2,
});
const trigger = run("trigger window first substep", {
  ...cotton6, trigger: 1, v_forward: 20,
});
const linger = run("linger after trigger", {
  ...cotton6, linger: 0.3, v_lateral: 3,
});
const lowSpeed = run("low speed 2 m/s", { ...cotton6, v_forward: 2 });

const maxSteerRad = Math.PI * 10 / 180;
const expectTriggerRear =
  -100 * 49 * maxSteerRad * 0.2; /* hand-computed anchor */
console.log("\nhand-computed trigger rear force:",
  expectTriggerRear, "kernel:", trigger.rear_force);
console.log("grip front force:", grip.front_force,
  " (100*49*steerAttenuated expected ~",
  Math.exp(-20 / 22.8) * maxSteerRad * 4900, ")");

if (process.env.GF3044_ASSERT_ANCHORS) {
  const near = (a, b, eps) => Math.abs(a - b) <= eps;
  if (!near(trigger.rear_force, expectTriggerRear, 1e-4)) process.exit(1);
  if (!near(grip.front_force,
    Math.exp(-20 / 22.8) * maxSteerRad * 4900, 0.5)) process.exit(1);
}
