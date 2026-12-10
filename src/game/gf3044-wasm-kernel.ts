/**
 * GF3044 0xA39040 surface-0 WASM force-kernel adapter (P1 wiring).
 *
 * This module is deliberately free of Vite `?url` / fetch imports so it runs
 * in Node tests and the browser alike. The compiled WASM module is supplied
 * through the shared-instance registry (`setSharedGf3044Kernel`); the browser
 * loader in gf3044-wasm-browser.ts installs it, and Node tests install an
 * instance built from the checked-in `experiments/gf3044-core/gf3044-core.wasm`
 * bytes.
 *
 * Scope and contracts (see docs/gf3044-drift-wasm-research.md):
 * - Only native surface mode 0 is supported. `step` returns null for any
 *   other mode and the caller must fall back to lateral-physics.ts.
 * - GF3044 multiplies mass x grip directly; the x9.8 of the TS weight term
 *   is folded into the grip value at the ABI boundary:
 *   front_grip = FrontGripFactor * 9.8, rear_grip = RearGripFactor * 9.8.
 * - The mode-0 record slots (rec_front_add / rec_rear_add / rec_drift_mul)
 *   are wired to the P3563 runtime row values (0 / 0 / 1). The P3563 and
 *   GF3044 surface row numbers differ; see
 *   docs/gf3044-drift-wasm-p3563-map.md.
 * - flag6B9 (drift counters / roll gates) and the +0x640 traction slip force
 *   have no TS tuning equivalents yet. Their optional inputs default to the
 *   P3563 straight-capture values (0/0), and the vehicle keeps its own
 *   mini-boost timing. These are documented limitations, not guessed values.
 * - The kernel stores corner draw as -|front+rear|*factor in the native
 *   frame; the TS body frame applies it as a positive forward force, so the
 *   adapter negates the kernel value.
 */
import {
  STATE_SIZE,
  readState,
  writeState,
} from "../../experiments/gf3044-core/layout.mjs";
import {
  ORIGINAL_LOW_SPEED,
  type OriginalDriftState,
} from "./lateral-physics";
import {
  GF3044_P3563_FLAG_6E5,
  GF3044_P3563_SLIP_FORCE_65C,
  gf3044P3563SurfaceRow,
} from "./gf3044-p3563-state";

export const GF3044_KERNEL_OK = 0;
export const GF3044_KERNEL_SURFACE_UNSUPPORTED = -1;
/** x9.8 fold applied to grip values at the ABI boundary. */
export const GF3044_WASM_GRIP_FOLD = 9.8;

export interface Gf3044WasmModule {
  /** DataView over the exported linear memory. */
  memory: DataView;
  /** gf3044A39040Surface0(ptr) -> status. */
  run: (ptr: number) => number;
}

let sharedModule: Gf3044WasmModule | null = null;

/** Install/replace the shared kernel module (browser loader or tests). */
export function setSharedGf3044Kernel(
  module: Gf3044WasmModule | null,
): void {
  sharedModule = module;
}

/** Shared kernel module, or null when not loaded yet. */
export function getSharedGf3044Kernel(): Gf3044WasmModule | null {
  return sharedModule;
}

export interface Gf3044KernelStepInput {
  mass: number;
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
  /** -1..1 raw steering input (positive turns toward body +right). */
  steerTarget: number;
  /** 0..1 accelerator input. */
  throttle: number;
  forwardVelocity: number;
  lateralVelocity: number;
  yawRate: number;
  /** World speed used by the drift roll threshold. */
  worldSpeed: number;
  previousSteerAngleRad: number;
  /** Monotonic simulation time in seconds; the kernel sees milliseconds. */
  timeNowSeconds: number;
  dt: number;
  /** Native surface mode; the P1 adapter only supports 0. */
  surfaceMode: number;
  drift: OriginalDriftState;
  /** Native +0x6b9 configuration byte; defaults to the P3563 capture value. */
  flag6B9?: number;
  /** Native +0x640 decaying slip force; defaults to the P3563 capture value. */
  slipForce640?: number;
}

/** Lateral outputs consumed by the vehicle integration path. */
export interface Gf3044KernelLateralResult {
  frontForce: number;
  rearForce: number;
  rollTorque: number;
  /** Positive body-forward force from the grip-only corner draw. */
  cornerDrawForwardForce: number;
  nextPreviousSteerAngleRad: number;
}

export interface Gf3044KernelStepResult {
  lateral: Gf3044KernelLateralResult;
  drift: Pick<
    OriginalDriftState,
    | "inputActive"
    | "slipDetected"
    | "triggerActive"
    | "triggerTimer"
    | "lingerTimer"
    | "entryWasForward"
  >;
}

/** Kernel-owned history fields without a TS equivalent. */
interface KernelHistory {
  driftEvent: number;
  driftCnt: number;
  driftCntRate: number;
  driftCntLimit: number;
  timePrevDrift: number;
}

