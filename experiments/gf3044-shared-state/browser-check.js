/*
 * Browser-side single-instance/single-memory check. The Node launcher reads
 * window.__gf3044SharedStateResult after this module finishes.
 */
import {
  STATE_SIZE,
  STEP_INPUT_FIELDS,
  STEP_OUTPUT_FIELDS,
  readCore,
  readFields,
  writeCore,
  writeFields,
} from "./layout.mjs";

const F = Math.fround;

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

function baseState({ surfaceMode, driftMaxGauge, trigger, gaugeFlag188 }) {
  return {
    dt: 0.002,
    throttle: 1,
    brake: 0,
    v_forward: surfaceMode === 0 ? 25 : 18,
    v_lateral: surfaceMode === 0 ? 8 : 2,
    speed_world: surfaceMode === 0 ? F(Math.hypot(25, 8)) : F(Math.hypot(18, 2)),
    yaw_rate: surfaceMode === 0 ? 0.15 : 0.05,
    mass: 100,
    surface_mode: surfaceMode,
    steer_mag: surfaceMode === 0 ? 1 : 0.6,
    steer_sign: surfaceMode === 0 ? 1 : -1,
    max_steer_deg: 10,
    time_now: 0,
    drift_input: 0,
    trigger,
    trigger_timer: trigger ? 0.2 : 0,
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
    corner_draw_factor: surfaceMode === 0 ? 0.18 : 0.2,
    steer_constraint: surfaceMode === 0 ? 22.25 : 22.8,
    steer_factor: 1,
    rec_div0: 340, rec_div1: 340, rec_div2: 180,
    rec_blend_mul0: 0, rec_blend_mul1: 0, rec_blend_mul2: 0.5,
    rec_autoslip_gate0: 0.6, rec_autoslip_gate1: 0.6, rec_autoslip_gate2: 0.6,
    rec_drift_div0: 1, rec_drift_div1: 1, rec_drift_div2: 1,
    rec_front_add0: 0, rec_front_add1: 0, rec_front_add2: 0,
    rec_rear_add0: 0, rec_rear_add1: 0, rec_rear_add2: 0,
    rec_drift_mul0: 1, rec_drift_mul1: 1, rec_drift_mul2: 1,
    rec_linger_front_add0: 0, rec_linger_front_add1: 0,
    rec_linger_front_add2: 0,
    rec_linger_rear_add0: 0, rec_linger_rear_add1: 0,
    rec_linger_rear_add2: 0,
    rec_linger_drift_mul0: 1, rec_linger_drift_mul1: 1,
    rec_linger_drift_mul2: 1,
    rec_drift_steer_scale0: 1, rec_drift_steer_scale1: 1,
    rec_drift_steer_scale2: 1,
    rec_linger_steer_scale0: 1, rec_linger_steer_scale1: 1,
    rec_linger_steer_scale2: 1,
    v_144: 0,
    b0c: 1,
    coef_6f4: surfaceMode === 0 ? 2070 : 2340,
    coef_6f8: surfaceMode === 0 ? 1415 : 1560,
    timer_a00: 0,
    a38_x: 1, a38_y: 0, a38_z: 0,
    c9c8_x: 0, c9c8_y: 1, c9c8_z: 0,
    a50_x: 0, a50_y: 0, a50_z: 1,
    a44_x: 0, a44_y: 0, a44_z: surfaceMode === 0 ? 25 : 18,
    c0_x: 0, c0_y: 1, c0_z: 0,
    g_80c: 30, g_818: 0, g_7dc: 0, g_7e8: 0, g_670: 0, g_658: 1,
    g_880: 0, g_8bc: 0, g_920: 0, g_720: 0,
    g_6c8: surfaceMode === 0 ? 1725 : 1950,
    st_1c0: 0, st_580: 0, st_1a8: 0, st_938: 0,
    b_614: 0, b_6b8: 0, b_5a4: 0, b_1c: 0, e70: 0, x64_mode: 0,
    drivetrain_branch: 0, drivetrain_status: 0,
    field_6bc: surfaceMode === 0 ? 2150 : 2400,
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
    gauge_flag_188: gaugeFlag188,
    drift_max_gauge: driftMaxGauge,
    gauge_elapsed: 0, gauge: 0, gauge_charge: 0,
    gauge_branch: 0, gauge_status: 1,
  };
}

