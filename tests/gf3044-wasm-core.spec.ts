/*
 * GF3044 0xA39040 surface-0 WASM kernel checks.
 *
 * Validation levels used here:
 *  1. bit-exact sweep against the f32 JavaScript re-transcription of the same
 *     decompiled evidence (experiments/gf3044-core/reference.mjs) — catches
 *     transcription mistakes;
 *  2. formula-level agreement with the production TypeScript grip path
 *     (src/game/lateral-physics.ts), which is double precision and has
 *     deliberate GF3044/P3563 differences, so only a tolerance check;
 *  3. hand-computed anchors from the documented constants.
 *
 * Native cross-checking lives in experiments/gf3044-core/native-oracle/
 * (Unicorn x86 oracle): 166 states, 3320/3320 f32 bit-exact, including a
 * 46-state high-sideslip telemetry group. Test 5 here proves only
 * "unit-folded equivalence with the already-validated TS grip path", not
 * native equivalence — see docs/gf3044-drift-wasm-research.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { expect, test } from "playwright/test";
import { fileURLToPath } from "node:url";
import {
  kernelRef,
  steerAttenuateRef,
} from "../experiments/gf3044-core/reference.mjs";
import {
  OFFSETS,
  STATE_SIZE,
  readState,
  writeState,
} from "../experiments/gf3044-core/layout.mjs";
import { computeOriginalLateralResponse } from "../src/game/lateral-physics";
import { resolveKartTuning } from "../src/game/kart-tuning";
import type { KartMeta } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(repo, "experiments", "gf3044-core", "gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
}

function build() {
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "inherit",
  });
}

test("the GF3044 A39040 surface-0 kernel builds to a dependency-free wasm module", () => {
  build();
  expect(existsSync(wasmPath)).toBe(true);
  const bytes = readFileSync(wasmPath);
  const module = new WebAssembly.Module(bytes);
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(WebAssembly.Module.exports(module).map((e) => e.name).sort()).toEqual([
    "gf3044A39040Surface0",
    "gf3044StateSize",
    "gf3044SteerAttenuate",
    "gf3044SteerUpdate",
    "memory",
  ]);
});

test("steering attenuation matches the f32 reference on 64 swept inputs", async () => {
  build();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  const att = instance.exports.gf3044SteerAttenuate as
    (forward: number, constraint: number, factor: number) => number;
  let checked = 0;
  for (let i = 0; i < 64; i++) {
    const forward = (i / 63) * 80 - 40;
    const constraint = 20 + (i % 5) * 1.5;
    const factor = 1;
    const wasm = att(forward, constraint, factor);
    const ref = steerAttenuateRef(forward, constraint, factor);
    expect(wasm, `attenuate f=${forward}`).toBe(ref);
    checked++;
  }
  expect(checked).toBe(64);
});

type KernelState = Record<string, number>;

function baseState(overrides: Partial<KernelState> = {}): KernelState {
  const cotton6 = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;
  return {
    steer_mag: 1, steer_sign: 1, max_steer_deg: cotton6.maxSteerDeg,
    throttle: 1,
    v_forward: 20, v_lateral: 0, yaw_rate: 0, speed_world: 20,
    slip_force_640: 0,
    mass: cotton6.mass,
    /* GF3044 A39040 multiplies mass x grip directly; the x9.8 of P3563's
       weight field is folded into the grip field (5 x 9.8). */
    front_grip: cotton6.frontGripFactor * 9.8,
    rear_grip: cotton6.rearGripFactor * 9.8,
    drift_trigger_factor: cotton6.driftTriggerFactor,
    drift_trigger_time: 0.2,
    drift_slip_factor: cotton6.driftSlipFactor,
    drift_lean_factor: cotton6.driftLeanFactor,
    steer_lean_factor: cotton6.steerLeanFactor,
    corner_draw_factor: cotton6.cornerDrawFactor,
    steer_constraint: cotton6.steerConstraint,
    steer_factor: 1,
    /* per-mode surface record rows (P3-A ABI); mode 0 uses the P1-pinned
       neutrals 0/0/1, modes 1/2 are not exercised by these swept states. */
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
    drift_input: 0, linger: 0, trigger: 0, trigger_timer: 0,
    slip_state: 0, surface_mode: 0, flag_6b9: 0, drift_event: 0,
    miniboost_latch: 0, miniboost_window: 0,
    drift_cnt: 0, drift_cnt_rate: 0, drift_cnt_limit: 0,
    steer: 0, steer_prev: 0, time_now: 0, time_prev_drift: 0,
    dt: 0.002,
    front_force: 0, rear_force: 0, lateral_force: 0, yaw_torque: 0,
    roll_torque: 0, corner_draw: 0, drift_intensity: 0,
    status: 0, drift_event_fired: 0,
    ...overrides,
  };
}

