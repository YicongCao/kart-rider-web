/**
 * GF3044 0xA39040 surface-0/1/2 WASM force-kernel adapter (P1/P3 wiring).
 *
 * This module is deliberately free of Vite `?url` / fetch imports so it runs
 * in Node tests and the browser alike. The compiled WASM module is supplied
 * through the shared-instance registry (`setSharedGf3044Kernel`); the browser
 * loader in gf3044-wasm-browser.ts installs it, and Node tests install an
 * instance built from the checked-in `experiments/gf3044-core/gf3044-core.wasm`
 * bytes.
 *
 * Scope and contracts (see docs/gf3044-drift-wasm-research.md and
 * docs/gf3044-drift-wasm-state-map.md):
 * - Surface modes 0/1/2 are supported once the per-mode record rows are
 *   complete (gf3044-surface-records.ts). Incomplete rows make `step`
 *   return null and the caller falls back to lateral-physics.ts.
 * - GF3044 multiplies mass x grip directly; the x9.8 of the TS weight term
 *   is folded into the grip value at the ABI boundary:
 *   front_grip = FrontGripFactor * 9.8, rear_grip = RearGripFactor * 9.8.
 * - The GF3044 row 0/2 static values come from 0xA36890; the P3563 proxy
 *   values only fill the rec_* slots (0/0/1) and flag6B9 (0), as documented
 *   in docs/gf3044-drift-wasm-p3563-map.md. GF3044 row 1 is not statically
 *   initialized, so mode 1 remains a TS fallback until a live sample lands.
 * - flag6B9 has no TS tuning equivalent; it defaults to the P3563 capture
 *   value and can be overridden for native-state tests. The +0x640 slip
 *   force is a float carried through the kernel (decay on the surface-1
 *   drift/linger path, release refill 10*(speed/120)^2 from the 0xA2EC60
 *   input latch), maintained across substeps.
 * - The kernel stores corner draw as -|front+rear|*factor in the native
 *   frame; the TS body frame applies it as a positive forward force, so the
 *   adapter negates the kernel value.
 */
import {
  STATE_SIZE,
  readState,
  writeState,
} from "../../experiments/gf3044-core/layout.mjs";
import type { OriginalDriftState } from "./lateral-physics";
import {
  GF3044_SURFACE_RECORDS,
  gf3044RowComplete,
} from "./gf3044-surface-records";
import { GF3044_P3563_FLAG_6E5 } from "./gf3044-p3563-state";
import {
  recordLateralExecuted,
  recordLateralRequest,
  recordLateralStatusFallback,
  recordLateralUnsupported,
  type Gf3044Mode,
} from "./gf3044-wasm-stats";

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
  /** Native surface mode, 0/1/2. */
  surfaceMode: number;
  drift: OriginalDriftState;
  /**
   * Native +0xad0 remaining mini-boost eligibility time in seconds. The
   * kernel only distinguishes exact zero from a live window; the countdown
   * itself lives outside A39040 (0xA36180 in GF3044), so TS owns it.
   */
  miniBoostWindowSeconds?: number;
  /** Native +0x6b9 configuration byte; defaults to the P3563 capture value. */
  flag6B9?: number;
  /** Native +0x640 slip force for this substep; defaults to kernel history. */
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
  /** Native +0x5fc accumulator after this isolated kernel step. */
  acc: { x: number; y: number; z: number };
  drift: Pick<
    OriginalDriftState,
    | "inputActive"
    | "slipDetected"
    | "triggerActive"
    | "triggerTimer"
    | "lingerTimer"
    | "entryWasForward"
  >;
  /** Native +0xadc after A39040's low-speed clear / window-arm rewrite. */
  miniBoostLatch: number;
  /** Native +0xad0 after A39040 arm/clear, in seconds. */
  miniBoostWindowSeconds: number;
  /** Native +0xa9c after A39040's trigger-expiry / low-speed writes. */
  driftEvent: number;
}

/** Kernel-owned history fields without a TS equivalent. */
interface KernelHistory {
  driftEvent: number;
  driftCnt: number;
  driftCntRate: number;
  driftCntLimit: number;
  timePrevDrift: number;
  driftInputPrev: number;
  slipForce640: number;
  blendA30: number;
  blendA34: number;
  timerAc4: number;
}

const NEUTRAL_HISTORY: KernelHistory = {
  driftEvent: 0,
  driftCnt: 0,
  driftCntRate: 0,
  driftCntLimit: 0,
  timePrevDrift: 0,
  driftInputPrev: 0,
  /* +0x640 post-init value: the 0xA36890 surface reset zeroes the
     constructor seed (0x102acbc = 0.05) at spawn. */
  slipForce640: 0,
  blendA30: 0,
  blendA34: 0,
  timerAc4: 0,
};

export class Gf3044VehicleKernel {
  private history: KernelHistory = { ...NEUTRAL_HISTORY };

  constructor(private readonly module: Gf3044WasmModule) {}

  /** Clear the kernel-owned history (call with the drift-state resets). */
  reset(): void {
    this.history = { ...NEUTRAL_HISTORY };
  }

