import type { VehicleState } from "./vehicle";
import {
  Gf3044CameraKernel,
  getSharedGf3044Camera,
  type Gf3044CameraVec3,
  type Gf3044CameraStepResult,
  type Gf3044WasmCameraModule,
} from "./gf3044-wasm-camera";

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
  /** Presentation vertical FOV consumed by Three. */
  fov: number;
  /** Native GF3044 out_fov exactly as 0xA6CC20 writes it. Diagnostic only;
   *  absent on the TS fallback path. */
  nativeFov?: number;
  yaw: number;
  /** View-axis roll in radians, applied after lookAt via rotateZ. Positive
   *  banks the camera counter-clockwise on screen (horizon right edge lower),
   *  leaning into a leftward slide. */
  roll: number;
  rideHeight: number;
  grade: number;
  /** Full camera basis when the GF3044 WASM update owns the pose. Three's
   *  camera local -Z is `forward`; right/up/forward are already mapped into
   *  the web Y-up frame. */
  orientation?: {
    rightX: number;
    rightY: number;
    rightZ: number;
    upX: number;
    upY: number;
    upZ: number;
    forwardX: number;
    forwardY: number;
    forwardZ: number;
  };
}

/**
 * Playtest framing calibration. The 0xA6CC20 values 75/110 are not yet tied to
 * a verified projection call, but interpreting them as horizontal fields at
 * the 4:3 960x720 reference matches the GF3044 capture: 75 becomes a 59.84°
 * vertical FOV, which puts the kart+driver near 30% of screen height instead
 * of the 21% produced by feeding 75 straight into Three. Keeping this vertical
 * FOV on wider viewports is a hor+ presentation: the kart and horizon stay put
 * while extra track appears at the sides. This is presentation-only, marked
 * inferred in docs/gf3044-camera-framing.md, and does not alter the pose math.
 */
export const GF3044_REFERENCE_ASPECT = 4 / 3;

