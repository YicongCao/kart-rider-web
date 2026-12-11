/**
 * GF3044 0xA387C0 longitudinal (traction/brake/coast/reverse) WASM kernel
 * adapter (P2 wiring).
 *
 * Like gf3044-wasm-kernel.ts this module is free of Vite `?url` / fetch
 * imports so it runs in Node tests and the browser alike; the browser
 * loader in gf3044-wasm-browser.ts installs the compiled module from
 * experiments/gf3044-drivetrain/gf3044-drivetrain.wasm.
 *
 * Field mapping (evidence in docs/gf3044-drift-wasm-state-map.md and
 * experiments/gf3044-drivetrain/native-oracle/):
 * - tangent = cross(+0xa38 right axis, +0x9c8 ground normal) — same formula
 *   as the existing TS `traction` vector.
 * - c0 (+0xc0) <- world linear velocity; b0c (+0xb0c) <- grounded flag.
 *   Native projections: +0xa5c = dot(c0, a50), +0xa70 = |c0|,
 *   +0xa6c = dot(c0, a44) (vertical speed).
 * - a44 (+0xa44) <- chassis up axis. Native orientation-column writers
 *   0xA37356..0xA37380 and 0xA36B21..0xA36B4E copy column 2 of +0x9c via
 *   0x660500; Unicorn execution of 0xA37240 confirmed the pose/velocity
 *   split. Feeding raw world velocity here reproduced the 43 kN brake spike.
 * - coef_6f4 / coef_6f8 <- gripBrake / slipBrake (the native 0.8 alignment
 *   threshold matches GF3044_BRAKE_ALIGNMENT; inferred).
 * - g_6bc*g_b44 folds the TS drive force (forwardAccel * accelMultiplier *
 *   boostMultiplier) and g_6c8*g_b44 folds the TS brake force
 *   (backwardAccel * accelMultiplier) at the ABI boundary (g_b44 = 1).
 *   The native per-component values are oracle must-samples.
 * - timer_a00 (+0xa00) <- reverseReadySeconds (P2-C: exact threshold match).
 * - The native phase/mode ladder (st_1a8 etc.) has no TS equivalent: the
 *   adapter only supports normal driving (all phase gates 0); any drift /
 *   slip / boost phase returns null and the caller falls back to TS.
 * - Braking below 0.5 m/s stays on the verified TS path: the native
 *   low-speed branch zeroes +0xc0 and this adapter does not write +0xc0 back.
 * - Unsupported surface mode returns null (P1 convention, surface 0 only).
 */
import {
  STATE_SIZE,
  writeState,
  readState,
  withVectors,
} from "../../experiments/gf3044-drivetrain/layout.mjs";
import {
  recordDrivetrainExecuted,
  recordDrivetrainRequest,
  recordDrivetrainStatusFallback,
  recordDrivetrainUnsupported,
} from "./gf3044-wasm-stats";

export const GF3044_DRIVETRAIN_OK = 0;
export const GF3044_DRIVETRAIN_UNSUPPORTED = -1;
/** Native low-speed brake branch (v_forward < 0.5) stays on the TS path. */
export const GF3044_BRAKE_MIN_FORWARD_SPEED = 0.5;

export interface Gf3044DrivetrainModule {
  /** DataView over the exported linear memory. */
  memory: DataView;
  /** gf3044A387C0Drivetrain(ptr) -> status. */
  run: (ptr: number) => number;
}

let sharedDrivetrain: Gf3044DrivetrainModule | null = null;

/** Install/replace the shared drivetrain module (browser loader or tests). */
export function setSharedGf3044Drivetrain(
  module: Gf3044DrivetrainModule | null,
): void {
  sharedDrivetrain = module;
}

/** Shared drivetrain module, or null when not loaded yet. */
export function getSharedGf3044Drivetrain(): Gf3044DrivetrainModule | null {
  return sharedDrivetrain;
}