async function run() {
  const result = {
    ok: false,
    errors: [],
    instantiateCount: 0,
    imports: -1,
    memoryExports: -1,
    memoryPages: -1,
    stateBytes: -1,
    stepsA: 0,
    firstDriftEvent: null,
    gaugeBranches: {},
    stepsB: 0,
    slotAUnchangedByB: false,
    resetAZero: false,
    resetBZero: false,
    boundary: {},
  };

  const realInstantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = (...args) => {
    result.instantiateCount += 1;
    return realInstantiate(...args);
  };

  try {
    const response = await fetch("./gf3044-core-shared.wasm");
    if (!response.ok) throw new Error(`wasm fetch ${response.status}`);
    const bytes = await response.arrayBuffer();
    const module = new WebAssembly.Module(bytes);
    result.imports = WebAssembly.Module.imports(module).length;
    result.memoryExports = WebAssembly.Module.exports(module)
      .filter((entry) => entry.kind === "memory").length;
    const instance = await WebAssembly.instantiate(module);
    const ex = instance.exports;
    const raw = new DataView(ex.memory.buffer);
    const view = new CountingView(raw);

    result.memoryPages = ex.memory.buffer.byteLength / 65536;
    result.stateBytes = ex.gf3044CoreStateSize();
    if (result.stateBytes !== STATE_SIZE) {
      throw new Error(`state size ${result.stateBytes} != ${STATE_SIZE}`);
    }

    const base = ex.gf3044CoreStateOffset();
    const slotA = base;
    const slotB = base + STATE_SIZE;

    const stateA = baseState({
      surfaceMode: 0, driftMaxGauge: 6000, trigger: 1, gaugeFlag188: 1,
    });
    ex.gf3044CoreResetAt(slotA);
    writeCore(raw, stateA, slotA);
    const hostA = {
      dt: 0.002, throttle: 1, brake: 0, v_forward: 25, v_lateral: 8,
      speed_world: F(Math.hypot(25, 8)), yaw_rate: 0.15, surface_mode: 0,
      steer_mag: 1, steer_sign: 1, time_now: 0, drift_input: 0,
    };
    let bytesA = 0;
    for (let i = 0; i < 120; i += 1) {
      hostA.time_now = F(i * 2);
      bytesA += writeFields(view, slotA, hostA, STEP_INPUT_FIELDS);
      ex.gf3044CoreStepAt(slotA);
      const { values, bytes } = readFields(view, slotA, STEP_OUTPUT_FIELDS);
      bytesA += bytes;
      if (values.drift_event !== 0 && result.firstDriftEvent === null) {
        result.firstDriftEvent = i;
      }
      result.gaugeBranches[values.gauge_branch] =
        (result.gaugeBranches[values.gauge_branch] ?? 0) + 1;
    }
    result.stepsA = 120;
    result.boundary = {
      writesPerStep: STEP_INPUT_FIELDS.length * 4,
      readsPerStep: STEP_OUTPUT_FIELDS.length * 4,
      totalPerStep: (STEP_INPUT_FIELDS.length + STEP_OUTPUT_FIELDS.length) * 4,
      measuredA: bytesA,
      measuredAPerStep: bytesA / 120,
    };

    const aBefore = new Uint8Array(ex.memory.buffer, slotA, STATE_SIZE).slice();
    const stateB = baseState({
      surfaceMode: 2, driftMaxGauge: 5000, trigger: 0, gaugeFlag188: 0,
    });
    ex.gf3044CoreResetAt(slotB);
    writeCore(raw, stateB, slotB);
    const hostB = {
      dt: 0.002, throttle: 1, brake: 0, v_forward: 18, v_lateral: 2,
      speed_world: F(Math.hypot(18, 2)), yaw_rate: 0.05, surface_mode: 2,
      steer_mag: 0.6, steer_sign: -1, time_now: 0, drift_input: 0,
    };
    for (let i = 0; i < 40; i += 1) {
      hostB.time_now = F(i * 2);
      writeFields(view, slotB, hostB, STEP_INPUT_FIELDS);
      ex.gf3044CoreStepAt(slotB);
      readFields(view, slotB, STEP_OUTPUT_FIELDS);
    }
    result.stepsB = 40;
    const aAfter = new Uint8Array(ex.memory.buffer, slotA, STATE_SIZE).slice();
    result.slotAUnchangedByB = aBefore.every((value, index) => value === aAfter[index]);

    ex.gf3044CoreResetAt(slotA);
    ex.gf3044CoreResetAt(slotB);
    const zeroA = readCore(raw, slotA);
    const zeroB = readCore(raw, slotB);
    result.resetAZero = Object.values(zeroA).every((value) => Object.is(value, 0));
    result.resetBZero = Object.values(zeroB).every((value) => Object.is(value, 0));

    result.ok =
      result.instantiateCount === 1 &&
      result.imports === 0 &&
      result.memoryExports === 1 &&
      result.memoryPages === 3 &&
      result.stateBytes === STATE_SIZE &&
      result.stepsA === 120 &&
      result.firstDriftEvent === 99 &&
      (result.gaugeBranches[1] ?? 0) > 0 &&
      result.stepsB === 40 &&
      result.slotAUnchangedByB &&
      result.resetAZero &&
      result.resetBZero;
  } catch (error) {
    result.errors.push(String(error?.stack ?? error));
    result.ok = false;
  }

  window.__gf3044SharedStateResult = result;
  const pre = document.getElementById("status");
  if (pre) pre.textContent = JSON.stringify(result, null, 2);
}

run();
