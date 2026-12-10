/**
 * Shadow-only driver for the single-instance GF3044 three-kernel module.
 *
 * The shadow never applies forces or writes vehicle state back to TypeScript.
 * It receives the same pre-force snapshot as the active path, runs
 * A387C0 -> A39040 -> A35D60 in the shared WASM memory, and compares the
 * result with the per-kernel/TS references captured by `KartVehicle`.
 *
 * The canonical state is re-seeded from the TypeScript-owned fields each
 * substep. Native-only history (accumulator, slip force, drift counters,
 * blend state) stays in the shared memory. This is deliberate: it gives the
 * shadow the same TS-observable starting point as the active path while still
 * exercising the shared kernels' native history.
 */
import {
  OFFSETS,
  STATE_SIZE,
  TRACE_SIZE,
  readCore,
  readFields,
  readTrace,
  writeCore,
  writeFields,
} from "../../experiments/gf3044-shared-state/layout.mjs";
import type {
  OriginalDriftState,
  OriginalLateralOutput,
} from "./lateral-physics";
import { GF3044_P3563_FLAG_6E5 } from "./gf3044-p3563-state";
import { GF3044_SURFACE_RECORDS } from "./gf3044-surface-records";

const GRIP_FOLD = 9.8;
const f32 = Math.fround;

export interface Gf3044CoreShadowModule {
  memory: DataView;
  stateSize: () => number;
  stateOffset: () => number;
  storageBytes: () => number;
  copyBytesPerStep: () => number;
  traceOffset: () => number;
  resetAt: (ptr: number) => number;
  stepAt: (ptr: number) => number;
  stepAtWithGaugeVel: ((ptr: number, vForward: number, vLateral: number) => number) | null;
  /** Shadow debug entry: overrides only the gauge stage's copied inputs. */
  stepAtWithGaugeInputs:
    | ((ptr: number, vForward: number, vLateral: number, driftEvent: number) => number)
    | null;
}

let sharedModule: Gf3044CoreShadowModule | null = null;
let unavailableCount = 0;

export function setSharedGf3044CoreShadow(
  module: Gf3044CoreShadowModule | null,
): void {
  sharedModule = module;
}

export function getSharedGf3044CoreShadow(): Gf3044CoreShadowModule | null {
  return sharedModule;
}

export function recordGf3044CoreShadowUnavailable(): void {
  unavailableCount += 1;
}

export function resetGf3044CoreShadowRuntimeStats(): void {
  unavailableCount = 0;
}

export type Gf3044CoreShadowSection =
  | "lateral"
  | "drivetrain"
  | "gauge"
  | "accumulator";

export interface Gf3044CoreShadowDivergence {
  step: number;
  time: number;
  section: Gf3044CoreShadowSection;
  field: string;
  shadow: number;
  reference: number;
  referencePath: "wasm" | "ts" | "derived";
}

export interface Gf3044CoreShadowCounter {
  compared: number;
  exact: number;
  mismatched: number;
}

export interface Gf3044CoreShadowStats {
  installed: boolean;
  unavailable: number;
  steps: number;
  resets: number;
  statusFallback: number;
  boundaryBytes: {
    hostWrites: number;
    hostReads: number;
    hostTotal: number;
    cInternal: number;
  };
  coverage: {
    oldLateralWasm: number;
    oldLateralTs: number;
    oldDrivetrainWasm: number;
    oldDrivetrainFallback: number;
    oldGaugeWasm: number;
    oldGaugeTs: number;
    gaugeSkipped: number;
    shadowGaugeGated: number;
  };
  comparison: Record<Gf3044CoreShadowSection, Gf3044CoreShadowCounter>;
  firstDivergence: Gf3044CoreShadowDivergence | null;
  firstBySection: Partial<
    Record<Gf3044CoreShadowSection, Gf3044CoreShadowDivergence>
  >;
  lastTrace: Record<string, number> | null;
}

export interface Gf3044CoreShadowVec3 {
  x: number;
  y: number;
  z: number;
}