  /** True when the captured per-mode row is complete enough to execute. */
  supportsSurface(mode: number): boolean {
    const surfaceMode = mode | 0;
    return (
      surfaceMode >= 0 &&
      surfaceMode <= 2 &&
      gf3044RowComplete(surfaceMode, GF3044_SURFACE_RECORDS.b63c)
    );
  }

  /**
   * Drift event carried by the native kernel history before this substep.
   * The shadow needs this exact input to replay the same A39040 state.
   */
  nativeDriftEvent(): number {
    return this.history.driftEvent;
  }

  /**
   * Pack one substep, run the kernel and unpack the outputs. Returns null
   * when the surface mode is out of range or its record rows are not yet
   * captured (caller must fall back to lateral-physics.ts).
   */
  step(input: Gf3044KernelStepInput): Gf3044KernelStepResult | null {
    const surfaceMode = input.surfaceMode | 0;
    recordLateralRequest(surfaceMode);
    if (
      !this.supportsSurface(surfaceMode)
    ) {
      recordLateralUnsupported(surfaceMode);
      return null;
    }
    const drift = input.drift;
    const driftInput = drift.inputActive ? 1 : 0;
    /* P3563 corner-11 snapshots keep +0xb1c set through drift and linger
       (e.g. 103.726 s: input=0, linger=0.14, +0xb1c=1), so the native
       was_active_or_slip latch is still live on the release substep. TS only
       owns the automatic-slip byte; fold the active input/linger into the ABI
       slip field so A39040 can arm +0xad0. The field is cleared inside A39040
       before its release/arm tests. */
    const nativeSlipState =
      drift.slipDetected || drift.inputActive || drift.lingerTimer > 0;
    /* 0xA2EC60 release edge: surface-1 drift release refills the slip
       force from world speed when it has decayed to <= 0. */
    if (
      this.history.driftInputPrev !== 0 &&
      driftInput === 0 &&
      surfaceMode === 1 &&
      this.history.slipForce640 <= 0
    ) {
      const t = Math.fround(input.worldSpeed / 120);
      this.history.slipForce640 = Math.fround(Math.fround(10 * t) * t);
    }
    this.history.driftInputPrev = driftInput;

    const records = GF3044_SURFACE_RECORDS;
    const state: Record<string, number> = {
      steer_mag: Math.abs(input.steerTarget),
      steer_sign: input.steerTarget < 0 ? -1 : 1,
      max_steer_deg: input.maxSteerDeg,
      throttle: input.throttle,
      v_forward: input.forwardVelocity,
      v_lateral: input.lateralVelocity,
      yaw_rate: input.yawRate,
      speed_world: input.worldSpeed,
      slip_force_640: input.slipForce640 ?? this.history.slipForce640,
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
      drift_input: driftInput,
      linger: drift.lingerTimer,
      trigger: drift.triggerActive ? 1 : 0,
      trigger_timer: drift.triggerTimer,
      slip_state: nativeSlipState ? 1 : 0,
      surface_mode: surfaceMode,
      flag_6b9: input.flag6B9 ?? GF3044_P3563_FLAG_6E5,
      drift_event: this.history.driftEvent,
      miniboost_latch: drift.entryWasForward ? 1 : 0,
      miniboost_window: Math.max(0, input.miniBoostWindowSeconds ?? 0),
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
      blend_a30: this.history.blendA30,
      blend_a34: this.history.blendA34,
      c634: records.c634,
      c638: records.c638,
      b63c: records.b63c,
      timer_ac4: this.history.timerAc4,
      e00_phase: 0,
      acc5fc_x: 0,
      acc5fc_y: 0,
      acc5fc_z: 0,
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
      driftInputPrev: this.history.driftInputPrev,
      slipForce640: out.slip_force_640,
      blendA30: out.blend_a30,
      blendA34: out.blend_a34,
      timerAc4: out.timer_ac4,
    };
    if (status !== GF3044_KERNEL_OK) {
      recordLateralStatusFallback();
      return null;
    }
    recordLateralExecuted(surfaceMode as Gf3044Mode);

    return {
      lateral: {
        frontForce: out.front_force,
        rearForce: out.rear_force,
        rollTorque: out.roll_torque,
        /* Native frame sign flip: kernel corner_draw is negative drag. */
        cornerDrawForwardForce: -out.corner_draw,
        nextPreviousSteerAngleRad: out.steer_prev,
      },
      acc: {
        x: out.acc5fc_x,
        y: out.acc5fc_y,
        z: out.acc5fc_z,
      },
      drift: {
        inputActive: out.drift_input !== 0,
        slipDetected: out.slip_state !== 0,
        triggerActive: out.trigger !== 0,
        triggerTimer: out.trigger_timer,
        lingerTimer: out.linger,
        /* A39040 owns +0xadc: it clears the latch in the low-speed branch
           and rewrites it from v_forward when the 0.5 s window is armed. */
        entryWasForward: out.miniboost_latch !== 0,
      },
      miniBoostLatch: out.miniboost_latch,
      miniBoostWindowSeconds: out.miniboost_window,
      driftEvent: out.drift_event,
    };
  }
}

/** Sanity guard for layout/ABI drift (v1 + surface rows + gauge v2 fields). */
export function gf3044KernelStateSize(): number {
  return STATE_SIZE;
}
