/**
 * Original KartRider lateral tire response.
 *
 * This is a dependency-free port of the lateral path recovered from P3563
 * `FUN_00B53F80` and cross-checked against the 2004 demo reconstruction in
 * `KartriderDemoPhysics/src/kart_dynamics.c`.
 *
 * Inputs and outputs use the Web simulator's body frame:
 * forward is the chassis +Z direction and lateral is chassis +right.
 * Positive yaw rate therefore turns toward +right.
 */

export const ORIGINAL_LOW_SPEED = 5;
export const ORIGINAL_STEER_ACTIVE_SPEED = 0.5;
export const ORIGINAL_LEAN_SPEED = 10;
export const ORIGINAL_AUTO_SLIP_RATIO = 1.2;
export const ORIGINAL_AUTO_SLIP_SPEED = 15;
export const ORIGINAL_TIRE_GRAVITY = 9.8;

export type OriginalLateralMode = "grip" | "drift" | "trigger";

export const DRIFT_EXIT_HANDOFF_SECONDS = 0.4;
const CATCH_MIN_SLIP = 0.15;

export interface DriftExitSteering {
  acceptUntil: number;
  direction: number;
  steerWeight: number;
  catchWeight: number;
}

function smoothRange(value: number, low: number, high: number) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export function stepDriftExitSteering(
  exit: DriftExitSteering | null, now: number, mode: OriginalLateralMode,
  forward: number, lateral: number, steer: number,
): DriftExitSteering | null {
  if (!exit) return null;
  const correction = steer * lateral > 0 ? Math.sign(steer) : 0;
  if (exit.direction !== 0) {
    if (correction !== exit.direction ||
        (mode === "grip" && (exit.catchWeight === 0 ||
          Math.abs(lateral) <= Math.tan(CATCH_MIN_SLIP) * forward))) return null;
    return exit;
  }
  if (mode === "grip" || now >= exit.acceptUntil) return null;
  if (correction === 0) return exit;

  const elapsed = now - (exit.acceptUntil - DRIFT_EXIT_HANDOFF_SECONDS);
  const forwardShare = forward / Math.max(1e-6, Math.hypot(forward, lateral));
  // Match an intentional late correction to the severity at key-down. The
  // same held key cannot suddenly engage a new assist as the car rotates.
  const broadside = 1 - smoothRange(forwardShare, 0.19, 0.325);
  const timeWindow = smoothRange(elapsed, 0.085, 0.135) *
    (1 - smoothRange(elapsed, 0.32, DRIFT_EXIT_HANDOFF_SECONDS));
  const catchWeight = broadside * timeWindow;
  const steerWeight = Math.max(1 - smoothRange(elapsed, 0.06, 0.135), catchWeight);
  return steerWeight > 0 ? { ...exit, direction: correction, steerWeight, catchWeight } : null;
}

export function driftCatchWeight(exit: DriftExitSteering, slip: number) {
  return exit.catchWeight * smoothRange(Math.abs(slip), CATCH_MIN_SLIP, 0.65);
}

export interface OriginalLateralConfig {
  mass: number;
  maxSteerDegrees: number;
  steerConstraint: number;
  frontGripFactor: number;
  rearGripFactor: number;
  driftTriggerFactor: number;
  driftSlipFactor: number;
  cornerDrawFactor: number;
  driftLeanFactor: number;
  steerLeanFactor: number;
  /**
   * P3563 `B53F80` uses `rawSteer * MaxSteerAngle` for the trigger and
   * active-drift tire forces, while ordinary grip uses the speed-attenuated
   * `+0xAA4` angle. The 2004 demo uses the same split. `"filtered"` remains
   * available only for explicitly replaying a filtered-angle variant.
   */
  heldDriftSteer?: "filtered" | "maximum";
}

export interface OriginalLateralInput {
  forwardVelocity: number;
  lateralVelocity: number;
  /** GF3044 A3A019 uses world speed for the drift roll moment. */
  worldSpeed?: number;
  /** Chassis yaw rate in rad/s. */
  yawRate: number;
  /** -1..1 raw steering input. Positive turns toward chassis +right. */
  steeringInput: number;
  /** Accelerator input; enables the original steering-angle history clamp. */
  forwardInput?: number;
  previousSteerAngleRad?: number;
  reverseSteering?: boolean;
  /** AF4: manual drift input is still held. */
  driftInputActive?: boolean;
  driftRecovery?: number;
  mode: OriginalLateralMode;
}