export interface Gf3044CoreShadowLateralReference {
  path: "wasm" | "ts";
  frontForce: number;
  rearForce: number;
  lateralForce: number;
  yawTorque: number;
  rollTorque: number;
  cornerDrawForwardForce: number;
  /** A39040 accumulator after this substep (independent instance). */
  acc: Gf3044CoreShadowVec3 | null;
  drift: OriginalDriftState;
}

export interface Gf3044CoreShadowDrivetrainReference {
  path: "wasm" | "fallback";
  force: Gf3044CoreShadowVec3 | null;
  reverseReadySeconds: number | null;
}

export interface Gf3044CoreShadowGaugeReference {
  path: "wasm" | "ts";
  beforeGauge: number;
  beforeElapsed: number;
  afterGauge: number;
  afterElapsed: number;
  charge: number;
  branch: number | null;
  status: number | null;
  gated: boolean | null;
}

export interface Gf3044CoreShadowStepInput {
  step: number;
  time: number;
  dt: number;
  throttle: number;
  brake: number;
  forwardVelocity: number;
  lateralVelocity: number;
  worldSpeed: number;
  yawRate: number;
  mass: number;
  surfaceMode: number;
  steerTarget: number;
  maxSteerDeg: number;
  steerConstraint: number;
  frontGripFactor: number;
  rearGripFactor: number;
  driftTriggerFactor: number;
  driftTriggerTime: number;
  driftSlipFactor: number;
  driftLeanFactor: number;
  steerLeanFactor: number;
  cornerDrawFactor: number;
  drift: OriginalDriftState;
  previousSteerAngleRad: number;
  right: Gf3044CoreShadowVec3;
  normal: Gf3044CoreShadowVec3;
  forwardDir: Gf3044CoreShadowVec3;
  velocity: Gf3044CoreShadowVec3;
  grounded: boolean;
  accelerationMultiplier: number;
  boostMultiplier: number;
  /** Folded g_6bc input (drive force * accel multiplier). */
  driveForceN: number;
  /** Folded g_6c8 input (brake force * accel multiplier). */
  brakeForceN: number;
  gripBrake: number;
  slipBrake: number;
  reverseReadySeconds: number;
  gauge: {
    value: number;
    elapsed: number;
    max: number;
    latch188: 0 | 1;
  };
  /** Post-integration speeds used by the Web gauge call. */
  gaugeForwardVelocity: number;
  gaugeLateralVelocity: number;
  reference: {
    lateral: Gf3044CoreShadowLateralReference;
    drivetrain: Gf3044CoreShadowDrivetrainReference;
    gauge: Gf3044CoreShadowGaugeReference | null;
  };
}

export interface Gf3044CoreShadowResult {
  status: number;
  core: Record<string, number>;
  trace: Record<string, number>;
}

const SYNC_FIELDS = [
  "dt",
  "throttle",
  "brake",
  "v_forward",
  "v_lateral",
  "speed_world",
  "yaw_rate",
  "mass",
  "surface_mode",
  "steer_mag",
  "steer_sign",
  "time_now",
  "drift_input",
  "trigger",
  "trigger_timer",
  "linger",
  "slip_state",
  "steer_prev",
  "timer_a00",
  "field_6bc",
  "g_6c8",
  "g_658",
  "acc_x",
  "acc_y",
  "acc_z",
  "a38_x",
  "a38_y",
  "a38_z",
  "c9c8_x",
  "c9c8_y",
  "c9c8_z",
  "a50_x",
  "a50_y",
  "a50_z",
  "a44_x",
  "a44_y",
  "a44_z",
  "c0_x",
  "c0_y",
  "c0_z",
  "gauge_elapsed",
  "gauge",
  "gauge_flag_188",
  "gauge_mode_1cc",
  "drift_max_gauge",
] as const;

const READ_FIELDS = [
  "front_force",
  "rear_force",
  "lateral_force",
  "yaw_torque",
  "roll_torque",
  "corner_draw",
  "drift_input",
  "slip_state",
  "trigger",
  "trigger_timer",
  "linger",
  "drift_event",
  "drift_cnt",
  "miniboost_latch",
  "miniboost_window",
  "lateral_status",
  "drivetrain_branch",
  "drivetrain_status",
  "acc_x",
  "acc_y",
  "acc_z",
  "timer_a00",
  "gauge",
  "gauge_elapsed",
  "gauge_charge",
  "gauge_branch",
  "gauge_status",
] as const;

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function vec(value: Gf3044CoreShadowVec3): [number, number, number] {
  return [finite(value.x), finite(value.y), finite(value.z)];
}