export function gf3044PresentationFov(nativeHorizontalFovDeg: number): number {
  const halfHorizontal = (nativeHorizontalFovDeg * Math.PI) / 360;
  return (
    (Math.atan(
      Math.tan(halfHorizontal) / GF3044_REFERENCE_ASPECT,
    ) *
      360) /
    Math.PI
  );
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
  private wasmCameraEnabled = false;
  private wasmCameraModule: Gf3044WasmCameraModule | null = null;
  private wasmCameraKernel: Gf3044CameraKernel | null = null;
  private wasmCameraReset = true;
  private wasmCameraPathValue: "ts" | "ts-fallback" | "wasm" = "ts";
  readonly wasmCameraVersion = "gf3044-static-a6cc20";

  /**
   * Opt-in GF3044 ChaseCameraman WASM path. Off by default.
   */
  setWasmCamera(enabled: boolean) {
    this.wasmCameraEnabled = enabled;
    if (!enabled) {
      this.wasmCameraModule = null;
      this.wasmCameraKernel = null;
      this.wasmCameraPathValue = "ts";
    } else {
      this.wasmCameraPathValue = "ts-fallback";
    }
    this.wasmCameraReset = true;
  }

  get wasmCameraActive(): boolean {
    return this.wasmCameraPathValue === "wasm";
  }

  get wasmCameraPath(): "ts" | "ts-fallback" | "wasm" {
    return this.wasmCameraPathValue;
  }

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
    this.wasmCameraReset = true;
    this.wasmCameraKernel?.reset();
  }

  step(
    delta: number,
    state: VehicleState,
    routeGrade: RouteGradeSample,
    probeFloor?: FloorHeightProbe | null,
    snap = false,
  ): ChaseCameraPose {
    this.wasmCameraPathValue = this.wasmCameraEnabled ? "ts-fallback" : "ts";
    if (this.wasmCameraEnabled) {
      const module = getSharedGf3044Camera();
      if (module) {
        if (this.wasmCameraModule !== module) {
          try {
            this.wasmCameraKernel = new Gf3044CameraKernel(module);
            this.wasmCameraModule = module;
            this.wasmCameraReset = true;
          } catch {
            this.wasmCameraKernel = null;
            this.wasmCameraModule = null;
          }
        }
        if (this.wasmCameraKernel) {
          const basis = buildOriginalKartBasis(state, routeGrade);
          const back = {
            x: -basis.forward.x,
            y: -basis.forward.y,
            z: -basis.forward.z,
          };
          const targetBasis = [
            basis.right.x, back.x, basis.up.x,
            basis.right.y, back.y, basis.up.y,
            basis.right.z, back.z, basis.up.z,
          ];
          const worldSpeed = Number.isFinite(state.worldSpeed)
            ? state.worldSpeed
            : Math.hypot(state.speed, state.lateralSpeed);
          const velocity = state.velocity;
          const targetVelocity = velocity &&
            Number.isFinite(velocity.x) && Number.isFinite(velocity.y) && Number.isFinite(velocity.z)
            ? { x: velocity.x, y: -velocity.z, z: velocity.y }
            : {
                x: basis.forward.x * worldSpeed,
                y: basis.forward.y * worldSpeed,
                z: basis.forward.z * worldSpeed,
              };
          const reset = snap || this.wasmCameraReset;
          const timeNowMs = Math.max(
            0,
            (Number.isFinite(state.time) ? state.time : 0) * 1000,
          );
          let wasmPose: Gf3044CameraStepResult | null = null;
          try {
            wasmPose = this.wasmCameraKernel.step({
              targetPosition: {
                x: state.x,
                y: -state.z,
                z: state.y,
              },
              targetBasis,
              targetVelocity,
              // target+0x218 is a 3-component kart/camera scale, not a
              // vertical speed. P3563 proxy snapshots hold (1,1,1); the GF3044
              // same-frame value still needs P3-A evidence.
              targetScale: 1,
              dtScalar: 0,
              wideFovA: state.boosting,
              wideFovB: false,
              wideFovC: false,
              timeNowMs,
              reset,
            });
          } catch {
            wasmPose = null;
          }
          if (wasmPose) {
            this.wasmCameraReset = false;
            this.wasmCameraPathValue = "wasm";
            return wasmCameraPose(wasmPose, state, routeGrade);
          }
        }
      }
    }

    const forward = state.cameraTravel?.forward ?? state.speed;
    const lateral = state.cameraTravel?.lateral ?? state.lateralSpeed;
    const speed = Math.hypot(forward, lateral);
    const grounded = state.suspension?.grounded !== false;
    const driftPose = state.drifting || state.driftPose === true;
    // Track actual travel direction from planar speed rather than forward speed
    // so 80°–100° hairpin drifts do not collapse speedBlend and whip the camera.
    const rawSlip = speed > 0.25 ? Math.atan2(lateral, forward) : 0;
    const motionBlend = smoothstep(speed, 1, 6);
    // Keep camera behind the kart only when genuinely reversing (|slip| near PI).
    const reverseFade = 1 - smoothstep(Math.abs(rawSlip), 1.9, 2.5);
    const slipBlend = motionBlend * reverseFade;
    const effectiveSlip = clamp(rawSlip, -1.75, 1.75);
    const noseLead = driftPose
      ? clamp(-effectiveSlip, -1.4, 1.4) * 0.12 * slipBlend
      : 0;
    const travelYaw = state.yaw + effectiveSlip * slipBlend + noseLead;

    if (snap) {
      this.yaw = normalizeAngle(travelYaw);
    } else {
      const yawRate = driftPose ? 5.5 : 7.0;
      const yawError = normalizeAngle(travelYaw - this.yaw);
      this.yaw = normalizeAngle(this.yaw + yawError * (1 - Math.exp(-yawRate * delta)));
    }

    const targetLookShift = driftPose
      ? clamp(-effectiveSlip, -1.0, 1.0) * 0.4 * slipBlend
      : 0;
    this.lookShift = snap ? targetLookShift : damp(this.lookShift, targetLookShift, 5.5, delta);

    // Drift camera dynamics: bank the view into the slide and let the sightline
    // dip slightly during deep slip, both returning to neutral after release.
    // Grip driving keeps both at zero. Critically damped springs (zeta = 1)
    // guarantee no overshoot and bounded frame-to-frame motion.
    const driftRollTarget = driftPose
      ? clamp(
          ChaseCamera.DRIFT_ROLL_GAIN * effectiveSlip * slipBlend,
          -ChaseCamera.MAX_DRIFT_ROLL,
          ChaseCamera.MAX_DRIFT_ROLL,
        )
      : 0;
    const driftPitchTarget = driftPose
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

function clampUnit(value: number) {
  return value < -1 ? -1 : value > 1 ? 1 : value;
}

function normalizeOriginal(v: Gf3044CameraVec3): Gf3044CameraVec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  if (!(length > 1e-9)) return { x: 1, y: 0, z: 0 };
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

function crossOriginal(
  a: Gf3044CameraVec3,
  b: Gf3044CameraVec3,
): Gf3044CameraVec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function rotateAroundAxis(
  v: Gf3044CameraVec3,
  axis: Gf3044CameraVec3,
  angle: number,
): Gf3044CameraVec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const cross = crossOriginal(axis, v);
  const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  return {
    x: v.x * c + cross.x * s + axis.x * dot * (1 - c),
    y: v.y * c + cross.y * s + axis.y * dot * (1 - c),
    z: v.z * c + cross.z * s + axis.z * dot * (1 - c),
  };
}

/**
 * Feed the original camera the rendered kart basis in the original Z-up frame.
 * Web yaw is +Y; the original yaw axis is +Z. With the suspension model
 * present, KartView keeps the body root flat and applies the measured ground
 * pitch/roll on the model; without it, the route normal tilts the root. The
 * visual drift bank is part of the kart orientation the camera follows, not a
 * camera parameter fit.
 */