export interface OriginalLateralOutput {
  speed: number;
  steerAngleRad: number;
  nextPreviousSteerAngleRad: number;
  frontSlip: number;
  rearSlip: number;
  frontForce: number;
  rearForce: number;
  /** Body-right force in N. */
  lateralForce: number;
  /** Positive body-right yaw torque; the original uses virtual half-track 0.5. */
  yawTorque: number;
  /** Positive body-right roll torque. */
  rollTorque: number;
  /** Positive body-forward force applied by the grip-only corner draw. */
  cornerDrawForwardForce: number;
}

export interface OriginalDriftState {
  /** AF4: manual drift key latch. */
  inputActive: boolean;
  /** +0xAFC state byte: automatic slip detection. */
  slipDetected: boolean;
  /** B08: trigger window. */
  triggerActive: boolean;
  entryWasForward: boolean;
  /** B0C: trigger countdown. */
  triggerTimer: number;
  /** +0xAF8: low-grip window after the trigger. */
  lingerTimer: number;
}

export function createOriginalDriftState(
  overrides: Partial<OriginalDriftState> = {},
): OriginalDriftState {
  return {
    inputActive: false,
    slipDetected: false,
    triggerActive: false,
    entryWasForward: false,
    triggerTimer: 0,
    lingerTimer: 0,
    ...overrides,
  };
}

/**
 * Original `kart_steer_angle_rad` at 0x0042fcde.
 * Speed attenuation is applied to the effective steering angle, while the
 * trigger force uses the unattenuated maximum angle.
 */
export function originalSteerAngleRad(
  config: Pick<OriginalLateralConfig, "maxSteerDegrees" | "steerConstraint">,
  forwardVelocity: number,
  steeringInput: number,
  reverseSteering = false,
) {
  const direction = reverseSteering ? -1 : 1;
  const maximum = config.maxSteerDegrees * Math.PI / 180;
  const attenuation = Math.exp(
    -Math.abs(forwardVelocity / config.steerConstraint),
  );
  return maximum * direction * steeringInput * attenuation;
}

/**
 * Lateral force/torque path from P3563 0xB53F80.
 *
 * The `<= 5 m/s` branch deliberately computes ordinary tire forces and
 * ignores the trigger/slip multipliers. The owner clears the drift state in
 * that branch before applying the result.
 */
export function computeOriginalLateralResponse(
  config: OriginalLateralConfig,
  input: OriginalLateralInput,
): OriginalLateralOutput {
  const speed = Math.hypot(input.forwardVelocity, input.lateralVelocity);
  const travelDirection = input.forwardVelocity <= 0 ? -1 : 1;
  const steeringDirection = input.reverseSteering ? -1 : 1;
  const maximumSteer =
    config.maxSteerDegrees * Math.PI / 180 *
    steeringDirection * input.steeringInput;
  const previousSteer = input.previousSteerAngleRad ?? 0;
  let steerAngle = originalSteerAngleRad(
    config,
    input.forwardVelocity,
    input.steeringInput,
    input.reverseSteering,
  );
  let nextPreviousSteerAngle = steerAngle;

  // The original rate limiter only blocks an increase in the same direction.
  if (
    (input.forwardInput ?? 0) !== 0 &&
    (
      (previousSteer > 0 && steerAngle > 0) ||
      (previousSteer < 0 && steerAngle < 0)
    ) &&
    Math.abs(previousSteer) < Math.abs(steerAngle)
  ) {
    steerAngle = previousSteer;
    nextPreviousSteerAngle = previousSteer;
  }

  const denominator = speed <= ORIGINAL_LOW_SPEED
    ? ORIGINAL_LOW_SPEED
    : speed;
  const recovery = input.forwardVelocity > 0 && maximumSteer * input.lateralVelocity > 0
    ? input.driftRecovery ?? 0
    : 0;
  const driftAngle =
    speed > ORIGINAL_LOW_SPEED &&
    input.mode === "drift" &&
    config.heldDriftSteer !== "filtered"
      ? input.driftInputActive ? maximumSteer : steerAngle + (maximumSteer - steerAngle) * recovery
      : steerAngle;
  const steerForSlip = speed >= ORIGINAL_STEER_ACTIVE_SPEED
    ? travelDirection * driftAngle
    : 0;
  const frontSlip =
    steerForSlip -
    input.lateralVelocity / denominator -
    (input.yawRate * 0.5) / denominator;
  const rearSlip =
    -input.lateralVelocity / denominator +
    (input.yawRate * 0.5) / denominator;

  const weight = ORIGINAL_TIRE_GRAVITY * config.mass;
  let frontForce: number;
  let rearForce: number;
  if (speed > ORIGINAL_LOW_SPEED && input.mode === "trigger") {
    // B545AF: the ignition window has no front-axle force.
    frontForce = 0;
    rearForce =
      maximumSteer *
      config.driftTriggerFactor *
      -weight *
      config.frontGripFactor;
  } else {
    frontForce = frontSlip * weight * config.frontGripFactor;
    rearForce = rearSlip * weight * config.rearGripFactor;
    if (speed > ORIGINAL_LOW_SPEED && input.mode === "drift") {
      frontForce *= config.driftSlipFactor;
      rearForce *= config.driftSlipFactor;
    }
  }

  const lateralForce = frontForce + rearForce;
  const yawTorque = 0.5 * frontForce - 0.5 * rearForce;
  const cornerDrawForwardForce =
    speed > ORIGINAL_LOW_SPEED && input.mode === "grip"
      ? Math.abs(lateralForce) * config.cornerDrawFactor
      : 0;
  let rollTorque = 0;
  if (speed > ORIGINAL_LOW_SPEED && input.mode === "drift") {
    const lowSpeedScale = (input.worldSpeed ?? speed) <= ORIGINAL_LEAN_SPEED
      ? 0.5
      : 1;
    rollTorque =
      -lateralForce * config.driftLeanFactor * lowSpeedScale;
  } else if (speed > ORIGINAL_LOW_SPEED && input.mode === "grip") {
    rollTorque = -lateralForce * config.steerLeanFactor;
  }

  return {
    speed,
    steerAngleRad: steerAngle,
    nextPreviousSteerAngleRad: nextPreviousSteerAngle,
    frontSlip,
    rearSlip,
    frontForce,
    rearForce,
    lateralForce,
    yawTorque,
    rollTorque,
    cornerDrawForwardForce,
  };
}