function compareF32(a: number, b: number): boolean {
  return Object.is(f32(finite(a)), f32(finite(b)));
}

function emptyCounter(): Gf3044CoreShadowCounter {
  return { compared: 0, exact: 0, mismatched: 0 };
}

export function gf3044CoreShadowStateSize(): number {
  return STATE_SIZE;
}

export function gf3044CoreShadowTraceSize(): number {
  return TRACE_SIZE;
}

export class Gf3044CoreShadow {
  private readonly base: number;
  private initialized = false;
  private stepCount = 0;
  private resetCount = 0;
  private statusFallback = 0;
  private comparison: Record<Gf3044CoreShadowSection, Gf3044CoreShadowCounter> = {
    lateral: emptyCounter(),
    drivetrain: emptyCounter(),
    gauge: emptyCounter(),
    accumulator: emptyCounter(),
  };
  private coverage: Gf3044CoreShadowStats["coverage"] = {
    oldLateralWasm: 0,
    oldLateralTs: 0,
    oldDrivetrainWasm: 0,
    oldDrivetrainFallback: 0,
    oldGaugeWasm: 0,
    oldGaugeTs: 0,
    gaugeSkipped: 0,
    shadowGaugeGated: 0,
  };
  private firstDivergence: Gf3044CoreShadowDivergence | null = null;
  private firstBySection: Partial<
    Record<Gf3044CoreShadowSection, Gf3044CoreShadowDivergence>
  > = {};
  private lastTrace: Record<string, number> | null = null;
  private lastWrites = 0;
  private lastReads = 0;

  constructor(private readonly module: Gf3044CoreShadowModule) {
    this.base = module.stateOffset();
    if (
      module.stateSize() !== STATE_SIZE ||
      this.base < 0 ||
      module.traceOffset() < 0
    ) {
      throw new Error("GF3044 shared core ABI/layout mismatch");
    }
    this.reset();
  }

  reset(): void {
    this.module.resetAt(this.base);
    this.initialized = false;
    this.stepCount = 0;
    this.resetCount += 1;
    this.statusFallback = 0;
    this.comparison = {
      lateral: emptyCounter(),
      drivetrain: emptyCounter(),
      gauge: emptyCounter(),
      accumulator: emptyCounter(),
    };
    this.coverage = {
      oldLateralWasm: 0,
      oldLateralTs: 0,
      oldDrivetrainWasm: 0,
      oldDrivetrainFallback: 0,
      oldGaugeWasm: 0,
      oldGaugeTs: 0,
      gaugeSkipped: 0,
      shadowGaugeGated: 0,
    };
    this.firstDivergence = null;
    this.firstBySection = {};
    this.lastTrace = null;
    this.lastWrites = 0;
    this.lastReads = 0;
  }

  stats(): Gf3044CoreShadowStats {
    const boundaryWrites = this.lastWrites || SYNC_FIELDS.length * 4;
    const boundaryReads = this.lastReads ||
      (READ_FIELDS.length * 4 + TRACE_SIZE);
    return {
      installed: true,
      unavailable: unavailableCount,
      steps: this.stepCount,
      resets: this.resetCount,
      statusFallback: this.statusFallback,
      boundaryBytes: {
        hostWrites: boundaryWrites,
        hostReads: boundaryReads,
        hostTotal: boundaryWrites + boundaryReads,
        cInternal: this.module.copyBytesPerStep(),
      },
      coverage: { ...this.coverage },
      comparison: {
        lateral: { ...this.comparison.lateral },
        drivetrain: { ...this.comparison.drivetrain },
        gauge: { ...this.comparison.gauge },
        accumulator: { ...this.comparison.accumulator },
      },
      firstDivergence: this.firstDivergence
        ? { ...this.firstDivergence }
        : null,
      firstBySection: { ...this.firstBySection },
      lastTrace: this.lastTrace ? { ...this.lastTrace } : null,
    };
  }