export interface Gf3044DrivetrainStepInput {
  dt: number;
  throttle: number;
  brake: number;
  forwardVelocity: number;
  lateralVelocity: number;
  /** World speed (native +0xa70). */
  worldSpeed: number;
  mass: number;
  /** Surface/track acceleration multiplier folded into drive/brake. */
  accelerationMultiplier: number;
  /** Drive force N (forwardAccel) folded into g_6bc. */
  driveForceN: number;
  /** Brake force N (backwardAccel) folded into g_6c8. */
  brakeForceN: number;
  gripBrake: number;
  slipBrake: number;
  /** Body right axis (native +0xa38, cross operand A). */
  right: { x: number; y: number; z: number };
  /** Ground normal (native +0x9c8 cross operand B). */
  normal: { x: number; y: number; z: number };
  /** Body forward direction (native +0xa50). */
  forwardDir: { x: number; y: number; z: number };
  /** Chassis up axis (native +0xa44, orientation column 2). */
  up: { x: number; y: number; z: number };
  /** World linear velocity (native +0xc0). */
  velocity: { x: number; y: number; z: number };
  grounded: boolean;
  /** Native +0xa00 timer; returned value is written back. */
  reverseReadySeconds: number;
  driftInputActive: boolean;
  slipDetected: boolean;
  /** Native phase gates the adapter can model (all false in production). */
  boostActive: boolean;
  boostMultiplier: number;
}

export interface Gf3044DrivetrainResult {
  supported: boolean;
  /** World-frame force delta added by the kernel (N). */
  force: { x: number; y: number; z: number };
  reverseReadySeconds: number;
}

/**
 * Run one drivetrain substep. Returns null for unsupported states
 * (drift/slip/boost phases, airborne); the caller falls back to TS.
 */
export function stepGf3044Drivetrain(
  module: Gf3044DrivetrainModule,
  input: Gf3044DrivetrainStepInput,
): Gf3044DrivetrainResult | null {
  recordDrivetrainRequest();
  const blockedBy = !input.grounded ? "airborne" :
    input.driftInputActive ? "driftInputActive" :
    input.slipDetected ? "slipDetected" :
    input.boostActive ? "boostActive" : null;
  if (blockedBy) {
    recordDrivetrainUnsupported(blockedBy);
    return null;
  }
  const braking = input.throttle <= 0 && input.brake > 0;
  if (braking && input.forwardVelocity < GF3044_BRAKE_MIN_FORWARD_SPEED) {
    recordDrivetrainUnsupported("lowSpeedBrake");
    return null;
  }
  const drive = input.driveForceN * input.accelerationMultiplier;
  const brake = input.brakeForceN * input.accelerationMultiplier;
  const state = withVectors({
    dt: input.dt,
    throttle: input.throttle,
    brake: input.brake,
    v_forward: input.forwardVelocity,
    v_lateral: input.lateralVelocity,
    speed_world: input.worldSpeed,
    mass: input.mass,
    v_144: 0,
    b0c: 1,
    coef_6f4: input.gripBrake,
    coef_6f8: input.slipBrake,
    timer_a00: input.reverseReadySeconds,
    vec_a38: [input.right.x, input.right.y, input.right.z],
    vec_c9c8: [input.normal.x, input.normal.y, input.normal.z],
    vec_a50: [input.forwardDir.x, input.forwardDir.y, input.forwardDir.z],
    vec_a44: [input.up.x, input.up.y, input.up.z],
    vec_c0: [input.velocity.x, input.velocity.y, input.velocity.z],
    acc_5fc: [0, 0, 0],
    g_6bc: drive,
    g_b44: 1,
    /* GF3044 limit-speed fixtures. The P3563 counterparts of +0x80c/+0x818
       are unresolved; keep the GF3044 static values instead of guessing. */
    g_80c: 30,
    g_818: 0,
    g_7dc: 0,
    g_7e8: 0,
    g_670: 0,
    g_658: input.boostMultiplier,
    g_880: 0,
    g_8bc: 0,
    g_920: 0,
    g_720: 0,
    g_6c8: brake,
    st_1c0: 0,
    st_580: 0,
    st_1a8: 0,
    st_938: 0,
    st_e00: 0,
    st_a7c: 0,
    /* GF3044 +0x614 selector byte; no confirmed P3563 counterpart yet. */
    b_614: 0,
    b_6b8: 0,
    b_5a4: 0,
    b_1c: 0,
    a74: 0,
    e70: 0,
    x64_mode: 0,
  });
  writeState(module.memory, state);
  const status = module.run(0);
  if (status !== GF3044_DRIVETRAIN_OK) {
    recordDrivetrainStatusFallback();
    return null;
  }
  const out = readState(module.memory);
  recordDrivetrainExecuted();
  return {
    supported: true,
    force: { x: out.acc_x, y: out.acc_y, z: out.acc_z },
    reverseReadySeconds: out.timer_a00,
  };
}

/** State size sanity check for tests. */
export const GF3044_DRIVETRAIN_STATE_SIZE = STATE_SIZE;