/**
 * Shift press/release entry at 0x00431a30.
 *
 * A press is accepted only after the linger window has fully expired. Releasing
 * clears AF4 but never clears the trigger window or its linger timer.
 */
export function setOriginalDriftInput(
  state: OriginalDriftState,
  pressed: boolean,
  forwardVelocity: number,
) {
  if (!pressed) {
    state.inputActive = false;
    return;
  }
  if (state.lingerTimer <= 0) {
    state.inputActive = true;
    state.triggerActive = true;
    state.entryWasForward = forwardVelocity > 0;
  }
}

/**
 * Trigger window at 0x0042fff0.
 *
 * On its first substep it seeds B0C=DriftTriggerTime and AF8=2*B0C. The linger
 * timer does not decrement while the trigger window is active.
 */
export function stepOriginalDriftTrigger(
  state: OriginalDriftState,
  driftTriggerTime: number,
  deltaSeconds: number,
) {
  if (!state.triggerActive) return;
  if (state.triggerTimer <= 0) {
    // Native state fields are 32-bit floats. Keep timer arithmetic in the same
    // precision so a 0.1 s / 5 ms fixture retains the original final tick.
    state.triggerTimer = Math.fround(driftTriggerTime);
    state.lingerTimer = Math.fround(state.triggerTimer * 2);
    return;
  }
  state.triggerTimer = Math.fround(
    state.triggerTimer - Math.fround(deltaSeconds),
  );
  if (state.triggerTimer <= 0) {
    state.triggerTimer = 0;
    state.triggerActive = false;
  }
}

/** Linger countdown at 0x00430244, called only outside the trigger window. */
export function stepOriginalDriftLinger(
  state: OriginalDriftState,
  deltaSeconds: number,
) {
  state.lingerTimer = Math.max(
    0,
    Math.fround(state.lingerTimer - Math.fround(deltaSeconds)),
  );
}

/**
 * Low-speed reset and the automatic-slip gate at 0x0042fef8 / 0xB544cb.
 *
 * P3563 raises the automatic-slip gate from the demo's >5 m/s to >15 m/s and
 * clears both timers with the flags at <=5 m/s.
 */
export function updateOriginalDriftSlip(
  state: OriginalDriftState,
  speed: number,
  forwardVelocity: number,
  lateralVelocity: number,
) {
  state.slipDetected = false;
  if (speed <= ORIGINAL_LOW_SPEED) {
    state.triggerActive = false;
    state.inputActive = false;
    state.slipDetected = false;
    state.entryWasForward = false;
    state.triggerTimer = 0;
    state.lingerTimer = 0;
    return;
  }
  if (!state.inputActive && !state.triggerActive) {
    state.slipDetected =
      speed > ORIGINAL_AUTO_SLIP_SPEED &&
      Math.abs(lateralVelocity) >
        Math.abs(forwardVelocity) * ORIGINAL_AUTO_SLIP_RATIO;
  }
}

/** Resolve the force mode from the recovered state flags. */
export function originalLateralMode(
  state: OriginalDriftState,
): OriginalLateralMode {
  if (state.triggerActive) return "trigger";
  if (
    state.inputActive ||
    state.slipDetected ||
    state.lingerTimer > 0
  ) {
    return "drift";
  }
  return "grip";
}