  step(input: Gf3044CoreShadowStepInput): Gf3044CoreShadowResult {
    const state = this.syncState(input);
    const memory = this.module.memory;
    if (!this.initialized) {
      writeCore(memory, this.initialState(input), this.base);
      this.initialized = true;
      this.lastWrites = STATE_SIZE;
    } else {
      this.lastWrites = writeFields(memory, this.base, state, SYNC_FIELDS);
    }
    if (memory.getInt32(this.base + OFFSETS.dt, true) === 0 && input.dt !== 0) {
      throw new Error("GF3044 shadow canonical dt was not written");
    }
    const gaugeEvent = input.reference.gauge ? 1 : 0;
    const status =
      this.module.stepAtWithGaugeInputs
        ? this.module.stepAtWithGaugeInputs(
            this.base,
            f32(input.gaugeForwardVelocity),
            f32(input.gaugeLateralVelocity),
            gaugeEvent,
          )
        : this.module.stepAtWithGaugeVel
          ? this.module.stepAtWithGaugeVel(
              this.base,
              f32(input.gaugeForwardVelocity),
              f32(input.gaugeLateralVelocity),
            )
          : this.module.stepAt(this.base);
    const trace = readTrace(memory, this.module.traceOffset());
    const fields = readFields(memory, this.base, READ_FIELDS);
    this.lastReads = fields.bytes + TRACE_SIZE;
    this.lastTrace = trace;
    const core = {
      ...readCore(memory, this.base),
      ...fields.values,
    };
    this.stepCount += 1;
    if (status !== 0 && core.lateral_status !== 0) {
      this.statusFallback += 1;
    }
    if (core.gauge_status !== 0) {
      this.coverage.shadowGaugeGated += 1;
    }

    this.compareLateral(input, core);
    this.compareDrivetrain(input, core, trace);
    this.compareGauge(input, core);
    this.compareAccumulator(input, core, trace);
    return { status, core, trace };
  }

  private syncState(input: Gf3044CoreShadowStepInput): Record<string, number> {
    const drift = input.drift;
    return {
      dt: input.dt,
      throttle: input.throttle,
      brake: input.brake,
      v_forward: input.forwardVelocity,
      v_lateral: input.lateralVelocity,
      speed_world: input.worldSpeed,
      yaw_rate: input.yawRate,
      mass: input.mass,
      surface_mode: input.surfaceMode,
      steer_mag: Math.abs(input.steerTarget),
      steer_sign: input.steerTarget < 0 ? -1 : 1,
      time_now: input.time * 1000,
      drift_input: drift.inputActive ? 1 : 0,
      trigger: drift.triggerActive ? 1 : 0,
      trigger_timer: drift.triggerTimer,
      linger: drift.lingerTimer,
      slip_state: drift.slipDetected ? 1 : 0,
      steer_prev: input.previousSteerAngleRad,
      timer_a00: input.reverseReadySeconds,
      field_6bc: input.driveForceN,
      g_6c8: input.brakeForceN,
      g_658: input.boostMultiplier,
      acc_x: 0,
      acc_y: 0,
      acc_z: 0,
      a38_x: input.right.x,
      a38_y: input.right.y,
      a38_z: input.right.z,
      c9c8_x: input.normal.x,
      c9c8_y: input.normal.y,
      c9c8_z: input.normal.z,
      a50_x: input.forwardDir.x,
      a50_y: input.forwardDir.y,
      a50_z: input.forwardDir.z,
      a44_x: input.velocity.x,
      a44_y: input.velocity.y,
      a44_z: input.velocity.z,
      c0_x: input.normal.x,
      c0_y: input.normal.y,
      c0_z: input.normal.z,
      gauge_elapsed: input.gauge.elapsed,
      gauge: input.gauge.value,
      gauge_flag_188: input.gauge.latch188,
      gauge_mode_1cc: 0,
      drift_max_gauge: input.gauge.max,
      max_steer_deg: input.maxSteerDeg,
      slip_force_640: 0,
    };
  }

