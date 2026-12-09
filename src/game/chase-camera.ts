import type { VehicleState } from "./vehicle";

export interface RouteGradeSample {
  grade: number;
  forwardX: number;
  forwardZ: number;
}

export interface ChaseCameraPose {
  positionX: number;
  positionY: number;
  positionZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  fov: number;
  yaw: number;
  /** View-axis roll in radians, applied after lookAt via rotateZ. Positive
   *  banks the camera counter-clockwise on screen (horizon right edge lower),
   *  leaning into a leftward slide. */
  roll: number;
  rideHeight: number;
  grade: number;
}

function clamp(value: number, min: number, max: number) {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(x: number, min: number, max: number) {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

function damp(current: number, target: number, lambda: number, dt: number) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function normalizeAngle(value: number) {
  let angle = value % (Math.PI * 2);
  if (angle > Math.PI) angle -= Math.PI * 2;
  if (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

/**
 * Exact step for a critically damped spring (zeta = 1).
 * C1-continuous across step discontinuities in `target` with zero overshoot,
 * so uneven road seams do not cause a frame-1 vertical camera jolt.
 */
class CriticallyDampedScalar {
  value = 0;
  velocity = 0;

  reset(value: number) {
    this.value = value;
    this.velocity = 0;
  }

  step(target: number, omega: number, dt: number) {
    if (dt <= 0) return this.value;
    const delta = this.value - target;
    const temp = this.velocity + omega * delta;
    const decay = Math.exp(-omega * dt);
    this.value = target + (delta + temp * dt) * decay;
    this.velocity = (this.velocity - omega * temp * dt) * decay;
    return this.value;
  }
}

export type FloorHeightProbe = (x: number, referenceY: number, z: number) => number | null;

/**
 * Third-person race chase camera.
 *
 * Smooths vertical ride height, road grade, and floor-clearance lift so uneven
 * polygon seams never jerk the forward sightline when the kart stays grounded,
 * while giving drifts a readable slip angle and slight apex lead.
 */
export class ChaseCamera {
  /** Drift roll bank: radians of roll per radian of effective slip. */
  private static readonly DRIFT_ROLL_GAIN = 0.058;
  private static readonly MAX_DRIFT_ROLL = 5.6 * (Math.PI / 180);
  /** Drift pitch response: radians of extra downward pitch per radian of slip. */
  private static readonly DRIFT_PITCH_GAIN = 0.026;
  private static readonly MAX_DRIFT_PITCH = 2.6 * (Math.PI / 180);
  /** Steep-descent sightline: ramp the look target's downward-grade
   *  contribution down to 10% on big downhills so the horizon keeps readable
   *  height. The camera body still rides the road plane behind the kart. */
  private static readonly DESCENT_FOLLOW = 0.9;
  private static readonly DESCENT_RAMP_MIN = 0.05;
  private static readonly DESCENT_RAMP_MAX = 0.25;

  private yaw = 0;
  private fov = 60;
  private lookShift = 0;
  private floorLift = 0;
  private boostPull = 0;
  private readonly rideHeight = new CriticallyDampedScalar();
  private readonly grade = new CriticallyDampedScalar();
  private readonly driftRoll = new CriticallyDampedScalar();
  private readonly driftPitch = new CriticallyDampedScalar();

  reset(yaw: number, rideHeight: number, grade = 0) {
    this.yaw = normalizeAngle(yaw);
    this.fov = 60;
    this.lookShift = 0;
    this.floorLift = 0;
    this.boostPull = 0;
    this.rideHeight.reset(rideHeight);
    this.grade.reset(grade);
    this.driftRoll.reset(0);
    this.driftPitch.reset(0);
  }

  step(
    delta: number,
    state: VehicleState,
    routeGrade: RouteGradeSample,
    probeFloor?: FloorHeightProbe | null,
    snap = false,
  ): ChaseCameraPose {
    const speed = Math.hypot(state.speed, state.lateralSpeed);
    const grounded = state.suspension?.grounded !== false;
    // Track actual travel direction from planar speed rather than forward speed
    // so 80°–100° hairpin drifts do not collapse speedBlend and whip the camera.
    const rawSlip = speed > 0.25 ? Math.atan2(state.lateralSpeed, state.speed) : 0;
    const motionBlend = smoothstep(speed, 1, 6);
    // Keep camera behind the kart only when genuinely reversing (|slip| near PI).
    const reverseFade = 1 - smoothstep(Math.abs(rawSlip), 1.9, 2.5);
    const slipBlend = motionBlend * reverseFade;
    const effectiveSlip = clamp(rawSlip, -1.75, 1.75);
    const noseLead = state.drifting
      ? clamp(-effectiveSlip, -1.4, 1.4) * 0.12 * slipBlend
      : 0;
    const travelYaw = state.yaw + effectiveSlip * slipBlend + noseLead;

    if (snap) {
      this.yaw = normalizeAngle(travelYaw);
    } else {
      const yawRate = state.drifting ? 5.5 : 7.0;
      const yawError = normalizeAngle(travelYaw - this.yaw);
      this.yaw = normalizeAngle(this.yaw + yawError * (1 - Math.exp(-yawRate * delta)));
    }

    const targetLookShift = state.drifting
      ? clamp(-effectiveSlip, -1.0, 1.0) * 0.4 * slipBlend
      : 0;
    this.lookShift = snap ? targetLookShift : damp(this.lookShift, targetLookShift, 5.5, delta);

    // Drift camera dynamics: bank the view into the slide and let the sightline
    // dip slightly during deep slip, both returning to neutral after release.
    // Grip driving keeps both at zero. Critically damped springs (zeta = 1)
    // guarantee no overshoot and bounded frame-to-frame motion.
    const driftRollTarget = state.drifting
      ? clamp(
          ChaseCamera.DRIFT_ROLL_GAIN * effectiveSlip * slipBlend,
          -ChaseCamera.MAX_DRIFT_ROLL,
          ChaseCamera.MAX_DRIFT_ROLL,
        )
      : 0;
    const driftPitchTarget = state.drifting
      ? clamp(
          -ChaseCamera.DRIFT_PITCH_GAIN * Math.abs(effectiveSlip) * slipBlend,
          -ChaseCamera.MAX_DRIFT_PITCH,
          0,
        )
      : 0;
    const roll = snap
      ? driftRollTarget
      : this.driftRoll.step(driftRollTarget, 9, delta);
    const driftPitch = snap
      ? driftPitchTarget
      : this.driftPitch.step(driftPitchTarget, 7, delta);

    const mini = state.boostKind === "drift";
    const pulse = mini ? 0.32 : state.boostKind === "start" ? 0.45 : 0;
    const targetPull = state.boostKind === "nitro" ? 1 : pulse * smoothstep(state.boostRemaining, 0, 0.14);
    const pullRate = mini ? 10 : targetPull > this.boostPull ? 4.6 : 3.4;
    this.boostPull = snap ? targetPull : damp(this.boostPull, targetPull, pullRate, delta);

    // Keep the grid pose at low speed. At race pace frame the rear wheels
    // against the road, then pull back during nitro without losing the horizon.
    const pace = smoothstep(speed, 6, 200 / 3.6);
    const distance = 6.6 - 0.55 * pace + 1.65 * this.boostPull;
    const height = 2.8 + 0.34 * pace + 0.4 * this.boostPull;
    const lookAhead = 5.4 - 0.6 * pace;
    const lookHeight = 0.55 - 0.47 * pace - 0.28 * this.boostPull;
    const targetFov = 60 + 2.6 * pace + 6 * this.boostPull;
    this.fov = snap ? targetFov : damp(this.fov, targetFov, mini ? 9 : 6, delta);

    const targetGrade = grounded ? routeGrade.grade : 0;
    if (snap) {
      this.rideHeight.reset(state.y);
      this.grade.reset(targetGrade);
    } else {
      const heightGap = Math.abs(state.y - this.rideHeight.value);
      const heightOmega = grounded
        ? 10 + Math.min(6, Math.max(0, heightGap - 0.35) * 10)
        : 14;
      this.rideHeight.step(state.y, heightOmega, delta);
      this.grade.step(targetGrade, grounded ? 6.5 : 4.0, delta);
    }

    // A fast descent can put the filtered height several metres above the
    // rear axle. Limit that lag smoothly while retaining the spring on seams.
    const maxRideLag = 0.75;
    const anchorY = state.y + maxRideLag * Math.tanh((this.rideHeight.value - state.y) / maxRideLag);
    const grade = this.grade.value;
    const offsetX = -Math.sin(this.yaw) * distance;
    const offsetZ = -Math.cos(this.yaw) * distance;
    const aheadX = Math.sin(this.yaw) * lookAhead + Math.cos(this.yaw) * this.lookShift;
    const aheadZ = Math.cos(this.yaw) * lookAhead - Math.sin(this.yaw) * this.lookShift;

    const positionX = state.x + offsetX;
    const positionZ = state.z + offsetZ;
    const baseCameraY =
      anchorY + height + grade * (offsetX * routeGrade.forwardX + offsetZ * routeGrade.forwardZ);

    const cameraFloor = probeFloor?.(positionX, anchorY, positionZ) ?? null;
    const desiredLift = cameraFloor != null ? Math.max(0, cameraFloor + 0.45 - baseCameraY) : 0;
    if (snap) {
      this.floorLift = desiredLift;
    } else {
      const liftRate = desiredLift > this.floorLift ? 22 : 6;
      this.floorLift = damp(this.floorLift, desiredLift, liftRate, delta);
      if (cameraFloor != null) {
        const minSafeLift = Math.max(0, cameraFloor + 0.22 - baseCameraY);
        if (this.floorLift < minSafeLift) this.floorLift = minSafeLift;
      }
    }

    const positionY = baseCameraY + this.floorLift;
    const targetX = state.x + aheadX;
    const targetZ = state.z + aheadZ;
    // On steep descents the look target follows only part of the downward
    // grade so the horizon keeps readable height; the camera body itself still
    // rides the road plane behind the kart.
    const descent = Math.max(0, -grade);
    const descentGradeFollow =
      grade * (1 - ChaseCamera.DESCENT_FOLLOW *
        smoothstep(descent, ChaseCamera.DESCENT_RAMP_MIN, ChaseCamera.DESCENT_RAMP_MAX));
    const targetHorizontal =
      Math.hypot(targetX - positionX, targetZ - positionZ);
    const targetY =
      anchorY +
      lookHeight +
      descentGradeFollow * (aheadX * routeGrade.forwardX + aheadZ * routeGrade.forwardZ) +
      this.floorLift * 0.35 +
      Math.tan(driftPitch) * targetHorizontal;

    return {
      positionX,
      positionY,
      positionZ,
      targetX,
      targetY,
      targetZ,
      fov: this.fov,
      yaw: this.yaw,
      roll,
      rideHeight: anchorY,
      grade,
    };
  }
}