function buildOriginalKartBasis(
  state: VehicleState,
  routeGrade: RouteGradeSample,
): {
  right: Gf3044CameraVec3;
  forward: Gf3044CameraVec3;
  up: Gf3044CameraVec3;
} {
  const driftPose = state.drifting || state.driftPose === true;
  const recoveryTravel = driftPose ? undefined : state.cameraTravel;
  let yaw = state.yaw;
  if (recoveryTravel && recoveryTravel.forward > 0) {
    const speed = Math.hypot(recoveryTravel.forward, recoveryTravel.lateral);
    const slip = Math.atan2(recoveryTravel.lateral, recoveryTravel.forward);
    yaw += slip * smoothstep(speed, 1, 6);
  }
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  let right: Gf3044CameraVec3 = { x: cosYaw, y: sinYaw, z: 0 };
  let forward: Gf3044CameraVec3 = { x: sinYaw, y: -cosYaw, z: 0 };
  let up: Gf3044CameraVec3 = { x: 0, y: 0, z: 1 };

  // KartView keeps the body root flat whenever the suspension model exists
  // and applies the measured ground pitch/roll on the model instead. Only the
  // no-suspension fallback uses the route normal directly.
  const grounded = state.suspension?.grounded !== false;
  if (!state.suspension && grounded) {
    const routeForwardLength = Math.hypot(
      routeGrade.forwardX,
      routeGrade.forwardZ,
    );
    const routeDot = routeForwardLength > 1e-9
      ? (routeGrade.forwardX / routeForwardLength) * sinYaw +
        (routeGrade.forwardZ / routeForwardLength) * cosYaw
      : 0;
    const slope = Math.asin(clampUnit(-routeGrade.grade * routeDot));
    if (Math.abs(slope) > 1e-6) {
      forward = rotateAroundAxis(forward, right, slope);
      up = rotateAroundAxis(up, right, slope);
    }
  }

  const suspensionPitch = -(state.suspension?.pitch ?? 0);
  if (Math.abs(suspensionPitch) > 1e-6) {
    forward = rotateAroundAxis(forward, right, suspensionPitch);
    up = rotateAroundAxis(up, right, suspensionPitch);
  }

  const maxDriftBank = recoveryTravel ? Math.PI / 180 : 0.11;
  const visualDriftBank = state.suspension?.grounded === false && !driftPose
    ? 0
    : clamp(-(state.cameraTravel?.lateral ?? state.lateralSpeed) * 0.009, -maxDriftBank, maxDriftBank);
  const roll = (state.suspension?.roll ?? 0) + visualDriftBank;
  if (Math.abs(roll) > 1e-6) {
    right = rotateAroundAxis(right, forward, roll);
    up = rotateAroundAxis(up, forward, roll);
  }

  right = normalizeOriginal(crossOriginal(up, forward));
  up = normalizeOriginal(crossOriginal(forward, right));
  forward = normalizeOriginal(forward);
  return { right, forward, up };
}

function mapOriginalVector(v: Gf3044CameraVec3): Gf3044CameraVec3 {
  return { x: v.x, y: v.z, z: -v.y };
}

export function wasmCameraPose(
  pose: Pick<Gf3044CameraStepResult, "position" | "rotation" | "fovDeg">,
  state: VehicleState,
  routeGrade: RouteGradeSample,
): ChaseCameraPose {
  const position = mapOriginalVector(pose.position);
  const m = pose.rotation;
  const originalRight = mapOriginalVector({
    x: m[0],
    y: m[3],
    z: m[6],
  });
  const originalBack = mapOriginalVector({
    x: m[1],
    y: m[4],
    z: m[7],
  });
  const up = mapOriginalVector({
    x: m[2],
    y: m[5],
    z: m[8],
  });
  const forward = {
    x: -originalBack.x,
    y: -originalBack.y,
    z: -originalBack.z,
  };
  // The original camera basis is a D3D left-handed view frame. Three's camera
  // is right-handed, so flip its X axis; otherwise makeBasis yields a
  // reflection and setFromRotationMatrix cannot represent it without mirroring
  // the image. Column 1 is the native camera back (+Z in Three), column 2 is
  // up.
  const right = {
    x: -originalRight.x,
    y: -originalRight.y,
    z: -originalRight.z,
  };
  const lookAhead = 10;
  const yaw = Math.atan2(forward.x, forward.z);
  const roll = Math.asin(clampUnit(right.y));
  return {
    positionX: position.x,
    positionY: position.y,
    positionZ: position.z,
    targetX: position.x + forward.x * lookAhead,
    targetY: position.y + forward.y * lookAhead,
    targetZ: position.z + forward.z * lookAhead,
    fov: gf3044PresentationFov(pose.fovDeg),
    nativeFov: pose.fovDeg,
    yaw,
    roll,
    rideHeight: state.y,
    grade: routeGrade.grade,
    orientation: {
      rightX: right.x,
      rightY: right.y,
      rightZ: right.z,
      upX: up.x,
      upY: up.y,
      upZ: up.z,
      forwardX: forward.x,
      forwardY: forward.y,
      forwardZ: forward.z,
    },
  };
}