  private initialState(
    input: Gf3044CoreShadowStepInput,
  ): Record<string, number> {
    const records = GF3044_SURFACE_RECORDS;
    const [rightX, rightY, rightZ] = vec(input.right);
    const [normalX, normalY, normalZ] = vec(input.normal);
    const [forwardX, forwardY, forwardZ] = vec(input.forwardDir);
    const [velocityX, velocityY, velocityZ] = vec(input.velocity);
    return {
      ...this.syncState(input),
      front_grip: input.frontGripFactor * GRIP_FOLD,
      rear_grip: input.rearGripFactor * GRIP_FOLD,
      drift_trigger_factor: input.driftTriggerFactor,
      drift_trigger_time: input.driftTriggerTime,
      drift_slip_factor: input.driftSlipFactor,
      drift_lean_factor: input.driftLeanFactor,
      steer_lean_factor: input.steerLeanFactor,
      corner_draw_factor: input.cornerDrawFactor,
      steer_constraint: input.steerConstraint,
      steer_factor: 1,
      rec_div0: records.rows[0].div ?? 0,
      rec_div1: records.rows[1].div ?? 0,
      rec_div2: records.rows[2].div ?? 0,
      rec_blend_mul0: records.rows[0].blendMul ?? 0,
      rec_blend_mul1: records.rows[1].blendMul ?? 0,
      rec_blend_mul2: records.rows[2].blendMul ?? 0,
      rec_autoslip_gate0: records.rows[0].autoSlipGate ?? 0,
      rec_autoslip_gate1: records.rows[1].autoSlipGate ?? 0,
      rec_autoslip_gate2: records.rows[2].autoSlipGate ?? 0,
      rec_drift_div0: records.rows[0].driftDiv ?? 0,
      rec_drift_div1: records.rows[1].driftDiv ?? 0,
      rec_drift_div2: records.rows[2].driftDiv ?? 0,
      rec_front_add0: records.rows[0].frontAdd ?? 0,
      rec_front_add1: records.rows[1].frontAdd ?? 0,
      rec_front_add2: records.rows[2].frontAdd ?? 0,
      rec_rear_add0: records.rows[0].rearAdd ?? 0,
      rec_rear_add1: records.rows[1].rearAdd ?? 0,
      rec_rear_add2: records.rows[2].rearAdd ?? 0,
      rec_drift_mul0: records.rows[0].driftMul ?? 0,
      rec_drift_mul1: records.rows[1].driftMul ?? 0,
      rec_drift_mul2: records.rows[2].driftMul ?? 0,
      rec_linger_front_add0: records.rows[0].lingerFrontAdd ?? 0,
      rec_linger_front_add1: records.rows[1].lingerFrontAdd ?? 0,
      rec_linger_front_add2: records.rows[2].lingerFrontAdd ?? 0,
      rec_linger_rear_add0: records.rows[0].lingerRearAdd ?? 0,
      rec_linger_rear_add1: records.rows[1].lingerRearAdd ?? 0,
      rec_linger_rear_add2: records.rows[2].lingerRearAdd ?? 0,
      rec_linger_drift_mul0: records.rows[0].lingerDriftMul ?? 0,
      rec_linger_drift_mul1: records.rows[1].lingerDriftMul ?? 0,
      rec_linger_drift_mul2: records.rows[2].lingerDriftMul ?? 0,
      rec_drift_steer_scale0: records.rows[0].driftSteerScale ?? 0,
      rec_drift_steer_scale1: records.rows[1].driftSteerScale ?? 0,
      rec_drift_steer_scale2: records.rows[2].driftSteerScale ?? 0,
      rec_linger_steer_scale0: records.rows[0].lingerSteerScale ?? 0,
      rec_linger_steer_scale1: records.rows[1].lingerSteerScale ?? 0,
      rec_linger_steer_scale2: records.rows[2].lingerSteerScale ?? 0,
      v_144: 0,
      b0c: 1,
      coef_6f4: input.gripBrake,
      coef_6f8: input.slipBrake,
      a38_x: rightX,
      a38_y: rightY,
      a38_z: rightZ,
      c9c8_x: normalX,
      c9c8_y: normalY,
      c9c8_z: normalZ,
      a50_x: forwardX,
      a50_y: forwardY,
      a50_z: forwardZ,
      a44_x: velocityX,
      a44_y: velocityY,
      a44_z: velocityZ,
      c0_x: normalX,
      c0_y: normalY,
      c0_z: normalZ,
      g_80c: 30,
      g_818: 0,
      g_7dc: 0,
      g_7e8: 0,
      g_670: 0,
      g_880: 0,
      g_8bc: 0,
      g_920: 0,
      g_720: 0,
      st_1c0: 0,
      st_580: 0,
      st_1a8: 0,
      st_938: 0,
      b_614: 0,
      b_6b8: 0,
      b_5a4: 0,
      b_1c: 0,
      e70: 0,
      x64_mode: 0,
      drivetrain_branch: 0,
      drivetrain_status: 0,
      field_b44: 1,
      phase_e00: 0,
      drift_event: 0,
      flag_6b9: GF3044_P3563_FLAG_6E5,
      miniboost_latch: 0,
      miniboost_window: 0,
      drift_cnt: 0,
      drift_cnt_rate: 0,
      drift_cnt_limit: 0,
      steer: 0,
      time_prev_drift: 0,
      front_force: 0,
      rear_force: 0,
      lateral_force: 0,
      yaw_torque: 0,
      roll_torque: 0,
      corner_draw: 0,
      drift_intensity: 0,
      lateral_status: 0,
      drift_event_fired: 0,
      blend_a30: 0,
      blend_a34: 0,
      c634: records.c634,
      c638: records.c638,
      b63c: records.b63c,
      timer_ac4: 0,
      gauge_charge: 0,
      gauge_branch: 0,
      gauge_status: 1,
    };
  }