function runWasm(exports: WebAssembly.Exports, memory: DataView, state: KernelState) {
  writeState(memory, state);
  const status = (exports.gf3044A39040Surface0 as (ptr: number) => number)(0);
  const out = readState(memory);
  expect(status).toBe(out.status);
  return out;
}

function assertSame(
  state: KernelState, wasmOut: Record<string, number>, ref: KernelState,
) {
  for (const key of Object.keys(OFFSETS)) {
    expect(wasmOut[key], `${key} for ${JSON.stringify({
      v: state.v_forward, l: state.v_lateral, y: state.yaw_rate,
      mode: state.drift_input ? "drift" : state.trigger ? "trigger"
        : state.linger > 0 ? "linger" : "grip",
    })}`).toBe(ref[key]);
  }
}

test("the kernel is bit-identical to the f32 reference across 144 swept states", async () => {
  build();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  expect((instance.exports.gf3044StateSize as () => number)()).toBe(STATE_SIZE);
  const memory = new DataView((instance.exports.memory as WebAssembly.Memory).buffer);

  const cases: KernelState[] = [];
  const push = (s: KernelState) => cases.push(s);

  for (let i = 0; i < 48; i++) {
    const vF = (i / 47) * 70 - 10;          /* -10..60 m/s */
    const vL = ((i * 7) % 47 - 23) * 0.35;  /* -8.05..8.05 */
    const yaw = ((i * 13) % 31 - 15) * 0.11;
    const steer = ((i * 5) % 19 - 9) / 9;
    push(baseState({
      v_forward: vF, v_lateral: vL, yaw_rate: yaw,
      speed_world: Math.hypot(vF, vL),
      steer_mag: Math.abs(steer), steer_sign: Math.sign(steer) || 1,
      throttle: i % 3,
      drift_input: 0, trigger: 0, linger: 0, slip_state: 0,
      drift_cnt: (i % 4) * 0.13,
    }));
    push(baseState({
      v_forward: vF, v_lateral: vL, yaw_rate: yaw,
      speed_world: Math.hypot(vF, vL),
      steer_mag: Math.abs(steer), steer_sign: Math.sign(steer) || 1,
      throttle: i % 3,
      drift_input: 1, flag_6b9: i % 2, drift_cnt: (i % 4) * 0.13,
      drift_cnt_rate: Math.abs(steer),
      miniboost_latch: i % 2,
    }));
    push(baseState({
      v_forward: vF, v_lateral: vL, yaw_rate: yaw,
      speed_world: Math.hypot(vF, vL),
      steer_mag: Math.abs(steer), steer_sign: Math.sign(steer) || 1,
      throttle: i % 3,
      trigger: 1, trigger_timer: i % 2 ? 0.12 : 0,
      flag_6b9: i % 2, drift_cnt: (i % 4) * 0.13,
    }));
  }
  expect(cases.length).toBe(144);

  let checked = 0;
  for (const state of cases) {
    const wasmOut = runWasm(instance.exports, memory, { ...state });
    const ref = { ...state };
    kernelRef(ref);
    assertSame(state, wasmOut, ref);
    checked++;
  }
  expect(checked).toBe(144);
});