const NEUTRAL_HISTORY: KernelHistory = {
  driftEvent: 0,
  driftCnt: 0,
  driftCntRate: 0,
  driftCntLimit: 0,
  timePrevDrift: 0,
};

export class Gf3044VehicleKernel {
  private history: KernelHistory = { ...NEUTRAL_HISTORY };

  constructor(private readonly module: Gf3044WasmModule) {}

  /** Clear the kernel-owned history (call with the drift-state resets). */
  reset(): void {
    this.history = { ...NEUTRAL_HISTORY };
  }

  /**
   * Pack one substep, run the kernel and unpack the outputs. Returns null
   * when the surface mode is unsupported (caller must fall back to
   * lateral-physics.ts). Only mode 0 is supported in P1.
   */
  step(input: Gf3044KernelStepInput): Gf3044KernelStepResult | null {
    if (input.surfaceMode !== 0) return null;
    const record = gf3044P3563SurfaceRow(0);
    if (!record) return null;
    const drift = input.drift;
    const state: Record<string, number> = {
      steer_mag: Math.abs(input.steerTarget),
      steer_sign: input.steerTarget < 0 ? -1 : 1,
      max_steer_deg: input.maxSteerDeg,
      throttle: input.throttle,
      v_forward: input.forwardVelocity,
      v_lateral: input.lateralVelocity,
      yaw_rate: input.yawRate,
      speed_world: input.worldSpeed,
      slip_force_640: input.slipForce640 ?? GF3044_P3563_SLIP_FORCE_65C,
      mass: input.mass,
      front_grip: input.frontGripFactor * GF3044_WASM_GRIP_FOLD,
      rear_grip: input.rearGripFactor * GF3044_WASM_GRIP_FOLD,
      drift_trigger_factor: input.driftTriggerFactor,
      drift_trigger_time: input.driftTriggerTime,
      drift_slip_factor: input.driftSlipFactor,
      drift_lean_factor: input.driftLeanFactor,
      steer_lean_factor: input.steerLeanFactor,
      corner_draw_factor: input.cornerDrawFactor,
      steer_constraint: input.steerConstraint,
      steer_factor: 1,
      /* P3563 mode-0 runtime record values: 0 / 0 / 1. */
      rec_front_add: record.frontAdd,
      rec_rear_add: record.rearAdd,
      rec_drift_mul: record.driftMul,
      drift_input: drift.inputActive ? 1 : 0,
      linger: drift.lingerTimer,
      trigger: drift.triggerActive ? 1 : 0,
      trigger_timer: drift.triggerTimer,
      slip_state: drift.slipDetected ? 1 : 0,
      surface_mode: input.surfaceMode,
      flag_6b9: input.flag6B9 ?? GF3044_P3563_FLAG_6E5,
      drift_event: this.history.driftEvent,
      miniboost_latch: 0,
      miniboost_window: 0,
      drift_cnt: this.history.driftCnt,
      drift_cnt_rate: this.history.driftCntRate,
      drift_cnt_limit: this.history.driftCntLimit,
      steer: 0,
      steer_prev: input.previousSteerAngleRad,
      time_now: Math.fround(input.timeNowSeconds * 1000),
      time_prev_drift: this.history.timePrevDrift,
      dt: input.dt,
      front_force: 0,
      rear_force: 0,
      lateral_force: 0,
      yaw_torque: 0,
      roll_torque: 0,
      corner_draw: 0,
      drift_intensity: 0,
      status: 0,
      drift_event_fired: 0,
    };
    writeState(this.module.memory, state, 0);
    const status = this.module.run(0);
    const out = readState(this.module.memory, 0);
    this.history = {
      driftEvent: out.drift_event,
      driftCnt: out.drift_cnt,
      driftCntRate: out.drift_cnt_rate,
      driftCntLimit: out.drift_cnt_limit,
      timePrevDrift: out.time_prev_drift,
    };
    if (status !== GF3044_KERNEL_OK) return null;

    const speed = Math.hypot(input.forwardVelocity, input.lateralVelocity);
    return {
      lateral: {
        frontForce: out.front_force,
        rearForce: out.rear_force,
        rollTorque: out.roll_torque,
        /* Native frame sign flip: kernel corner_draw is negative drag. */
        cornerDrawForwardForce: -out.corner_draw,
        nextPreviousSteerAngleRad: out.steer_prev,
      },
      drift: {
        inputActive: out.drift_input !== 0,
        slipDetected: out.slip_state !== 0,
        triggerActive: out.trigger !== 0,
        triggerTimer: out.trigger_timer,
        lingerTimer: out.linger,
        /* The native low-speed branch clears all drift state; mirror the
           TS entryWasForward reset at the same threshold. */
        entryWasForward:
          speed <= ORIGINAL_LOW_SPEED ? false : drift.entryWasForward,
      },
    };
  }
}

/** Sanity guard for layout/ABI drift; STATE_SIZE is 50 fields x 4 bytes. */
export function gf3044KernelStateSize(): number {
  return STATE_SIZE;
}