  private compare(
    input: Gf3044CoreShadowStepInput,
    section: Gf3044CoreShadowSection,
    field: string,
    shadow: number,
    reference: number,
    referencePath: Gf3044CoreShadowDivergence["referencePath"],
  ): void {
    const counter = this.comparison[section];
    counter.compared += 1;
    if (compareF32(shadow, reference)) {
      counter.exact += 1;
      return;
    }
    counter.mismatched += 1;
    const divergence: Gf3044CoreShadowDivergence = {
      step: input.step,
      time: input.time,
      section,
      field,
      shadow: f32(finite(shadow)),
      reference: f32(finite(reference)),
      referencePath,
    };
    if (!this.firstDivergence) this.firstDivergence = divergence;
    if (!this.firstBySection[section]) {
      this.firstBySection[section] = divergence;
    }
  }

  private compareLateral(
    input: Gf3044CoreShadowStepInput,
    core: Record<string, number>,
  ): void {
    const ref = input.reference.lateral;
    if (ref.path === "wasm") this.coverage.oldLateralWasm += 1;
    else this.coverage.oldLateralTs += 1;
    const path = ref.path;
    this.compare(input, "lateral", "front_force", core.front_force, ref.frontForce, path);
    this.compare(input, "lateral", "rear_force", core.rear_force, ref.rearForce, path);
    this.compare(input, "lateral", "lateral_force", core.lateral_force, ref.lateralForce, path);
    this.compare(input, "lateral", "yaw_torque", core.yaw_torque, ref.yawTorque, path);
    this.compare(input, "lateral", "roll_torque", core.roll_torque, ref.rollTorque, path);
    this.compare(
      input,
      "lateral",
      "corner_draw",
      -core.corner_draw,
      ref.cornerDrawForwardForce,
      path,
    );
    this.compare(
      input,
      "lateral",
      "drift_input",
      core.drift_input,
      ref.drift.inputActive ? 1 : 0,
      path,
    );
    this.compare(
      input,
      "lateral",
      "slip_state",
      core.slip_state,
      ref.drift.slipDetected ? 1 : 0,
      path,
    );
    this.compare(
      input,
      "lateral",
      "trigger",
      core.trigger,
      ref.drift.triggerActive ? 1 : 0,
      path,
    );
    this.compare(
      input,
      "lateral",
      "trigger_timer",
      core.trigger_timer,
      ref.drift.triggerTimer,
      path,
    );
    this.compare(
      input,
      "lateral",
      "linger",
      core.linger,
      ref.drift.lingerTimer,
      path,
    );
  }