test("hand-computed anchors from the documented constants", async () => {
  build();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  const memory = new DataView((instance.exports.memory as WebAssembly.Memory).buffer);

  /* Trigger: front=0, rear = -mass*grip*(raw steer rad)*triggerFactor. */
  const trigger = runWasm(instance.exports, memory, baseState({
    trigger: 1, v_forward: 20, v_lateral: 0, yaw_rate: 0,
    steer_mag: 1, steer_sign: 1,
    mass: 100, front_grip: 49, rear_grip: 49, max_steer_deg: 10,
    drift_trigger_factor: 0.2, drift_trigger_time: 0.2,
  }));
  const maxRad = Math.PI * 10 / 180;
  expect(trigger.front_force).toBe(0);
  expect(Math.abs(trigger.rear_force - (-100 * 49 * maxRad * 0.2)))
    .toBeLessThan(1e-3);
  expect(trigger.yaw_torque).toBeCloseTo(-0.5 * trigger.rear_force, 9);
  /* f32(0.4) / f32(0.2) are 5.96e-9 off the decimal anchors. */
  expect(Math.abs(trigger.linger - 0.4)).toBeLessThan(1e-6);
  expect(Math.abs(trigger.trigger_timer - 0.2)).toBeLessThan(1e-6);

  /* Grip with no yaw/lateral: front = 100*49*steerAttenuated. */
  const grip = runWasm(instance.exports, memory, baseState({
    v_forward: 20, v_lateral: 0, yaw_rate: 0, steer_mag: 1, steer_sign: 1,
    mass: 100, front_grip: 49, rear_grip: 49, max_steer_deg: 10,
    steer_constraint: 22.8, steer_factor: 1,
  }));
  expect(Math.abs(grip.front_force -
    100 * 49 * (10 * Math.PI / 180) * Math.exp(-20 / 22.8)))
    .toBeLessThan(0.5);
  /* front == rear with zero lateral/yaw, so yaw torque is zero. */
  expect(grip.yaw_torque)
    .toBeCloseTo(0.5 * (grip.front_force - grip.rear_force), 9);

  /* Low speed uses /5 m/s denominators and clears drift flags. */
  const slow = runWasm(instance.exports, memory, baseState({
    v_forward: 2, drift_input: 1, linger: 0.4, trigger: 1, trigger_timer: 0.1,
    v_lateral: 0, yaw_rate: 0,
  }));
  expect(slow.drift_input).toBe(0);
  expect(slow.linger).toBe(0);
  expect(slow.trigger).toBe(0);
  expect(slow.trigger_timer).toBe(0);
  expect(slow.roll_torque).toBe(0);
});

test("grip-mode forces agree with the production TS lateral path", async () => {
  build();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  const memory = new DataView((instance.exports.memory as WebAssembly.Memory).buffer);
  const cotton6 = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;

  for (let i = 0; i < 24; i++) {
    const vF = (i / 23) * 55 + 1;
    const vL = ((i * 5) % 13 - 6) * 0.4;
    const yaw = ((i * 7) % 17 - 8) * 0.1;
    const steer = ((i * 3) % 15 - 7) / 7;
    const state = baseState({
      v_forward: vF, v_lateral: vL, yaw_rate: yaw,
      speed_world: Math.hypot(vF, vL),
      steer_mag: Math.abs(steer), steer_sign: Math.sign(steer) || 1,
      throttle: 1, drift_input: 0, trigger: 0, linger: 0,
    });
    const wasmOut = runWasm(instance.exports, memory, { ...state });
    const ts = computeOriginalLateralResponse(
      {
        mass: cotton6.mass,
        maxSteerDegrees: cotton6.maxSteerDeg,
        steerConstraint: cotton6.steerConstraint,
        frontGripFactor: cotton6.frontGripFactor,
        rearGripFactor: cotton6.rearGripFactor,
        driftTriggerFactor: cotton6.driftTriggerFactor,
        driftSlipFactor: cotton6.driftSlipFactor,
        cornerDrawFactor: cotton6.cornerDrawFactor,
        driftLeanFactor: cotton6.driftLeanFactor,
        steerLeanFactor: cotton6.steerLeanFactor,
      },
      {
        forwardVelocity: vF,
        lateralVelocity: vL,
        yawRate: yaw,
        steeringInput: steer,
        forwardInput: 1,
        previousSteerAngleRad: state.steer_prev,
        mode: "grip",
      },
    );
    /* This proves unit-folded equivalence with the already-validated TS grip
       path (front_grip = FrontGripFactor * 9.8). It is NOT a native oracle;
       TS is double precision and frounds timers only, hence the tolerance. */
    expect(Math.abs(wasmOut.front_force - ts.frontForce))
      .toBeLessThan(Math.abs(ts.frontForce) * 1e-6 + 1e-4);
    expect(Math.abs(wasmOut.rear_force - ts.rearForce))
      .toBeLessThan(Math.abs(ts.rearForce) * 1e-6 + 1e-4);
    expect(Math.abs(wasmOut.yaw_torque - ts.yawTorque))
      .toBeLessThan(Math.abs(ts.yawTorque) * 1e-6 + 1e-5);
  }
});