  private compareDrivetrain(
    input: Gf3044CoreShadowStepInput,
    core: Record<string, number>,
    trace: Record<string, number>,
  ): void {
    const ref = input.reference.drivetrain;
    if (ref.path !== "wasm" || !ref.force) {
      this.coverage.oldDrivetrainFallback += 1;
      return;
    }
    this.coverage.oldDrivetrainWasm += 1;
    this.compare(input, "drivetrain", "acc_x", trace.drive_acc_x, ref.force.x, "wasm");
    this.compare(input, "drivetrain", "acc_y", trace.drive_acc_y, ref.force.y, "wasm");
    this.compare(input, "drivetrain", "acc_z", trace.drive_acc_z, ref.force.z, "wasm");
    if (ref.reverseReadySeconds !== null) {
      this.compare(
        input,
        "drivetrain",
        "timer_a00",
        core.timer_a00,
        ref.reverseReadySeconds,
        "wasm",
      );
    }
  }

  private compareGauge(
    input: Gf3044CoreShadowStepInput,
    core: Record<string, number>,
  ): void {
    const ref = input.reference.gauge;
    if (!ref) {
      this.coverage.gaugeSkipped += 1;
      return;
    }
    if (ref.path === "wasm") this.coverage.oldGaugeWasm += 1;
    else this.coverage.oldGaugeTs += 1;
    this.compare(input, "gauge", "gauge", core.gauge, ref.afterGauge, ref.path);
    this.compare(
      input,
      "gauge",
      "gauge_elapsed",
      core.gauge_elapsed,
      ref.afterElapsed,
      ref.path,
    );
    this.compare(
      input,
      "gauge",
      "gauge_charge",
      core.gauge_charge,
      ref.charge,
      ref.path,
    );
    if (ref.branch !== null) {
      this.compare(input, "gauge", "gauge_branch", core.gauge_branch, ref.branch, "wasm");
    }
    if (ref.status !== null) {
      this.compare(input, "gauge", "gauge_status", core.gauge_status, ref.status, "wasm");
    }
  }

  private compareAccumulator(
    input: Gf3044CoreShadowStepInput,
    core: Record<string, number>,
    trace: Record<string, number>,
  ): void {
    const lateral = input.reference.lateral;
    const drivetrain = input.reference.drivetrain;
    if (
      lateral.path !== "wasm" ||
      !lateral.acc ||
      drivetrain.path !== "wasm" ||
      !drivetrain.force
    ) {
      return;
    }
    const reference = {
      x: drivetrain.force.x + lateral.acc.x,
      y: drivetrain.force.y + lateral.acc.y,
      z: drivetrain.force.z + lateral.acc.z,
    };
    this.compare(input, "accumulator", "acc_x", core.acc_x, reference.x, "derived");
    this.compare(input, "accumulator", "acc_y", core.acc_y, reference.y, "derived");
    this.compare(input, "accumulator", "acc_z", core.acc_z, reference.z, "derived");
    this.compare(
      input,
      "accumulator",
      "drive_acc_x",
      trace.drive_acc_x,
      drivetrain.force.x,
      "derived",
    );
    this.compare(
      input,
      "accumulator",
      "drive_acc_y",
      trace.drive_acc_y,
      drivetrain.force.y,
      "derived",
    );
    this.compare(
      input,
      "accumulator",
      "drive_acc_z",
      trace.drive_acc_z,
      drivetrain.force.z,
      "derived",
    );
  }
}

/** A nullable helper used by the adapter's tests and diagnostics. */
export function coreShadowLateralFromTs(
  output: OriginalLateralOutput,
  drift: OriginalDriftState,
): Gf3044CoreShadowLateralReference {
  return {
    path: "ts",
    frontForce: output.frontForce,
    rearForce: output.rearForce,
    lateralForce: output.lateralForce,
    yawTorque: output.yawTorque,
    rollTorque: output.rollTorque,
    cornerDrawForwardForce: output.cornerDrawForwardForce,
    acc: null,
    drift: { ...drift },
  };
}
