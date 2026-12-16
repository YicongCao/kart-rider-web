import { NativeAttitudeRuntime } from "./gf3044-native-attitude";
import { NativeSupportRuntime } from "./gf3044-native-support";
import { FINISH_STOP_SPEED, START_BOOST_WINDOW } from "./vehicle-timing";
/**
 * Deterministic fixed-step kart simulator.
 *
 * This module deliberately has no Three.js or DOM dependencies.
 *
 * World convention:
 *   forward = (sin(yaw), 0, cos(yaw))
 *   right   = (cos(yaw), 0, -sin(yaw))
 * Positive steer therefore increases yaw and turns toward the body's +right
 * vector. The project's route.json startYaw is atan2(forward.x, forward.z),
 * which is the same convention.
 */

import type { TrackCollision, TrackWallContact } from "./track-collision";
import { KartSuspension, WHEEL_OFFSETS, type FlightProjection } from "./suspension";
import {
  computeOriginalSupportForces,
  ORIGINAL_REST_COMPRESSION,
  ORIGINAL_SUPPORT_DIMENSIONS,
  ORIGINAL_SUPPORT_PROBE_INSET,
  ORIGINAL_WHEEL_SIGNS,
  type SupportDimensions,
  type WheelSupportSample,
} from "./contact-force";
import {
  computeOriginalLateralResponse,
  createOriginalDriftState,
  DRIFT_EXIT_HANDOFF_SECONDS,
  ORIGINAL_LOW_SPEED,
  originalLateralMode,
  setOriginalDriftInput,
  stepDriftExitSteering,
  driftCatchWeight,
  stepOriginalDriftLinger,
  stepOriginalDriftTrigger,
  updateOriginalDriftSlip,
  type DriftExitSteering,
  type OriginalLateralMode,
  type OriginalLateralOutput,
} from "./lateral-physics";
import {
  bodyAxes,
  computeDrag,
  crossVec3,
  dotVec3,
  integrateAngularVelocity,
  integratePose,
  inverseInertiaDiagonal,
  ORIGINAL_WORLD_GRAVITY,
  quatFromYaw,
  rollFromOrientation,
  scaleVec3,
  type Quat,
  type Vec3,
} from "./original-kinematics";
import {
  Gf3044VehicleKernel,
  getSharedGf3044Kernel,
  type Gf3044KernelLateralResult,
} from "./gf3044-wasm-kernel";
import {
  getSharedGf3044Drivetrain,
  stepGf3044Drivetrain,
  type Gf3044DrivetrainModule,
  type Gf3044DrivetrainResult,
} from "./gf3044-wasm-drivetrain";
import {
  getSharedGf3044Collision,
  stepGf3044StaticWall,
} from "./gf3044-wasm-collision";
import {
  Gf3044DriftGaugeKernel,
  getSharedGf3044Gauge,
  type Gf3044GaugeStepResult,
} from "./gf3044-wasm-gauge";
import {
  Gf3044CoreShadow,
  coreShadowLateralFromTs,
  getSharedGf3044CoreShadow,
  recordGf3044CoreShadowUnavailable,
  type Gf3044CoreShadowDrivetrainReference,
  type Gf3044CoreShadowGaugeReference,
  type Gf3044CoreShadowLateralReference,
  type Gf3044CoreShadowStats,
  type Gf3044CoreShadowStepInput,
} from "./gf3044-core-shadow";
import {
  recordDrivetrainSkipped,
  recordDrivetrainUnavailable,
  recordGaugeUnavailable,
  recordLateralRequest,
  recordLateralUnavailable,
  recordLateralUnsupported,
  recordSurfaceSample,
} from "./gf3044-wasm-stats";
import {
  advanceDirectionJumpCooldown,
  DIRECTION_JUMP_COOLDOWN,
  directionJumpVelocity,
  type DirectionJumpContact,
  type DirectionJumpEvent,
  type DirectionJumpExecution,
  type DirectionJumpProbe,
} from "./gf3044-direction-jump";
import { getSharedGf3044TrackMechanics } from "./gf3044-wasm-track-mechanics";
import {
  validateGf3044RaceFrame,
  type Gf3044RaceCoreRuntime,
  type Gf3044RaceFrame,
  type Gf3044RaceOutputFault,
} from "./gf3044-race-core";

export const FIXED_STEP_SECONDS = 0.002;
// A momentary loss of a ground probe at a seam is not a jump.
const MIN_DRIFT_FLIGHT_SECONDS = 0.08;
// Inferred Web response for sustained flight and the grip recovery on contact.
const FLIGHT_TILT_FREQUENCY = 10;
const FLIGHT_YAW_FREQUENCY = 5;
const LANDING_YAW_DAMPING = 5;
/** Planar speed below which post-finish coasting comes to a full park (m/s). */
export { FINISH_STOP_SPEED };
const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };
const NO_FORCE: Vec3 = { x: 0, y: 0, z: 0 };
const GF3044_REVERSE_SPEED = 0.5;
const GF3044_REVERSE_DELAY_SECONDS = Math.fround(0.2);
const GF3044_STOP_LATERAL_SPEED = Math.fround(0.2);
const GF3044_BRAKE_ALIGNMENT = Math.fround(0.8);
/** Per-kernel lazy-install attempts (ms); failed installs retry after a pause. */
let gf3044LateralInstallAttemptAt = -Infinity;
let gf3044DrivetrainInstallAttemptAt = -Infinity;
let gf3044GaugeInstallAttemptAt = -Infinity;
let gf3044CollisionInstallAttemptAt = -Infinity;
let gf3044CoreShadowInstallAttemptAt = -Infinity;
const GF3044_WASM_INSTALL_RETRY_MS = 2000;

export type DriftPhase = "none" | "trigger" | "active" | "decay";
export type BoostKind = "none" | "start" | "drift" | "nitro";

export interface VehicleInput {
  /** 0..1. */
  throttle?: number;
  /** 0..1. Brakes while moving forward, reverses once stopped. */
  brake?: number;
  /** -1..1. Positive steer increases yaw (see module convention). */
  steer?: number;
  /** Held drift key. A press is latched at the fixed step where it begins. */
  drift?: boolean;
  /** Edge-triggered nitro request; consumes one N2O slot while accelerating. */
  boost?: boolean;
}

export interface VehicleState {
  directionJump?: { cooldown: number; last: DirectionJumpEvent | null };
  x: number;
  y: number;
  z: number;
  suspension: {
    grounded: boolean;
    frontContact: number;
    rearContact: number;
    verticalSpeed: number;
    surfaceHeight: number | null;
    pitch: number;
    roll: number;
    heave: number;
    travel: number[];
  } | null;
  /** Radians. Wrapped to (-PI, PI]. */
  yaw: number;
  /** Signed forward speed in m/s (negative while reversing). */
  speed: number;
  /** Body-right lateral speed in m/s. */
  lateralSpeed: number;
  /** Horizontal travel in the heading frame during flight and touchdown recovery. */
  cameraTravel?: { forward: number; lateral: number };
  /** World-space planar speed magnitude in m/s. */
  planarSpeed: number;
  /** World-space velocity magnitude in m/s, including vertical motion. */
  worldSpeed: number;
  /**
   * World-space velocity in m/s. Present on live vehicle snapshots so the
   * camera can consume the native +0xC0 vector; optional for fixtures.
   */
  velocity?: { x: number; y: number; z: number };
  /** Physical chassis roll around its local forward axis, in radians. */
  roll: number;
  /** Body-local yaw rate in rad/s. */
  yawRate: number;
  /** Body-local roll rate in rad/s. */
  rollRate: number;
  /** Nitro gauge as 0..1, including uncommitted drift charge. */
  gauge: number;
  /** N2O items in the two race slots. */
  n2oCharges: number;
  boosting: boolean;
  boostKind: BoostKind;
  lastBoostKind: BoostKind;
  drifting: boolean;
  driftPhase: DriftPhase;
  /**
   * Visual drift stance carried through unsupported flight and touchdown
   * recovery. The physical drift latch is cleared in the air; renderers and
   * the chase camera use this to keep the drift pose without changing
   * physics, charge, or HUD state.
   */
  driftPose?: boolean;
  boostCount: number;
  miniBoostCount: number;
  nitroCount: number;
  collisionCount: number;
  impactSpeed: number;
  /** Distance along the course in metres, when a route is attached. */
  progress: number;
  /** progress / route length, in 0..1. */
  lapProgress: number;
  /** Completed forward start-line crossings. */
  lap: number;
  /** Signed offset from the route centreline. Positive is route-right. */
  lateralOffset: number;
  boostRemaining: number;
  /** Seconds since the current exhaust effect ignited. Zero when inactive. */
  boostElapsed: number;
  /** Simulation time in seconds. */
  time: number;
}

/**
 * Rigid-body state used by trajectory oracles and native-side replay tools.
 * Its vertical state includes spring travel relative to the track ride height.
 */
export interface PhysicsSnapshot {
  position: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
  orientation: Quat;
  forwardSpeed: number;
  lateralSpeed: number;
  yawRate: number;
  roll: number;
}

/** Last four support-ray samples, exposed for deterministic runtime inspection. */
export interface SupportProbeSample {
  readonly index: number;
  readonly side: -1 | 1;
  readonly end: -1 | 1;
  readonly active: boolean;
  readonly compression: number;
  /** Body-local right offset before rotation, in metres. */
  readonly right: number;
  /** Body-local forward offset before rotation, in metres. */
  readonly forward: number;
  /** World-space support-ray origin. */
  readonly position: Vec3;
}

export interface VehicleTuning {
  mass: number;
  forwardAccel: number;
  backwardAccel: number;
  gripBrake: number;
  slipBrake: number;
  airFriction: number;
  dragFactor: number;
  boostAccelFactor: number;
  /**
   * Optional N2O (`boostKind === "nitro"`) acceleration multiplier for
   * transforming karts (`UseTransformBooster` + `TransAccelFactor`). When
   * omitted, N2O and drift mini-boost both use `boostAccelFactor`.
   */
  nitroBoostAccelFactor?: number;
  startBoostAccelFactor: number;
  steerConstraint: number;
  maxSteerDeg: number;
  /** Drift-phase planar moment of inertia divided by mass, in square metres. */
  yawInertiaPerMass: number;
  /** P3563 S7 front/rear tire force coefficients, in newtons per radian. */
  frontGripFactor: number;
  rearGripFactor: number;
  cornerDrawFactor: number;
  driftTrigTime: number;
  driftSlipFactor: number;
  driftTriggerFactor: number;
  /**
   * P3563 uses full lock (`rawSteer * MaxSteerAngle`) for trigger and active
   * drift tire forces; only ordinary grip reads the filtered `+0xAA4` angle.
   * "filtered" exists for replaying experiments that need the grip angle.
   */
  heldDriftSteer: "filtered" | "maximum";
  /** Legacy Web countersteer assistance after a manual drift. */
  assistDriftExit?: boolean;
  /** Use the ordinary-road traction, tire and slip rules from GF3044. */
  gf3044RoadForces?: boolean;
  /**
   * Runtime experiment switch (default off): replace the TS lateral force
   * path with the GF3044 `0xA39040` surface-0 WASM kernel while
   * `gf3044RoadForces` is enabled. Unsupported surface modes or a not-yet
   * loaded kernel fall back to `lateral-physics.ts`. When off, behaviour
   * is bit-for-bit identical to the previous releases.
   */
  gf3044WasmKernel?: boolean;
  /**
   * Runtime experiment switch (default off): replace the TS drive/brake/
   * reverse terms with the GF3044 `0xA387C0` WASM drivetrain kernel while
   * `gf3044RoadForces` is enabled. Unsupported phases (drift/slip/boost,
   * airborne, finish coast) fall back to the TS terms. When off, behaviour
   * is bit-for-bit identical to the previous releases.
   */
  gf3044WasmDrivetrain?: boolean;
  gf3044WasmCollision?: boolean;
  /**
   * Runtime experiment switch (default off): replace only the drift-gauge
   * fill with the GF3044 `0xA35D60` WASM kernel. Traction/lateral forces,
   * the TS full-gauge inventory event and all HUD timing stay unchanged.
   * When off, `fillDriftGauge` is bit-for-bit identical to the previous
   * releases.
   */
  gf3044WasmGauge?: boolean;
  /**
   * Development-only switch (default off): run the shared three-kernel module
   * as a shadow. It reads the same substep snapshot but never applies forces
   * or mutates the active vehicle state.
   */
  gf3044CoreShadow?: boolean;
  /** Chassis half extents used for support, independent of the wall proxy. */
  supportDimensions?: SupportDimensions;
  driftEscapeForce: number;
  driftLeanFactor: number;
  steerLeanFactor: number;
  driftStopSpeed: number;
  driftMaxGauge: number;
  n2oCapacity: number;
  /** Gauge gain calibrated in the Web simulator. */
  driftGaugeScale: number;
  boostDuration: number;
  miniBoostDuration: number;
  miniBoostWindow: number;
  startBoostDuration: number;
  startBoostWindow: number;
  wallRestitution: number;
  vehicleHalfWidth: number;
  vehicleHalfLength: number;
  collisionCenterForward: number;
  driftGaugePreserveOnImpact: number;
}

export const DEFAULT_TUNING: VehicleTuning = {
  mass: 100,
  // The live P3563 captures measured 2304 N, consistent with S7's 2150 N
  // plus the KartSpec constructor's 154 N. Cotton C1 has its own XML value.
  forwardAccel: 2304,
  backwardAccel: 1775,
  gripBrake: 2070,
  slipBrake: 1415,
  airFriction: 3,
  // S7 DragFactor 0.75 plus the KartSpec constructor -0.083, cross-checked
  // against the live trace's 3v + 0.667v^2 drag residual (0.022/0.026 N RMS).
  dragFactor: 0.667,
  boostAccelFactor: 1.5,
  startBoostAccelFactor: 1.5,
  // P3563's GetDefaultSpac adds SpeedType.SteerConstraint (22.25) to the
  // KartSpec constructor value (2.36), yielding 24.61.
  steerConstraint: 24.61,
  maxSteerDeg: 10,
  // P3563: InverseInertia = 12 / mass; the state stores mass / 12.
  yawInertiaPerMass: 1 / 12,
  // P3563 S7 FrontGripFactor/RearGripFactor. The native tire force uses
  // weight (mass * 9.8), not mass directly.
  frontGripFactor: 5,
  rearGripFactor: 5,
  // P3563 B53F80 +0x76C resolves to 0.18 (S7) + 0.074 (kart).
  cornerDrawFactor: 0.254,
  driftTrigTime: 0.2,
  driftSlipFactor: 0.2,
  driftTriggerFactor: 0.2,
  heldDriftSteer: "maximum",
  // The town first-bend capture measures the active automatic-slip thrust
  // directly at 4200 N. The Launcher composition is not independently
  // resolved, so this is the captured S7/cotton1 value rather than a global
  // constant for every kart or speed mode.
  driftEscapeForce: 4200,
  driftLeanFactor: 0.06,
  steerLeanFactor: 0.01,
  driftStopSpeed: 5,
  driftMaxGauge: 4300,
  // Time-attack speed slots hold at most two N2O items.
  n2oCapacity: 2,
  driftGaugeScale: 3.7,
  boostDuration: 3,
  // Cotton1's BodyParam omits driftBoostTick and driftBoostMulAccelFactor.
  // The regular boost factor applies. P3563 replays and practice runs show
  // a half-second burst. The window for reapplying throttle is independent.
  miniBoostDuration: 0.5,
  miniBoostWindow: 0.5,
  // Existing countdown/start calibration.
  startBoostDuration: 0.5,
  startBoostWindow: START_BOOST_WINDOW,
  wallRestitution: 0.5,
  // Cotton1 ReKart.rootBounds, with the model's -Y axis pointing forward.
  vehicleHalfWidth: 0.80756,
  vehicleHalfLength: 0.85441,
  collisionCenterForward: 0.05448,
  driftGaugePreserveOnImpact: 0.5,
};

export interface RoadSurface {
  /**
   * Native A39040 surface mode when the contact sampler has real evidence.
   * Shipped track-level samplers omit it; do not infer a mode from a track
   * or material name.
   */
  surfaceMode?: 0 | 1 | 2;
  /** Multiplier for tire lateral force and lateral damping. Default 1. */
  grip?: number;
  /** Multiplier for aerodynamic drag. Default 1. */
  drag?: number;
  /** Multiplier for throttle force. Default 1. */
  acceleration?: number;
  /** Multiplier for drift gauge accumulation. Default 1. */
  driftGauge?: number;
  /** Normalised gauge added per second (bcharge-style road). */
  boostCharge?: number;
}

export type SurfaceSampler = (
  x: number,
  z: number,
  progress: number,
) => RoadSurface | null | undefined;

export interface RoutePointLike {
  p: readonly [number, number, number];
  f?: readonly [number, number, number];
  u?: readonly [number, number, number];
  s?: number;
  curvature?: number;
}

export interface RouteSample {
  x: number;
  y: number;
  z: number;
  /** Unit tangent in X/Z. */
  tangentX: number;
  tangentZ: number;
  /** Unit route-right vector in X/Z (the driver's right). */
  rightX: number;
  rightZ: number;
  /** Distance along the route in metres. */
  progress: number;
  /** Signed lateral offset from the centreline (positive = driver's right). */
  lateral: number;
  /** Index of the segment that produced this sample. */
  segment: number;
}

export interface RouteSampler {
  readonly length: number;
  nearest(x: number, z: number, hint?: number, heightHint?: number): RouteSample;
}

interface RouteSegment {
  ax: number;
  ay: number;
  az: number;
  dx: number;
  dz: number;
  length: number;
  lengthSq: number;
  startProgress: number;
  tangentX: number;
  tangentZ: number;
}

/**
 * Build a closed-loop nearest-point sampler from route.json-style points.
 * If `length` is supplied (for example meta.json's route length), progress is
 * scaled to that authoritative value; otherwise the sampled polyline length is
 * used.
 */
export function createRouteSampler(
  points: readonly RoutePointLike[],
  length?: number,
): RouteSampler {
  if (points.length === 0) {
    throw new Error("createRouteSampler requires at least one point");
  }

  const segments: RouteSegment[] = [];
  let sampledLength = 0;
  const count = points.length;
  const segmentCount = count > 1 ? count : 1;

  for (let index = 0; index < segmentCount; index += 1) {
    const from = points[index];
    const to = points[(index + 1) % count];
    const dx = to.p[0] - from.p[0];
    const dz = to.p[2] - from.p[2];
    const segmentLength = Math.hypot(dx, dz);
    const tangentX = segmentLength > 1e-9 ? dx / segmentLength : 1;
    const tangentZ = segmentLength > 1e-9 ? dz / segmentLength : 0;

    segments.push({
      ax: from.p[0],
      ay: from.p[1],
      az: from.p[2],
      dx,
      dz,
      length: segmentLength,
      lengthSq: dx * dx + dz * dz,
      startProgress: sampledLength,
      tangentX,
      tangentZ,
    });
    sampledLength += segmentLength;

    if (count === 1) {
      break;
    }
  }

  const routeLength =
    Number.isFinite(length) && (length as number) > 0
      ? (length as number)
      : sampledLength;
  const progressScale = sampledLength > 1e-9 ? routeLength / sampledLength : 1;

  return {
    length: routeLength,
    nearest(x: number, z: number): RouteSample {
      let bestDistanceSq = Number.POSITIVE_INFINITY;
      let bestSegment = 0;
      let bestT = 0;

      for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        let t = 0;
        if (segment.lengthSq > 1e-12) {
          t =
            ((x - segment.ax) * segment.dx + (z - segment.az) * segment.dz) /
            segment.lengthSq;
          t = clamp(t, 0, 1);
        }
        const px = segment.ax + segment.dx * t;
        const pz = segment.az + segment.dz * t;
        const offsetX = x - px;
        const offsetZ = z - pz;
        const distanceSq = offsetX * offsetX + offsetZ * offsetZ;
        if (distanceSq < bestDistanceSq) {
          bestDistanceSq = distanceSq;
          bestSegment = index;
          bestT = t;
        }
      }

      const segment = segments[bestSegment];
      const from = points[bestSegment];
      const to = points[(bestSegment + 1) % count];
      const cx = segment.ax + segment.dx * bestT;
      const cz = segment.az + segment.dz * bestT;
      const cy = from.p[1] + (to.p[1] - from.p[1]) * bestT;
      const rightX = segment.tangentZ;
      const rightZ = -segment.tangentX;
      const lateral =
        (x - cx) * rightX + (z - cz) * rightZ;

      return {
        x: cx,
        y: cy,
        z: cz,
        tangentX: segment.tangentX,
        tangentZ: segment.tangentZ,
        rightX,
        rightZ,
        progress:
          (segment.startProgress + segment.length * bestT) * progressScale,
        lateral,
        segment: bestSegment,
      };
    },
  };
}

export type RoadHalfWidthSampler = (
  progress: number,
  x: number,
  z: number,
  sample: RouteSample,
) => number;

export interface VehicleOptions {
  position?: { x?: number; y?: number; z?: number };
  yaw?: number;
  speed?: number;
  tuning?: Partial<VehicleTuning>;
  /** Initial nitro gauge, 0..1. */
  initialGauge?: number;
  /** Initial N2O slot charges. */
  initialN2oCharges?: number;
  /** Simulation time of the race start, used for the +/-100 ms start boost. */
  startAtSeconds?: number | null;
  route?: RouteSampler | null;
  /** Road surface query, called once per 2 ms substep. */
  surfaceAt?: SurfaceSampler | null;
  /** Wheel and chassis ground probe. Enables suspension and airborne motion. */
  groundHeightAt?: ((
    x: number, z: number, progress: number, previousHeight: number, ceiling: number,
  ) => number | null) | null;
  /** Top-side road intersection along an airborne physics step. */
  sweepGround?: TrackCollision["sweepGround"];
  directionJumpAt?: DirectionJumpProbe | null;
  directionJumpScaleFlag?: boolean;
  useWasmDirectionJump?: boolean;
  wallCountersteerTrial?: boolean;
  nativeAttitudeShadow?: boolean;
  nativeSupportShadow?: boolean;
  nativeAttitudeWriter?: boolean;
  /** Deepest overlapping track wall, sampled at the kart's footprint centre. */
  wallContactAt?: ((
    x: number, y: number, z: number, yaw: number, halfWidth: number, halfLength: number,
  ) => TrackWallContact | null) | null;
  /** Constant or callback half-width for courses without collision geometry. */
  roadHalfWidth?: number | RoadHalfWidthSampler | null;
  /** Follow route height when running without a ground probe. Default true. */
  followRouteHeight?: boolean;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return value < minimum ? minimum : value > maximum ? maximum : value;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function wrapAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  let wrapped = angle % twoPi;
  if (wrapped > Math.PI) wrapped -= twoPi;
  if (wrapped < -Math.PI) wrapped += twoPi;
  return wrapped;
}

export class KartVehicle {
  private readonly configuration: VehicleTuning;
  private x: number;
  private y: number;
  private z: number;
  private yawValue: number;
  private velocityX: number;
  private velocityZ: number;
  private supportDisplacement = 0;
  private supportSpeed = 0;
  private orientation: Quat;
  private angularVelocity: Vec3;
  private forwardSpeed: number;
  private lateralVelocity: number;
  private yawRate: number;
  private planarSpeedValue: number;
  private previousSteerAngle = 0;
  private airborneSeconds = 0;
  private driftFlight = false;
  private landingGrip = false;
  private landingNeedsDriftInput = false;
  private driftReleasedInAir = false;
  private nativeAirDriftCleared = false;
  private supportCompressions = WHEEL_OFFSETS.map(
    () => ORIGINAL_REST_COMPRESSION,
  );
  private supportProbesValue: SupportProbeSample[] = [];
  private driftPhaseValue: DriftPhase;
  private driftState = createOriginalDriftState();
  private gf3044Kernel: Gf3044VehicleKernel | null = null;
  private gf3044GaugeKernel: Gf3044DriftGaugeKernel | null = null;
  private gf3044CoreShadow: Gf3044CoreShadow | null = null;
  private gf3044CoreShadowStep = 0;
  private readonly nativeAttitude: NativeAttitudeRuntime | null;
  private readonly nativeSupport: NativeSupportRuntime | null;
  private reverseReadySeconds = 0;
  private driftExitSteering: DriftExitSteering | null;
  private driftGaugeElapsed: number;
  private driftStartSeconds: number;
  private committedGauge: number;
  private pendingGauge: number;
  private n2oChargesValue: number;
  private boostRemainingValue: number;
  private boostStartedAt = 0;
  private boostKind: BoostKind = "none";
  private lastBoostKind: BoostKind = "none";
  private miniBoostWindowUntil = -Infinity;
  private boostActivations: number;
  private miniBoostCount = 0;
  private gf3044ObservedExpiredWindow = -Infinity;
  private nitroCount = 0;
  private collisionCount = 0;
  private impactSpeed = 0;
  private lastImpact = -Infinity;
  private startBoostConsumed: boolean;
  private startBoostPrimed: boolean;
  private startBoostUsesInputTime = false;
  private startAtSecondsValue: number | null;
  private previousThrottleDown: boolean;
  private previousDriftHeld: boolean;
  private previousBoostDown: boolean;
  private accumulatorSeconds: number;
  private elapsedSeconds: number;
  private routeValue: RouteSampler | null;
  private surfaceSampler: SurfaceSampler | null;
  private readonly probeGround: ((x: number, z: number, height: number, ceiling: number) => number | null) | null;
  private readonly sweepGround: VehicleOptions["sweepGround"];
  private readonly directionJumpAt: DirectionJumpProbe | null;
  private readonly directionJumpScaleFlag: boolean;
  private readonly useWasmDirectionJump: boolean;
  private raceCoreRuntime: Gf3044RaceCoreRuntime | null = null;
  private raceCoreLastGoodFrame: Gf3044RaceFrame | null = null;
  private raceCoreFault: Gf3044RaceOutputFault | string | null = null;
  private readonly directionJumpCounters: DirectionJumpExecution = {
    wasmAssignments: 0, tsAssignments: 0, wasmCooldownSteps: 0, tsCooldownSteps: 0,
  };
  private directionJumpCooldown = 0;
  private lastDirectionJump: DirectionJumpEvent | null = null;
  private readonly suspension: KartSuspension | null;
  private readonly wallContactAt: NonNullable<VehicleOptions["wallContactAt"]> | null;
  private readonly wallCountersteerTrial: boolean;
  private halfWidthSampler: RoadHalfWidthSampler | null;
  private followRouteHeightValue: boolean;
  private routeSample: RouteSample | null;
  private previousRouteProgress: number | null;
  private routeProgress: number;
  private lapProgressValue: number;
  private lapValue: number;
  private lateralOffsetValue: number;

  constructor(options: VehicleOptions = {}) {
    this.configuration = { ...DEFAULT_TUNING, ...(options.tuning ?? {}) };
    this.nativeAttitude = options.nativeAttitudeWriter ? new NativeAttitudeRuntime("writer") :
      options.nativeAttitudeShadow ? new NativeAttitudeRuntime("compute-only") : null;
    this.nativeSupport = options.nativeSupportShadow ? new NativeSupportRuntime() : null;
    this.x = finiteOr(options.position?.x, 0);
    this.y = finiteOr(options.position?.y, 0);
    this.z = finiteOr(options.position?.z, 0);
    this.yawValue = wrapAngle(finiteOr(options.yaw, 0));
    this.orientation = quatFromYaw(this.yawValue);
    this.angularVelocity = { x: 0, y: 0, z: 0 };
    const initialSpeed = finiteOr(options.speed, 0);
    this.velocityX = Math.sin(this.yawValue) * initialSpeed;
    this.velocityZ = Math.cos(this.yawValue) * initialSpeed;
    this.forwardSpeed = initialSpeed;
    this.lateralVelocity = 0;
    this.planarSpeedValue = Math.abs(initialSpeed);
    this.yawRate = 0;
    this.driftPhaseValue = "none";
    this.driftExitSteering = null;
    this.driftGaugeElapsed = 0;
    this.driftStartSeconds = -Infinity;
    this.committedGauge = clamp(
      finiteOr(options.initialGauge, 0),
      0,
      1,
    ) * this.configuration.driftMaxGauge;
    this.pendingGauge = 0;
    this.n2oChargesValue = clamp(
      Math.floor(finiteOr(options.initialN2oCharges, 0)),
      0,
      this.configuration.n2oCapacity,
    );
    this.boostRemainingValue = 0;
    this.boostActivations = 0;
    this.startBoostConsumed = false;
    this.startBoostPrimed = false;
    this.startAtSecondsValue =
      typeof options.startAtSeconds === "number" &&
      Number.isFinite(options.startAtSeconds)
        ? options.startAtSeconds
        : null;
    this.previousThrottleDown = false;
    this.previousDriftHeld = false;
    this.previousBoostDown = false;
    this.accumulatorSeconds = 0;
    this.elapsedSeconds = 0;
    this.routeValue = options.route ?? null;
    this.surfaceSampler = options.surfaceAt ?? null;
    const groundHeightAt = options.groundHeightAt;
    this.probeGround = groundHeightAt
      ? (x, z, height, ceiling) => groundHeightAt(x, z, this.routeProgress, height, ceiling)
      : null;
    this.sweepGround = options.sweepGround;
    this.directionJumpAt = options.directionJumpAt ?? null;
    this.directionJumpScaleFlag = options.directionJumpScaleFlag === true;
    this.useWasmDirectionJump = options.useWasmDirectionJump === true;
    this.suspension = this.probeGround ? new KartSuspension() : null;
    this.wallContactAt = options.wallContactAt ?? null;
    this.wallCountersteerTrial = options.wallCountersteerTrial === true;
    this.halfWidthSampler =
      typeof options.roadHalfWidth === "function"
        ? options.roadHalfWidth
        : typeof options.roadHalfWidth === "number" &&
            Number.isFinite(options.roadHalfWidth)
          ? () => options.roadHalfWidth as number
          : null;
    this.followRouteHeightValue = options.followRouteHeight ?? true;
    this.routeSample = null;
    this.previousRouteProgress = null;
    this.routeProgress = 0;
    this.lapProgressValue = 0;
    this.lapValue = 0;
    this.lateralOffsetValue = 0;
    this.resetSuspension();
  }

  get tuning(): Readonly<VehicleTuning> {
    return this.configuration;
  }

  /** Reports the enabled attitude mode and its execution counters. */
  gf3044NativeAttitudeStats() {
    return this.nativeAttitude?.stats() ?? null;
  }

  gf3044NativeSupportStats() {
    return this.nativeSupport?.stats() ?? null;
  }

  gf3044CoreShadowStats(): Gf3044CoreShadowStats | null {
    return this.gf3044CoreShadow?.stats() ?? null;
  }

  get stepRemainderSeconds(): number {
    return this.accumulatorSeconds;
  }

  /**
   * Hand the simulation to the single-owner WASM race core. Once attached,
   * every `step`/`stepSubstep` call is served by the core and the TypeScript
   * kernel is no longer a writer. The caller must have uploaded the track and
   * route first.
   */
  attachRaceCore(core: Gf3044RaceCoreRuntime): void {
    this.raceCoreRuntime = core;
    this.raceCoreLastGoodFrame = null;
    this.raceCoreFault = null;
    try {
      const frame = core.readFrame();
      const fault = validateGf3044RaceFrame(frame, { camera: false });
      if (fault) {
        this.detachRaceCoreForFault(fault);
        return;
      }
      this.raceCoreLastGoodFrame = frame;
    } catch {
      this.detachRaceCoreForFault("read-exception");
    }
  }

  get raceCore(): Gf3044RaceCoreRuntime | null {
    return this.raceCoreRuntime;
  }

  get raceCoreActive(): boolean {
    return this.raceCoreRuntime !== null;
  }

  get lastCommittedRace(): Readonly<Gf3044RaceFrame["race"]> | null {
    return this.raceCoreLastGoodFrame?.race ?? null;
  }

  get raceCoreFaultReason(): Gf3044RaceOutputFault | string | null {
    return this.raceCoreFault;
  }

  /** Complete validated frame for debug/readback; invalid output detaches. */
  raceCoreDebugFrame(): Gf3044RaceFrame | null {
    return this.readRaceCoreFrame(true)?.frame ?? null;
  }

  /**
   * Stop the WASM writer and resume TS from the last committed finite frame.
   * The invalid frame is never copied into the TS vehicle/drift state.
   */
  detachRaceCoreForFault(reason: Gf3044RaceOutputFault | string): void {
    if (!this.raceCoreRuntime && this.raceCoreFault === reason) return;
    const lastGood = this.raceCoreLastGoodFrame;
    this.raceCoreRuntime = null;
    this.raceCoreFault = reason;
    console.warn(`GF3044 race core output rejected (${reason}); TS fallback active`);
    if (lastGood) this.adoptRaceCoreFrame(lastGood);
  }

  private rememberRaceCoreFrame(frame: Gf3044RaceFrame) {
    this.raceCoreLastGoodFrame = frame;
  }

  /**
   * Read and validate one complete host frame. State/race validation is always
   * active; camera validation is requested at the render/step boundary.
   * `camera-uninitialized` is recoverable and lets the chase camera use TS
   * for that frame, while any invalid owner/non-finite output detaches WASM.
   */
  private readRaceCoreFrame(
    includeCamera: boolean,
  ): { frame: Gf3044RaceFrame; fault: Gf3044RaceOutputFault | null } | null {
    const runtime = this.raceCoreRuntime;
    if (!runtime) return null;
    let frame: Gf3044RaceFrame;
    try {
      frame = runtime.readFrame();
    } catch {
      this.detachRaceCoreForFault("read-exception");
      return null;
    }
    const fault = validateGf3044RaceFrame(frame, { camera: includeCamera });
    if (fault && fault !== "camera-uninitialized") {
      this.detachRaceCoreForFault(fault);
      return null;
    }
    this.rememberRaceCoreFrame(frame);
    return { frame, fault };
  }

  private adoptRaceCoreFrame(frame: Gf3044RaceFrame): void {
    const { state: s, race } = frame;
    this.finishDrift();
    this.gf3044Kernel?.reset();
    this.gf3044CoreShadow?.reset();
    this.nativeAttitude?.reset();
    this.gf3044CoreShadowStep = 0;
    this.gf3044ObservedExpiredWindow = -Infinity;
    this.miniBoostWindowUntil = -Infinity;
    this.x = s.x;
    this.y = s.y;
    this.z = s.z;
    this.yawValue = wrapAngle(s.yaw);
    const quaternionLength = Math.hypot(s.quatX, s.quatY, s.quatZ, s.quatW);
    this.orientation = quaternionLength > 0 ? {
      x: s.quatX / quaternionLength,
      y: s.quatY / quaternionLength,
      z: s.quatZ / quaternionLength,
      w: s.quatW / quaternionLength,
    } : quatFromYaw(this.yawValue);
    this.angularVelocity = { x: s.angvelX, y: s.angvelY, z: s.angvelZ };
    this.velocityX = s.vx;
    this.velocityZ = s.vz;
    this.forwardSpeed = s.forwardSpeed;
    this.lateralVelocity = s.lateralSpeed;
    this.planarSpeedValue = s.planarSpeed;
    this.yawRate = s.yawRate;
    this.elapsedSeconds = s.time;
    this.previousSteerAngle = s.steer;
    this.previousThrottleDown = s.throttle > 0.5;
    this.previousDriftHeld = s.drifting;
    this.previousBoostDown = false;
    this.accumulatorSeconds = 0;
    this.reverseReadySeconds = 0;
    this.directionJumpCooldown = 0;
    this.lastDirectionJump = null;
    this.resetSuspension();
    this.supportSpeed = s.verticalSpeed;
    this.supportDisplacement = 0;
    this.driftPhaseValue = "none";
    this.driftState = createOriginalDriftState();
    this.driftExitSteering = null;
    this.driftGaugeElapsed = 0;
    this.driftStartSeconds = -Infinity;
    this.driftFlight = !s.grounded && s.driftPose;
    this.airborneSeconds = this.driftFlight ? MIN_DRIFT_FLIGHT_SECONDS : 0;
    this.landingGrip = s.grounded && s.driftPose;
    this.landingNeedsDriftInput = this.landingGrip;
    this.driftReleasedInAir = false;
    this.nativeAirDriftCleared = false;
    this.committedGauge = clamp(s.gauge01, 0, 1) * this.configuration.driftMaxGauge;
    this.pendingGauge = 0;
    this.n2oChargesValue = Math.max(0, Math.floor(s.n2o));
    this.updateGaugeInventory();
    this.boostRemainingValue = Math.max(0, s.boostRemaining);
    this.boostKind = s.boostKind === 1 ? "start" :
      s.boostKind === 2 ? "drift" : s.boostKind === 3 ? "nitro" : "none";
    this.lastBoostKind = this.boostKind;
    this.boostStartedAt = this.elapsedSeconds - Math.max(0, s.boostElapsed);
    this.boostActivations = s.boostCount;
    this.miniBoostCount = s.miniBoostCount;
    this.nitroCount = s.nitroCount;
    this.collisionCount = s.collisionCount;
    this.impactSpeed = s.impactSpeed;
    this.routeProgress = race.progress;
    this.lapProgressValue = race.lapProgress;
    this.lapValue = race.lap;
    this.lateralOffsetValue = race.lateralOffset;
    this.routeSample = null;
    this.previousRouteProgress = race.progress;
  }

  static raceCoreState(frame: Gf3044RaceFrame): VehicleState {
    const { state: s, race } = frame;
    const boostKind: BoostKind = s.boostKind === 1 ? "start" :
      s.boostKind === 2 || s.boostKind === 4 ? "drift" :
      s.boostKind === 3 ? "nitro" : "none";
    const driftPhase: DriftPhase = s.driftPhase === 1 ? "trigger" :
      s.driftPhase === 2 ? "active" : s.driftPhase === 3 ? "decay" : "none";
    return {
      x: s.x,
      y: s.y,
      z: s.z,
      suspension: {
        grounded: s.grounded,
        frontContact: s.frontContact,
        rearContact: s.rearContact,
        verticalSpeed: s.verticalSpeed,
        surfaceHeight: s.supportHeight,
        pitch: s.pitch,
        roll: s.roll,
        heave: 0,
        travel: [...s.wheelTravel],
      },
      yaw: s.yaw,
      speed: s.forwardSpeed,
      lateralSpeed: s.lateralSpeed,
      planarSpeed: s.planarSpeed,
      worldSpeed: s.worldSpeed,
      velocity: { x: s.vx, y: s.vy, z: s.vz },
      roll: s.roll,
      yawRate: s.yawRate,
      rollRate: 0,
      gauge: s.gauge01,
      n2oCharges: s.n2o,
      boosting: s.boostRemaining > 0,
      boostKind,
      lastBoostKind: boostKind,
      drifting: s.drifting,
      driftPhase,
      driftPose: s.driftPose,
      boostCount: s.boostCount,
      miniBoostCount: s.miniBoostCount,
      nitroCount: s.nitroCount,
      collisionCount: s.collisionCount,
      impactSpeed: s.impactSpeed,
      progress: race.progress,
      lapProgress: race.lapProgress,
      lap: race.lap,
      lateralOffset: race.lateralOffset,
      boostRemaining: s.boostRemaining,
      boostElapsed: s.boostElapsed,
      time: s.time,
    };
  }

  get physicsSnapshot(): PhysicsSnapshot {
    const evaluated = this.readRaceCoreFrame(false);
    if (evaluated) {
      const s = evaluated.frame.state;
      return {
        position: { x: s.x, y: s.y, z: s.z },
        velocity: { x: s.vx, y: s.vy, z: s.vz },
        angularVelocity: { x: s.angvelX, y: s.angvelY, z: s.angvelZ },
        orientation: { x: s.quatX, y: s.quatY, z: s.quatZ, w: s.quatW },
        forwardSpeed: s.forwardSpeed,
        lateralSpeed: s.lateralSpeed,
        yawRate: s.yawRate,
        roll: s.roll,
      };
    }
    return {
      position: { x: this.x, y: this.y + this.supportDisplacement, z: this.z },
      velocity: { x: this.velocityX, y: this.verticalSpeed, z: this.velocityZ },
      angularVelocity: { ...this.angularVelocity },
      orientation: { ...this.orientation },
      forwardSpeed: this.forwardSpeed,
      lateralSpeed: this.lateralVelocity,
      yawRate: this.yawRate,
      roll: rollFromOrientation(this.orientation),
    };
  }

  /**
   * Restore a rigid-body state captured from the native simulator or from a
   * trajectory fixture. Drift flags and race timers are intentionally reset;
   * replay callers supply the same inputs from that point forward.
   */
  restorePhysicsSnapshot(
    snapshot: PhysicsSnapshot,
    options: { previousSteerAngleRad?: number } = {},
  ): void {
    this.x = snapshot.position.x;
    this.y = snapshot.position.y;
    this.z = snapshot.position.z;
    this.velocityX = snapshot.velocity.x;
    this.velocityZ = snapshot.velocity.z;
    this.orientation = { ...snapshot.orientation };
    this.angularVelocity = { ...snapshot.angularVelocity };
    this.previousSteerAngle = finiteOr(options.previousSteerAngleRad, 0);
    this.driftState = createOriginalDriftState();
    this.gf3044Kernel?.reset();
    this.gf3044CoreShadow?.reset();
    this.nativeAttitude?.reset();
    this.gf3044CoreShadowStep = 0;
    this.gf3044ObservedExpiredWindow = -Infinity;
    this.driftPhaseValue = "none";
    this.driftExitSteering = null;
    this.reverseReadySeconds = 0;
    this.accumulatorSeconds = 0;
    this.resetSuspension();
    this.supportSpeed = snapshot.velocity.y;
    this.syncBodyVelocity();
  }

  private get verticalSpeed() {
    return (this.suspension?.verticalSpeed ?? 0) + this.supportSpeed;
  }

  get directionJumpExecution(): Readonly<DirectionJumpExecution> {
    return Object.freeze({ ...this.directionJumpCounters });
  }

  get state(): VehicleState {
    const evaluated = this.readRaceCoreFrame(false);
    if (evaluated) return KartVehicle.raceCoreState(evaluated.frame);
    const gaugeTotal = this.committedGauge + this.pendingGauge;
    const suspension = this.suspension;
    const cameraTravel = this.driftFlight || this.landingGrip
      ? this.horizontalTravel()
      : undefined;
    return {
      x: this.x,
      y: this.suspension ? this.y : this.y + this.supportDisplacement,
      z: this.z,
      suspension: suspension && {
        grounded: suspension.grounded,
        frontContact: suspension.frontContact,
        rearContact: suspension.rearContact,
        verticalSpeed: suspension.verticalSpeed,
        surfaceHeight: suspension.surfaceHeight,
        pitch: suspension.pitch.value,
        roll: suspension.roll.value,
        heave: suspension.heave.value,
        travel: suspension.travel(),
      },
      yaw: this.yawValue,
      speed: this.forwardSpeed,
      lateralSpeed: this.lateralVelocity,
      ...(cameraTravel && { cameraTravel }),
      planarSpeed: this.planarSpeedValue,
      worldSpeed: Math.hypot(this.planarSpeedValue, this.verticalSpeed),
      velocity: {
        x: this.velocityX,
        y: this.verticalSpeed,
        z: this.velocityZ,
      },
      roll: rollFromOrientation(this.orientation),
      yawRate: this.yawRate,
      rollRate: this.angularVelocity.z,
      gauge: clamp(gaugeTotal / this.configuration.driftMaxGauge, 0, 1),
      n2oCharges: this.n2oChargesValue,
      boosting: this.boostRemainingValue > 0,
      boostKind: this.boostKind,
      lastBoostKind: this.lastBoostKind,
      drifting: this.driftPhaseValue !== "none",
      driftPhase: this.driftPhaseValue,
      driftPose: this.driftFlight || this.landingGrip,
      boostCount: this.boostActivations,
      miniBoostCount: this.miniBoostCount,
      nitroCount: this.nitroCount,
      collisionCount: this.collisionCount,
      impactSpeed: this.impactSpeed,
      progress: this.routeProgress,
      lapProgress: this.lapProgressValue,
      lap: this.lapValue,
      lateralOffset: this.lateralOffsetValue,
      boostRemaining: this.boostRemainingValue,
      boostElapsed: this.boostKind === "none" ? 0 : this.elapsedSeconds - this.boostStartedAt,
      time: this.elapsedSeconds,
      ...(this.directionJumpAt ? {
        directionJump: { cooldown: this.directionJumpCooldown, last: this.lastDirectionJump },
      } : {}),
    };
  }

  setStartAt(seconds: number | null, useInputTime = false): void {
    if (this.raceCoreRuntime) {
      this.raceCoreRuntime.primeThrottleHeld(false);
      return;
    }
    this.startAtSecondsValue =
      typeof seconds === "number" && Number.isFinite(seconds) ? seconds : null;
    this.startBoostConsumed = false;
    this.startBoostPrimed = false;
    this.startBoostUsesInputTime = useInputTime;
  }

  primeThrottleHeld(held: boolean): void {
    if (this.raceCoreRuntime) {
      this.raceCoreRuntime.primeThrottleHeld(held);
      return;
    }
    this.previousThrottleDown = held;
  }

  /**
   * Queue a press that the game has already checked against its GO clock.
   * The next racing substep consumes it, even if the tap has ended.
   */
  primeStartBoost(): void {
    if (this.raceCoreRuntime) {
      this.raceCoreRuntime.primeStartBoost();
      return;
    }
    this.startBoostPrimed = true;
  }

  cancelStartBoostRequest(): void {
    if (this.raceCoreRuntime) {
      this.raceCoreRuntime.cancelStartBoost();
      return;
    }
    this.startBoostPrimed = false;
  }

  setRoute(route: RouteSampler | null): void {
    this.routeValue = route;
    this.routeSample = null;
    this.previousRouteProgress = null;
    this.routeProgress = 0;
    this.lapProgressValue = 0;
    this.lapValue = 0;
    this.lateralOffsetValue = 0;
  }

  /** Respawn on the course without resetting race timing or collected gauge. */
  resetPose(x: number, y: number, z: number, yaw: number, speed = 0): void {
    if (this.raceCoreRuntime) {
      this.raceCoreRuntime.setPose(x, y, z, yaw, speed);
      return;
    }
    this.finishDrift();
    this.gf3044CoreShadow?.reset();
    this.nativeAttitude?.reset();
    this.gf3044CoreShadowStep = 0;
    this.gf3044ObservedExpiredWindow = -Infinity;
    this.miniBoostWindowUntil = -Infinity;
    if (this.boostKind === "drift") this.endBoost();
    this.x = x;
    this.y = y;
    this.z = z;
    this.yawValue = wrapAngle(yaw);
    this.orientation = quatFromYaw(this.yawValue);
    this.angularVelocity = { x: 0, y: 0, z: 0 };
    const resetSpeed = finiteOr(speed, 0);
    this.velocityX = Math.sin(this.yawValue) * resetSpeed;
    this.velocityZ = Math.cos(this.yawValue) * resetSpeed;
    this.forwardSpeed = resetSpeed;
    this.lateralVelocity = 0;
    this.planarSpeedValue = Math.abs(resetSpeed);
    this.yawRate = 0;
    this.previousSteerAngle = 0;
    this.previousDriftHeld = false;
    this.accumulatorSeconds = 0;
    this.reverseReadySeconds = 0;
    this.directionJumpCooldown = 0;
    this.lastDirectionJump = null;
    this.routeSample = null;
    this.previousRouteProgress = this.routeProgress;
    this.lateralOffsetValue = 0;
    this.resetSuspension();
  }

  private resetSuspension() {
    this.airborneSeconds = 0;
    this.driftFlight = false;
    this.landingGrip = false;
    this.landingNeedsDriftInput = false;
    this.driftReleasedInAir = false;
    this.nativeAirDriftCleared = false;
    this.supportDisplacement = 0;
    this.supportSpeed = 0;
    this.supportCompressions = WHEEL_OFFSETS.map(
      () => ORIGINAL_REST_COMPRESSION,
    );
    this.supportProbesValue = [];
    this.suspension?.reset(this.probeGround?.(this.x, this.z, this.y, this.y + 0.08) ?? null);
  }

  /** Most recent four support-ray origins. Empty before the first physics step. */
  supportProbes(): readonly SupportProbeSample[] {
    return this.supportProbesValue;
  }

  setRoadHalfWidth(
    halfWidth: number | RoadHalfWidthSampler | null,
  ): void {
    this.halfWidthSampler =
      typeof halfWidth === "function"
        ? halfWidth
        : typeof halfWidth === "number" && Number.isFinite(halfWidth)
          ? () => halfWidth
          : null;
  }

  setSurfaceSampler(surfaceAt: SurfaceSampler | null): void {
    this.surfaceSampler = surfaceAt;
  }

  /**
   * Release active drive/boost/drift inputs on crossing the finish line while
   * preserving momentum so the kart can coast to a natural stop on the track.
   */
  beginFinishCoast(): void {
    if (this.raceCoreRuntime) {
      this.raceCoreRuntime.beginFinishCoast();
      return;
    }
    this.endBoost();
    this.miniBoostWindowUntil = -Infinity;
    this.driftExitSteering = null;
    setOriginalDriftInput(this.driftState, false, this.forwardSpeed);
    this.reverseReadySeconds = 0;
    this.previousThrottleDown = false;
    this.previousDriftHeld = false;
    this.previousBoostDown = false;
  }

  /**
   * Coast without engine drive after finishing until grounded planar speed
   * drops to `stopSpeed` (m/s). Uses the existing physical aerodynamic drag
   * and non-reversing braking forces, keeping suspension and wall contacts
   * active without mutating race timers, laps, or collision/boost counts.
   */
  stepFinishCoast(
    deltaSeconds: number,
    steer = 0,
    stopSpeed = FINISH_STOP_SPEED,
  ): { state: VehicleState; parked: boolean } {
    const threshold = Math.max(0, finiteOr(stopSpeed, FINISH_STOP_SPEED));
    if (this.raceCoreRuntime) {
      const currentFrame = this.readRaceCoreFrame(false);
      if (!currentFrame) {
        return this.stepFinishCoast(deltaSeconds, steer, stopSpeed);
      }
      const current = KartVehicle.raceCoreState(currentFrame.frame);
      if ((current.suspension?.grounded ?? true) && current.planarSpeed <= threshold) {
        this.raceCoreRuntime.park();
        return { state: this.state, parked: true };
      }
      if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
        return { state: current, parked: false };
      }
      try {
        this.raceCoreRuntime.stepFrame(deltaSeconds, { steer });
      } catch {
        this.detachRaceCoreForFault("step-exception");
        return this.stepFinishCoast(deltaSeconds, steer, stopSpeed);
      }
      const nextFrame = this.readRaceCoreFrame(true);
      if (!nextFrame) {
        return this.stepFinishCoast(deltaSeconds, steer, stopSpeed);
      }
      const next = KartVehicle.raceCoreState(nextFrame.frame);
      const parked =
        (next.suspension?.grounded ?? true) && next.planarSpeed <= threshold;
      if (parked) this.raceCoreRuntime.park();
      return { state: next, parked };
    }
    if ((this.suspension?.grounded ?? true) && this.planarSpeedValue <= threshold) {
      this.park();
      return { state: this.state, parked: true };
    }
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
      return { state: this.state, parked: false };
    }

    this.accumulatorSeconds += Math.min(deltaSeconds, 0.25);
    const epsilon = FIXED_STEP_SECONDS * 1e-6;
    const coastInput: VehicleInput = { steer };
    while (this.accumulatorSeconds + epsilon >= FIXED_STEP_SECONDS) {
      this.substep(coastInput, true);
      this.accumulatorSeconds -= FIXED_STEP_SECONDS;
      if (this.accumulatorSeconds < 0 && this.accumulatorSeconds > -epsilon) {
        this.accumulatorSeconds = 0;
      }
      if ((this.suspension?.grounded ?? true) && this.planarSpeedValue <= threshold) {
        this.park();
        return { state: this.state, parked: true };
      }
    }
    return { state: this.state, parked: false };
  }

  private park(): void {
    this.velocityX = 0;
    this.velocityZ = 0;
    this.forwardSpeed = 0;
    this.lateralVelocity = 0;
    this.planarSpeedValue = 0;
    this.orientation = quatFromYaw(this.yawValue);
    this.angularVelocity = { x: 0, y: 0, z: 0 };
    this.yawRate = 0;
    this.supportSpeed = 0;
    this.driftPhaseValue = "none";
    this.driftExitSteering = null;
    this.driftState = createOriginalDriftState();
    this.gf3044Kernel?.reset();
    this.driftGaugeElapsed = 0;
    this.driftStartSeconds = -Infinity;
    this.previousSteerAngle = 0;
    this.reverseReadySeconds = 0;
    this.accumulatorSeconds = 0;
  }

  /**
   * Advance the simulation. Input is sampled once per fixed 2 ms substep, so
   * controller results are independent of the caller's render frame rate.
   * Returns the post-step state.
   */
  step(deltaSeconds: number, input: VehicleInput = {}): VehicleState {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
      return this.state;
    }
    if (this.raceCoreRuntime) {
      try {
        this.raceCoreRuntime.stepFrame(deltaSeconds, input);
      } catch {
        this.detachRaceCoreForFault("step-exception");
      }
      if (this.raceCoreRuntime) {
        const evaluated = this.readRaceCoreFrame(true);
        if (evaluated) return KartVehicle.raceCoreState(evaluated.frame);
      }
    }

    // Prevent a background-tab gap from creating an unbounded catch-up loop.
    this.accumulatorSeconds += Math.min(deltaSeconds, 0.25);
    const epsilon = FIXED_STEP_SECONDS * 1e-6;
    while (this.accumulatorSeconds + epsilon >= FIXED_STEP_SECONDS) {
      this.substep(input, false);
      this.accumulatorSeconds -= FIXED_STEP_SECONDS;
      if (this.accumulatorSeconds < 0 && this.accumulatorSeconds > -epsilon) {
        this.accumulatorSeconds = 0;
      }
    }
    return this.state;
  }

  /** Start the enabled WASM installs in parallel during race preparation. */
  prepareGf3044Wasm(): void {
    this.nativeAttitude?.prepare();
    this.nativeSupport?.prepare();
    if (this.configuration.gf3044WasmKernel === true) {
      this.ensureGf3044KernelInstall();
    }
    if (this.configuration.gf3044WasmDrivetrain === true) {
      this.ensureGf3044DrivetrainInstall();
    }
    if (this.configuration.gf3044WasmGauge === true) {
      this.ensureGf3044GaugeInstall();
    }
    if (this.configuration.gf3044WasmCollision === true) {
      this.ensureGf3044CollisionInstall();
    }
    if (this.configuration.gf3044CoreShadow === true) {
      this.ensureGf3044CoreShadowInstall();
    }
  }

  private ensureGf3044KernelInstall(): void {
    if (getSharedGf3044Kernel()) return;
    const now = performance.now();
    if (now - gf3044LateralInstallAttemptAt <= GF3044_WASM_INSTALL_RETRY_MS) {
      return;
    }
    gf3044LateralInstallAttemptAt = now;
    void import("./gf3044-wasm-browser")
      .then((loader) => loader.installSharedGf3044Kernel())
      .catch(() => {});
  }

  private ensureGf3044DrivetrainInstall(): void {
    if (getSharedGf3044Drivetrain()) return;
    const now = performance.now();
    if (
      now - gf3044DrivetrainInstallAttemptAt <=
      GF3044_WASM_INSTALL_RETRY_MS
    ) {
      return;
    }
    gf3044DrivetrainInstallAttemptAt = now;
    void import("./gf3044-wasm-browser")
      .then((loader) => loader.installSharedGf3044Drivetrain())
      .catch(() => {});
  }

  private ensureGf3044GaugeInstall(): void {
    if (getSharedGf3044Gauge()) return;
    const now = performance.now();
    if (now - gf3044GaugeInstallAttemptAt <= GF3044_WASM_INSTALL_RETRY_MS) {
      return;
    }
    gf3044GaugeInstallAttemptAt = now;
    void import("./gf3044-wasm-gauge-browser")
      .then((loader) => loader.installSharedGf3044Gauge())
      .catch(() => {});
  }

  private ensureGf3044CollisionInstall(): void {
    if (getSharedGf3044Collision()) return;
    const now = performance.now();
    if (now - gf3044CollisionInstallAttemptAt <= GF3044_WASM_INSTALL_RETRY_MS) return;
    gf3044CollisionInstallAttemptAt = now;
    void import("./gf3044-wasm-browser")
      .then((loader) => loader.installSharedGf3044Collision())
      .catch(() => {});
  }

  /**
   * Drop the legacy 2 ms accumulator remainder at a host suspension or
   * restart boundary. Without this, a sub-2 ms remainder from before a pause
   * or portrait gate could run once on the first resumed frame.
   */
  resetFrameAccumulator(): void {
    this.raceCoreRuntime?.resetFrameAccumulator();
    this.accumulatorSeconds = 0;
  }

  /**
   * Advance exactly one caller-timed substep. The GF3044 frame clock owns
   * accumulation, the 500 ms clamp and the 2 ms split; this path must not
   * also drain the legacy accumulator or duplicate time.
   *
   * A shorter trailing step is passed through unchanged (for example
   * 0.667 ms), while sizes above the native 2 ms boundary are rejected.
   */
  stepSubstep(deltaSeconds: number, input: VehicleInput = {}): VehicleState {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
      return this.state;
    }
    if (this.raceCoreRuntime) {
      try {
        this.raceCoreRuntime.stepSubstep(input);
      } catch {
        this.detachRaceCoreForFault("substep-exception");
      }
      if (this.raceCoreRuntime) {
        const evaluated = this.readRaceCoreFrame(true);
        if (evaluated) return KartVehicle.raceCoreState(evaluated.frame);
      }
    }
    if (deltaSeconds > FIXED_STEP_SECONDS + 1e-9) {
      throw new RangeError(
        `GF3044 frame clock step ${deltaSeconds * 1000} ms exceeds 2 ms`,
      );
    }
    this.accumulatorSeconds = 0;
    this.substep(
      input,
      false,
      Math.min(deltaSeconds, FIXED_STEP_SECONDS),
    );
    return this.state;
  }

  private ensureGf3044CoreShadowInstall(): void {
    if (getSharedGf3044CoreShadow()) return;
    const now = performance.now();
    if (
      now - gf3044CoreShadowInstallAttemptAt <= GF3044_WASM_INSTALL_RETRY_MS
    ) {
      return;
    }
    gf3044CoreShadowInstallAttemptAt = now;
    void import("./gf3044-core-shadow-browser")
      .then((loader) => loader.installSharedGf3044CoreShadow())
      .catch(() => {});
  }

  /**
   * Resolve the WASM kernel for this substep. Returns null (TS fallback)
   * when the experiment switch is off or the module has not been installed
   * yet; triggers a lazy browser install on first use.
   */
  private gf3044KernelForSubstep(): Gf3044VehicleKernel | null {
    if (this.configuration.gf3044WasmKernel !== true) return null;
    const shared = getSharedGf3044Kernel();
    if (!shared) {
      this.ensureGf3044KernelInstall();
      return null;
    }
    this.gf3044Kernel ??= new Gf3044VehicleKernel(shared);
    return this.gf3044Kernel;
  }

  /**
   * Resolve the A387C0 drivetrain WASM module for this substep. The
   * drivetrain has its own lazy-install throttle so a lateral first load
   * cannot starve it; a failed fetch retries after the retry pause.
   */
  private gf3044DrivetrainForSubstep(): Gf3044DrivetrainModule | null {
    if (this.configuration.gf3044WasmDrivetrain !== true) return null;
    const shared = getSharedGf3044Drivetrain();
    if (!shared) {
      this.ensureGf3044DrivetrainInstall();
      return null;
    }
    return shared;
  }

  /**
   * Resolve the 0xA35D60 drift-gauge module. Missing modules fall back to
   * the TS formula for that substep while the lazy browser install runs;
   * failed installs retry after the gauge's own retry pause.
   */
  private gf3044GaugeForSubstep(): Gf3044DriftGaugeKernel | null {
    if (this.configuration.gf3044WasmGauge !== true) return null;
    const shared = getSharedGf3044Gauge();
    if (!shared) {
      this.ensureGf3044GaugeInstall();
      return null;
    }
    this.gf3044GaugeKernel ??= new Gf3044DriftGaugeKernel(shared);
    return this.gf3044GaugeKernel;
  }

  private gf3044CoreShadowForSubstep(): Gf3044CoreShadow | null {
    if (this.configuration.gf3044CoreShadow !== true) return null;
    const shared = getSharedGf3044CoreShadow();
    if (!shared) {
      recordGf3044CoreShadowUnavailable();
      this.ensureGf3044CoreShadowInstall();
      return null;
    }
    this.gf3044CoreShadow ??= new Gf3044CoreShadow(shared);
    return this.gf3044CoreShadow;
  }

  /**
   * The TS path arms a mini-boost window on exit from manual drift or
   * automatic slip, given a forward entry and no live window.
   */
  private armGf3044MiniBoost(wasActiveOrSlipping: boolean): void {
    if (
      this.configuration.gf3044RoadForces === true &&
      this.driftState.entryWasForward &&
      wasActiveOrSlipping &&
      !this.driftState.inputActive &&
      !this.driftState.slipDetected &&
      this.elapsedSeconds >= this.miniBoostWindowUntil
    ) {
      this.miniBoostWindowUntil =
        this.elapsedSeconds + this.configuration.miniBoostWindow;
      this.driftState.entryWasForward = this.forwardSpeed > 0;
    }
  }

  /**
   * Native +0xad0 is a remaining-time float, decremented by 0xA36180
   * before the force step. TS keeps an absolute deadline, so the kernel
   * boundary converts it to the remaining seconds A39040 compares to zero.
   */
  private gf3044MiniBoostWindowRemaining(): number {
    if (!Number.isFinite(this.miniBoostWindowUntil)) return 0;
    return Math.max(0, this.miniBoostWindowUntil - this.elapsedSeconds);
  }

  /** Production TS lateral path, shared by fallback branches. */
  private tsLateralResponse(
    spec: VehicleTuning,
    gf3044RoadForces: boolean,
    assistDriftExit: boolean,
    worldSpeed: number,
    steerTarget: number,
    throttle: number,
    lateralMode: OriginalLateralMode,
  ): OriginalLateralOutput {
    return computeOriginalLateralResponse(
      {
        mass: spec.mass,
        maxSteerDegrees: spec.maxSteerDeg,
        steerConstraint: spec.steerConstraint,
        frontGripFactor: spec.frontGripFactor,
        rearGripFactor: spec.rearGripFactor,
        driftTriggerFactor: spec.driftTriggerFactor,
        driftSlipFactor: spec.driftSlipFactor,
        cornerDrawFactor: spec.cornerDrawFactor,
        driftLeanFactor: spec.driftLeanFactor,
        steerLeanFactor: spec.steerLeanFactor,
        heldDriftSteer: spec.heldDriftSteer,
      },
      {
        forwardVelocity: this.forwardSpeed,
        lateralVelocity: this.lateralVelocity,
        worldSpeed: gf3044RoadForces ? worldSpeed : undefined,
        yawRate: this.yawRate,
        steeringInput: steerTarget,
        forwardInput: throttle,
        previousSteerAngleRad: this.previousSteerAngle,
        driftInputActive: this.driftState.inputActive,
        driftRecovery: assistDriftExit
          ? (this.driftState.lingerTimer > 0 ? 1 : this.driftExitSteering?.steerWeight)
          : undefined,
        mode: lateralMode,
      },
    );
  }

  private substep(
    input: VehicleInput,
    finishCoast = false,
    stepSeconds = FIXED_STEP_SECONDS,
  ): void {
    const partialStep = stepSeconds;
    this.syncBodyVelocity();
    const throttle = finishCoast ? 0 : clamp(finiteOr(input.throttle, 0), 0, 1);
    const brake = finishCoast ? 0 : clamp(finiteOr(input.brake, 0), 0, 1);
    const steerTarget = clamp(finiteOr(input.steer, 0), -1, 1);
    const driftHeld = finishCoast ? false : input.drift === true;
    const boostHeld = finishCoast ? false : input.boost === true;
    const throttleDown = throttle > 0.01;
    const throttleEdge = throttleDown && !this.previousThrottleDown;
    const boostEdge = boostHeld && !this.previousBoostDown;
    const grounded = this.suspension?.grounded ?? true;
    const landed = grounded && this.airborneSeconds >= MIN_DRIFT_FLIGHT_SECONDS;
    this.updateFlightDrift(grounded, landed, driftHeld, finishCoast, partialStep);
    const frontContact = this.suspension?.frontContact ?? 1;
    const rearContact = this.suspension?.rearContact ?? 1;
    const tireContact = (frontContact + rearContact) / 2;
    const shadow = this.gf3044CoreShadowForSubstep();
    const collisionCountBefore = this.collisionCount;
    let hostWindowConsumed = false;
    let hostWindowClearedLowSpeed = false;
    let hostLatchSet = false;
    const hostWindowExpired = shadow !== null &&
      Number.isFinite(this.miniBoostWindowUntil) &&
      this.elapsedSeconds >= this.miniBoostWindowUntil &&
      this.gf3044ObservedExpiredWindow !== this.miniBoostWindowUntil;
    if (hostWindowExpired) this.gf3044ObservedExpiredWindow = this.miniBoostWindowUntil;

    const surface =
      this.surfaceSampler?.(this.x, this.z, this.routeProgress) ?? {};
    recordSurfaceSample(surface.surfaceMode);
    /* No shipped surface sampler maps track/material labels to a native
       A39040 mode yet. Keep the native-mode fallback at 0 unless the contact
       data supplies an explicit 0/1/2 value. */
    const surfaceMode =
      surface.surfaceMode === 0 ||
      surface.surfaceMode === 1 ||
      surface.surfaceMode === 2
        ? surface.surfaceMode
        : 0;
    const gripMultiplier = grounded ? Math.max(0, finiteOr(surface.grip, 1)) : 0;
    const dragMultiplier = Math.max(0, finiteOr(surface.drag, 1));
    const accelerationMultiplier = Math.max(
      0,
      finiteOr(surface.acceleration, 1),
    );
    const driftGaugeMultiplier = Math.max(
      0,
      finiteOr(surface.driftGauge, 1),
    );
    const boostCharge = finishCoast ? 0 : Math.max(0, finiteOr(surface.boostCharge, 0));

    if (!finishCoast) {
      this.updateGaugeInventory();
    }

    if (boostCharge > 0) {
      this.committedGauge = Math.min(
        this.configuration.driftMaxGauge,
        this.committedGauge +
          boostCharge * this.configuration.driftMaxGauge * partialStep,
      );
      this.updateGaugeInventory();
    }

    if (!throttleDown && this.boostKind === "drift") this.endBoost();
    if (Math.hypot(this.forwardSpeed, this.lateralVelocity) <
        this.configuration.driftStopSpeed) {
      hostWindowClearedLowSpeed = Number.isFinite(this.miniBoostWindowUntil) &&
        this.elapsedSeconds < this.miniBoostWindowUntil;
      this.miniBoostWindowUntil = -Infinity;
    }

    const inStartWindow =
      !finishCoast &&
      this.startAtSecondsValue !== null &&
      Math.abs(this.elapsedSeconds - this.startAtSecondsValue) <=
        this.configuration.startBoostWindow + 1e-9;
    const startBoostRequested = this.startBoostPrimed;
    this.startBoostPrimed = false;
    let startBoostTriggered = false;
    if (
      !finishCoast &&
      (startBoostRequested || (!this.startBoostUsesInputTime && throttleEdge && inStartWindow)) &&
      !this.startBoostConsumed &&
      this.boostRemainingValue <= 0
    ) {
      this.startBoostConsumed = true;
      this.beginBoost("start", this.configuration.startBoostDuration);
      startBoostTriggered = true;
    }

    if (
      !finishCoast &&
      boostEdge &&
      throttleDown &&
      (this.boostKind === "none" || this.boostKind === "drift") &&
      this.n2oChargesValue > 0
    ) {
      this.n2oChargesValue--;
      this.nitroCount++;
      this.beginBoost("nitro", this.configuration.boostDuration);
    } else if (!finishCoast && throttleEdge && this.boostKind === "none" &&
               this.elapsedSeconds < this.miniBoostWindowUntil) {
      this.miniBoostWindowUntil = -Infinity;
      hostWindowConsumed = true;
      this.miniBoostCount++;
      this.beginBoost("drift", this.configuration.miniBoostDuration);
    }

    const boostActive = this.boostRemainingValue > 0;
    const boostMultiplier = boostActive
      ? this.boostKind === "start"
        ? this.configuration.startBoostAccelFactor
        : this.boostKind === "nitro"
          ? (this.configuration.nitroBoostAccelFactor ?? this.configuration.boostAccelFactor)
          : this.configuration.boostAccelFactor
      : 1;

    const spec = this.configuration;
    const gf3044RoadForces = spec.gf3044RoadForces === true;
    const wasmKernel = this.gf3044KernelForSubstep();
    const surfaceSupported =
      wasmKernel?.supportsSurface(surfaceMode) ?? false;
    // A39040 re-evaluates automatic slip internally. Use the host grip mode
    // during touchdown and for broadside motion before the next drift input.
    const suppressLandingSlip = this.landingGrip || (this.landingNeedsDriftInput &&
      Math.abs(this.lateralVelocity) > Math.abs(this.forwardSpeed));
    const useWasmKernel = wasmKernel !== null && grounded && surfaceSupported && !suppressLandingSlip;
    if (spec.gf3044WasmKernel === true && grounded && !wasmKernel) {
      recordLateralUnavailable();
    } else if (wasmKernel && grounded && !surfaceSupported) {
      recordLateralRequest(surfaceMode);
      recordLateralUnsupported(surfaceMode);
    }
    /* P2-D: the A387C0 drivetrain stays behind its own switch so the
       `gf3044WasmKernel` A/B isolates the A39040 lateral kernel alone. */
    const useWasmDrivetrain =
      gf3044RoadForces && spec.gf3044WasmDrivetrain === true;
    const assistDriftExit = spec.assistDriftExit ?? true;
    let speed = this.planarSpeedValue;
    const linearVelocity = {
      x: this.velocityX,
      y: this.verticalSpeed,
      z: this.velocityZ,
    };
    const worldSpeed = Math.hypot(speed, linearVelocity.y);
    const previousPhase = this.driftPhaseValue;
    // B53610 selects traction before B53F80 updates slip for the tires.
    const previousSlip = this.driftState.slipDetected;
    const driftPressEdge = driftHeld && (!this.previousDriftHeld ||
      (landed && !this.nativeAirDriftCleared && !this.driftState.inputActive && !this.driftState.triggerActive));
    if (grounded) this.nativeAirDriftCleared = false;
    const driftReleaseEdge = !driftHeld && this.previousDriftHeld;
    const releasedActiveDrift = driftReleaseEdge && this.driftState.inputActive;

    if (driftReleaseEdge) {
      if (assistDriftExit && grounded &&
          this.driftState.inputActive && this.driftState.entryWasForward) {
        this.driftExitSteering = {
          acceptUntil: this.elapsedSeconds + DRIFT_EXIT_HANDOFF_SECONDS,
          direction: 0,
          steerWeight: 0,
          catchWeight: 0,
        };
      }
      setOriginalDriftInput(this.driftState, false, this.forwardSpeed);
      if (!grounded && releasedActiveDrift) this.driftReleasedInAir = true;
    }
    let wasActiveOrSlipping = false;
    if (grounded) {
      if (driftPressEdge && !startBoostTriggered && !(inStartWindow && throttleDown)) {
        setOriginalDriftInput(this.driftState, true, this.forwardSpeed);
        hostLatchSet = this.driftState.entryWasForward;
        if (this.driftState.triggerActive) {
          this.driftStartSeconds = this.elapsedSeconds;
          this.driftGaugeElapsed = 0;
        }
      }
      // A Shift release clears inputActive before this substep checks slip.
      // Retain the pre-release state for the TS mini-boost check.
      wasActiveOrSlipping =
        releasedActiveDrift || this.driftState.inputActive || previousSlip;
      // With the WASM kernel the slip re-evaluation, the low-speed clear and
      // the mini-boost arming run inside the kernel / after its outputs land.
      if (suppressLandingSlip) {
        this.driftState.slipDetected = false;
      } else if (!useWasmKernel) {
        updateOriginalDriftSlip(
          this.driftState,
          gf3044RoadForces
            ? Math.hypot(this.forwardSpeed, this.lateralVelocity)
            : speed,
          this.forwardSpeed,
          this.lateralVelocity,
        );
        this.armGf3044MiniBoost(wasActiveOrSlipping);
      }
    }

    const lateralMode: OriginalLateralMode = grounded
      ? originalLateralMode(this.driftState)
      : "grip";
    this.driftPhaseValue =
      lateralMode === "trigger"
        ? "trigger"
        : lateralMode === "drift"
          ? "active"
          : "none";
    if (this.driftPhaseValue !== "none" && this.driftStartSeconds === -Infinity) {
      this.driftStartSeconds = this.elapsedSeconds;
      this.driftGaugeElapsed = 0;
    }

    this.driftExitSteering = driftHeld || !grounded || speed <= spec.driftStopSpeed ? null : stepDriftExitSteering(
      this.driftExitSteering, this.elapsedSeconds, lateralMode,
      this.forwardSpeed, this.lateralVelocity, steerTarget,
    );
    // Original longitudinal force replacement: only automatic slip uses the
    // drift-escape force. A manual held drift keeps ForwardAccelForce.
    const driveForce = previousSlip
      ? spec.driftEscapeForce
      : spec.forwardAccel;
    const driveContact = boostActive
      ? 1
      : (gf3044RoadForces ? Number(grounded) : rearContact);
    const axes = bodyAxes(this.orientation);
    const normal = this.suspension?.groundNormal(this.yawValue) ?? WORLD_UP;
    // Ordinary traction follows the road tangent recovered at B53610.
    const traction = crossVec3(axes.right, normal);
    /* Stage 1 input: captured before the active A39040 call and shared by
       both the legacy kernel and the shadow. */
    const shadowWindowBefore = this.gf3044MiniBoostWindowRemaining();
    const shadowDriftEventBefore = shadow ? wasmKernel?.nativeDriftEvent() ?? 0 : 0;
    const shadowStart: Omit<
      Gf3044CoreShadowStepInput,
      "reference" | "gaugeForwardVelocity" | "gaugeLateralVelocity"
    > | null = shadow
      ? {
          step: this.gf3044CoreShadowStep,
          time: this.elapsedSeconds,
          dt: partialStep,
          throttle,
          brake,
          forwardVelocity: this.forwardSpeed,
          lateralVelocity: this.lateralVelocity,
          worldSpeed,
          yawRate: this.yawRate,
          mass: spec.mass,
          surfaceMode,
          steerTarget,
          maxSteerDeg: spec.maxSteerDeg,
          steerConstraint: spec.steerConstraint,
          frontGripFactor: spec.frontGripFactor,
          rearGripFactor: spec.rearGripFactor,
          driftTriggerFactor: spec.driftTriggerFactor,
          driftTriggerTime: spec.driftTrigTime,
          driftSlipFactor: spec.driftSlipFactor,
          driftLeanFactor: spec.driftLeanFactor,
          steerLeanFactor: spec.steerLeanFactor,
          cornerDrawFactor: spec.cornerDrawFactor,
          drift: { ...this.driftState },
          previousSteerAngleRad: this.previousSteerAngle,
          right: axes.right,
          normal,
          forwardDir: axes.forward,
          velocity: linearVelocity,
          grounded,
          accelerationMultiplier,
          boostMultiplier,
          driveForceN:
            (boostActive
              ? driveForce * boostMultiplier * driveContact
              : driveForce * driveContact) * accelerationMultiplier,
          brakeForceN: spec.backwardAccel * accelerationMultiplier,
          gripBrake: spec.gripBrake,
          slipBrake: spec.slipBrake,
          reverseReadySeconds: this.reverseReadySeconds,
          miniBoostLatch: this.driftState.entryWasForward ? 1 : 0,
          miniBoostWindowSeconds: shadowWindowBefore,
          driftEvent: shadowDriftEventBefore,
          hostWindowConsumed,
          hostWindowExpired,
          hostWindowClearedLowSpeed,
          hostLatchSet,
          gauge: {
            value: this.pendingGauge,
            elapsed: this.driftGaugeElapsed,
            max: spec.driftMaxGauge,
            latch188:
              !finishCoast && grounded && this.driftPhaseValue !== "none"
                ? 1
                : 0,
          },
        }
      : null;
    let shadowLateral: Gf3044CoreShadowLateralReference | null = null;
    let lateral: OriginalLateralOutput | Gf3044KernelLateralResult;
    if (useWasmKernel) {
      // The contact sampler provides the native mode when it has evidence;
      // track/material labels are not mapped. An incomplete mode row falls
      // back to lateral-physics.ts.
      const kernelStep = wasmKernel.step({
        mass: spec.mass,
        maxSteerDeg: spec.maxSteerDeg,
        steerConstraint: spec.steerConstraint,
        frontGripFactor: spec.frontGripFactor,
        rearGripFactor: spec.rearGripFactor,
        driftTriggerFactor: spec.driftTriggerFactor,
        driftTriggerTime: spec.driftTrigTime,
        driftSlipFactor: spec.driftSlipFactor,
        driftLeanFactor: spec.driftLeanFactor,
        steerLeanFactor: spec.steerLeanFactor,
        cornerDrawFactor: spec.cornerDrawFactor,
        steerTarget,
        throttle,
        forwardVelocity: this.forwardSpeed,
        lateralVelocity: this.lateralVelocity,
        yawRate: this.yawRate,
        worldSpeed,
        previousSteerAngleRad: this.previousSteerAngle,
        timeNowSeconds: this.elapsedSeconds,
        dt: partialStep,
        surfaceMode,
        drift: this.driftState,
        miniBoostWindowSeconds: shadowWindowBefore,
      });
      if (kernelStep) {
        Object.assign(this.driftState, kernelStep.drift);
        /* A39040 owns +0xad0: it arms 0.5 s on a latched drift release and
           clears the window on the surface-switch path. Keep the original
           deadline when the kernel passes a live window through unchanged so
           f32 conversion cannot extend it every substep. */
        const windowAfter = kernelStep.miniBoostWindowSeconds;
        const windowAfterLive =
          Number.isFinite(windowAfter) && windowAfter > 0;
        if (shadowWindowBefore === 0 && windowAfterLive) {
          this.miniBoostWindowUntil = this.elapsedSeconds + windowAfter;
        } else if (shadowWindowBefore > 0 && !windowAfterLive) {
          this.miniBoostWindowUntil = -Infinity;
        }
        lateral = kernelStep.lateral;
        if (shadow) shadowLateral = {
          path: "wasm",
          frontForce: kernelStep.lateral.frontForce,
          rearForce: kernelStep.lateral.rearForce,
          lateralForce:
            kernelStep.lateral.frontForce + kernelStep.lateral.rearForce,
          yawTorque:
            0.5 * kernelStep.lateral.frontForce -
            0.5 * kernelStep.lateral.rearForce,
          rollTorque: kernelStep.lateral.rollTorque,
          cornerDrawForwardForce:
            kernelStep.lateral.cornerDrawForwardForce,
          acc: kernelStep.acc,
          drift: { ...this.driftState },
          nativeState: {
            miniBoostLatch: kernelStep.miniBoostLatch,
            miniBoostWindow: kernelStep.miniBoostWindowSeconds,
            driftEvent: kernelStep.driftEvent,
          },
        };
      } else {
        this.armGf3044MiniBoost(wasActiveOrSlipping);
        lateral = this.tsLateralResponse(
          spec, gf3044RoadForces, assistDriftExit, worldSpeed,
          steerTarget, throttle, lateralMode,
        );
        if (shadow) shadowLateral = coreShadowLateralFromTs(
          lateral as OriginalLateralOutput,
          this.driftState,
        );
      }
    } else {
      lateral = this.tsLateralResponse(
        spec, gf3044RoadForces, assistDriftExit, worldSpeed,
        steerTarget, throttle, lateralMode,
      );
      if (shadow) shadowLateral = coreShadowLateralFromTs(
        lateral as OriginalLateralOutput,
        this.driftState,
      );
    }
    this.previousSteerAngle = lateral.nextPreviousSteerAngleRad;

    const contactGrip = gripMultiplier;
    // GF3044 A34B40 gates both tire forces on road support as a whole.
    // A39040 applies the axle coefficients without per-wheel contact scaling.
    const frontGrip = gf3044RoadForces ? contactGrip : frontContact * contactGrip;
    const rearGrip = gf3044RoadForces ? contactGrip : rearContact * contactGrip;
    const frontForce = lateral.frontForce * frontGrip;
    const rearForce = lateral.rearForce * rearGrip;
    const lateralForce = frontForce + rearForce;

    let bodyForwardForce = 0;
    // P2 wiring: the A387C0 WASM drivetrain replaces the TS drive / brake /
    // reverse-recovery terms when the experiment switch is on and the
    // kernel module has been installed. Drift/slip/boost phases, coasting
    // to a finish and airborne states fall back to the TS terms below.
    let wasmDrive: Gf3044DrivetrainResult | null = null;
    let shadowDrivetrain: Gf3044CoreShadowDrivetrainReference = {
      path: "fallback",
      force: null,
      reverseReadySeconds: null,
    };
    const drivetrainSkip = !grounded ? "airborne" : finishCoast ? "finishCoast" :
      this.driftExitSteering ? "driftExitSteering" : null;
    const drivetrainEligible = gf3044RoadForces && drivetrainSkip === null;
    if (useWasmDrivetrain && drivetrainSkip) {
      recordDrivetrainSkipped(drivetrainSkip);
    } else if (useWasmDrivetrain) {
      const drivetrain = this.gf3044DrivetrainForSubstep();
      if (drivetrain) {
        const driveN = boostActive
          ? driveForce * boostMultiplier * driveContact
          : driveForce * driveContact;
        wasmDrive = stepGf3044Drivetrain(drivetrain, {
          dt: partialStep,
          throttle,
          brake,
          forwardVelocity: this.forwardSpeed,
          lateralVelocity: this.lateralVelocity,
          worldSpeed: gf3044RoadForces ? worldSpeed : speed,
          mass: spec.mass,
          accelerationMultiplier,
          driveForceN: driveN,
          brakeForceN: spec.backwardAccel,
          gripBrake: spec.gripBrake,
          slipBrake: spec.slipBrake,
          right: axes.right,
          normal,
          forwardDir: axes.forward,
          up: axes.up,
          velocity: linearVelocity,
          grounded,
          reverseReadySeconds: this.reverseReadySeconds,
          driftInputActive: this.driftState.inputActive,
          slipDetected: previousSlip,
          boostActive,
          boostMultiplier,
        });
        if (wasmDrive) {
          this.reverseReadySeconds = wasmDrive.reverseReadySeconds;
          if (shadow) shadowDrivetrain = {
            path: "wasm",
            force: { ...wasmDrive.force },
            reverseReadySeconds: wasmDrive.reverseReadySeconds,
          };
        }
      } else {
        recordDrivetrainUnavailable();
      }
    }
    const tractionForce = wasmDrive
      ? 0
      : driveForce * throttle * boostMultiplier * accelerationMultiplier *
        driveContact;
    // P3563 B53610 restores forward travel once the kart has rotated past
    // zero while the accelerator is held. The restoring force is weight times
    // speed; outside a drift the native path caps the speed term at 5 m/s.
    if (!wasmDrive && throttleDown && this.forwardSpeed < 0) {
      const recoveryMagnitude = gf3044RoadForces ? worldSpeed : speed;
      const automaticSlip = gf3044RoadForces ? previousSlip : this.driftState.slipDetected;
      const recoverySpeed =
        this.driftState.inputActive || automaticSlip
          ? recoveryMagnitude
          : Math.min(recoveryMagnitude, spec.driftStopSpeed);
      bodyForwardForce += recoverySpeed * spec.mass * 9.8;
    }
    let brakeForce = NO_FORCE;
    if (wasmDrive) {
      brakeForce = NO_FORCE;
    } else if (finishCoast) {
      if (grounded && speed > 1e-6) {
        const alignment = this.forwardSpeed / speed;
        const magnitude = alignment > GF3044_BRAKE_ALIGNMENT
          ? spec.gripBrake
          : spec.slipBrake;
        // Never reverse velocity on a single substep while coasting to a stop.
        const maxRetardForce = (speed * spec.mass) / partialStep;
        const applied = Math.min(magnitude, maxRetardForce);
        brakeForce = {
          x: -(this.velocityX / speed) * applied,
          y: 0,
          z: -(this.velocityZ / speed) * applied,
        };
      }
    } else if (grounded && gf3044RoadForces) {
      brakeForce = this.gf3044BrakeForce(
        throttle, brake, linearVelocity, axes.up, traction, accelerationMultiplier, partialStep,
      );
    } else if (grounded && brake > 0) {
      if (speed > 0.5) {
        const alignment = this.forwardSpeed / Math.max(speed, 1e-6);
        const magnitude = alignment <= 0.8
          ? spec.slipBrake
          : spec.gripBrake;
        brakeForce = {
          x: -this.velocityX / speed * magnitude * brake,
          y: 0,
          z: -this.velocityZ / speed * magnitude * brake,
        };
      } else {
        bodyForwardForce -= spec.backwardAccel * brake * tireContact;
      }
    }
    if (lateralMode === "grip") {
      bodyForwardForce += lateral.cornerDrawForwardForce * contactGrip *
        accelerationMultiplier;
    }

    const directionJumpKernel = this.useWasmDirectionJump && this.directionJumpAt
      ? getSharedGf3044TrackMechanics()?.directionJump
      : undefined;
    if (grounded && this.directionJumpCooldown > 0) {
      if (directionJumpKernel) {
        this.directionJumpCooldown = directionJumpKernel.advanceCooldown(this.directionJumpCooldown, partialStep);
        this.directionJumpCounters.wasmCooldownSteps++;
      } else {
        this.directionJumpCooldown = advanceDirectionJumpCooldown(this.directionJumpCooldown, partialStep);
        this.directionJumpCounters.tsCooldownSteps++;
      }
    }
    const { support, jump } = this.computeSupport(
      axes, normal, partialStep,
      grounded && this.directionJumpCooldown === 0 ? this.directionJumpAt : null,
    );
    const exit = this.driftExitSteering;
    const catchSlip = exit && exit.catchWeight > 0 ? Math.atan2(this.lateralVelocity, this.forwardSpeed) : 0;
    const catchAmount = exit ? driftCatchWeight(exit, catchSlip) : 0;
    let driveX = axes.right.x * lateralForce + traction.x * tractionForce + axes.forward.x * bodyForwardForce;
    let driveZ = axes.right.z * lateralForce + traction.z * tractionForce + axes.forward.z * bodyForwardForce;
    if (catchAmount > 0) {
      const courseX = this.velocityX / Math.max(speed, 1);
      const courseZ = this.velocityZ / Math.max(speed, 1);
      const catchDrive = throttle * rearContact * spec.forwardAccel * accelerationMultiplier;
      const catchTurn = steerTarget * frontContact * contactGrip * spec.frontGripFactor * 9.8 * spec.mass;
      // Correct the path before the nose finishes rotating. A partial catch
      // needs more authority over travel direction than it does over yaw.
      const courseAmount = 1 - (1 - catchAmount) ** 3;
      driveX += (courseX * catchDrive + courseZ * catchTurn - driveX) * courseAmount;
      driveZ += (courseZ * catchDrive - courseX * catchTurn - driveZ) * courseAmount;
    }
    const linearForce = {
      x: driveX + support.force.x + brakeForce.x +
        (wasmDrive ? wasmDrive.force.x : 0),
      y:
        axes.right.y * lateralForce +
        traction.y * tractionForce +
        axes.forward.y * bodyForwardForce +
        support.force.y +
        brakeForce.y +
        (wasmDrive ? wasmDrive.force.y : 0) +
        ORIGINAL_WORLD_GRAVITY * spec.mass,
      z: driveZ + support.force.z + brakeForce.z +
        (wasmDrive ? wasmDrive.force.z : 0),
    };
    const drag = computeDrag(
      linearVelocity,
      this.angularVelocity,
      spec.airFriction,
      spec.dragFactor * dragMultiplier,
      grounded,
      1,
    );
    const attitude = this.nativeAttitude;
    const force = {
      x: linearForce.x + drag.force.x,
      y: linearForce.y + drag.force.y,
      z: linearForce.z + drag.force.z,
    };
    const nextVelocityX = this.velocityX + force.x / spec.mass * partialStep;
    const nextVelocityZ = this.velocityZ + force.z / spec.mass * partialStep;

    // Body-local torque: local +Y is up (yaw) and local +Z is forward (roll).
    // The native roll torque is stored about its local backwards axis, hence
    // the sign change when mapping it onto the Web body frame.
    const torque = {
      x: support.torque.x + drag.torque.x,
      y:
        0.5 * frontForce - 0.5 * rearForce +
        drag.torque.y,
      z:
        -lateral.rollTorque * contactGrip +
        support.torque.z +
        drag.torque.z,
    };
    const inverseInertia = inverseInertiaDiagonal(spec.mass);
    const settlingInFlight = this.driftFlight && this.airborneSeconds >= MIN_DRIFT_FLIGHT_SECONDS;
    if (!driftHeld && inverseInertia > 0 && (settlingInFlight || this.landingGrip)) {
      // Let pitch and roll converge to upright in flight and to the measured
      // contact normal on landing. This applies angular torque only.
      const tiltError = crossVec3(axes.up, grounded ? normal : WORLD_UP);
      const stiffness = FLIGHT_TILT_FREQUENCY ** 2;
      const damping = 2 * FLIGHT_TILT_FREQUENCY;
      torque.x += (stiffness * dotVec3(tiltError, axes.right) -
        damping * this.angularVelocity.x) / inverseInertia;
      torque.z += (stiffness * dotVec3(tiltError, axes.forward) -
        damping * this.angularVelocity.z) / inverseInertia;
      if (settlingInFlight) {
        // Align residual drift yaw to the direction of horizontal air travel.
        // This bounded angular correction adds no linear force or route target.
        const { forward, lateral } = this.horizontalTravel(nextVelocityX, nextVelocityZ);
        const slip = forward > 0 && speed > ORIGINAL_LOW_SPEED
          ? clamp(lateral / speed, -0.5, 0.5)
          : 0;
        torque.y += ((FLIGHT_YAW_FREQUENCY ** 2) * slip -
          2 * FLIGHT_YAW_FREQUENCY * this.angularVelocity.y) / inverseInertia;
      } else {
        torque.y -= LANDING_YAW_DAMPING * this.angularVelocity.y / inverseInertia;
      }
    }
    if (catchAmount > 0 && inverseInertia > 0) {
      const targetRate = clamp(catchSlip / 0.18, -4.7, 4.7);
      const authority = catchAmount * frontContact * contactGrip;
      torque.y += clamp((targetRate - this.yawRate) / 0.085, -70, 70) * authority / inverseInertia;
    }
    let nativePose = null;
    let clearNativeAirDrift = false;
    if (attitude?.ready && (!attitude.writing || (!jump && surfaceMode === 0))) {
      const contactMask = this.supportProbesValue.reduce((mask, wheel) => mask | (Number(wheel.active) << wheel.index), 0);
      const airborne = attitude.writing && !grounded;
      const supportRelative = attitude.writing && grounded;
      // GF3044 A3BA12 subtracts 30 * body omega when all four probes miss.
      // Keep Web's landing/released-drift corrections in the supplied torque.
      clearNativeAirDrift = airborne && contactMask === 0;
      const airDamping = clearNativeAirDrift ? 30 : 0;
      // Grounded Y is spring travel relative to the TS-selected deck. A
      // flight instead passes world Y and vertical speed to the sweep below.
      nativePose = attitude.step({
        position: { x: this.x, y: supportRelative ? this.supportDisplacement : this.y + this.supportDisplacement, z: this.z },
        axes,
        velocity: { x: this.velocityX, y: supportRelative ? this.supportSpeed : this.verticalSpeed, z: this.velocityZ },
        angularVelocity: this.angularVelocity,
        force: airborne ? { ...force, y: ORIGINAL_WORLD_GRAVITY * spec.mass + drag.force.y } : force,
        torque: airDamping ? {
          x: torque.x - this.angularVelocity.x * airDamping,
          y: torque.y - this.angularVelocity.y * airDamping,
          z: torque.z - this.angularVelocity.z * airDamping,
        } : torque,
        mass: spec.mass,
        inverseInertia,
        dt: partialStep,
        groundNormal: normal,
        grounded,
        contactMask,
      }) ?? null;
    }
    if (nativePose) {
      if (clearNativeAirDrift) {
        // A3B99C–A3B9BC clears +A74/+A7C/+A88 on the same unsupported
        // branch that adds angular damping. Keep +A78 linger and release
        // eligibility. A held key across contact cannot re-create the latch.
        this.driftState.inputActive = false;
        this.driftState.slipDetected = false;
        this.driftState.triggerActive = false;
        this.nativeAirDriftCleared = true;
      }
      this.velocityX = nativePose.velocity.x;
      this.velocityZ = nativePose.velocity.z;
      if (grounded) this.supportSpeed = nativePose.velocity.y;
    } else {
      this.velocityX = nextVelocityX;
      this.velocityZ = nextVelocityZ;
      if (grounded) this.supportSpeed += force.y / spec.mass * partialStep;
      this.angularVelocity = integrateAngularVelocity(this.angularVelocity, torque, inverseInertia, partialStep);
    }
    if (jump && this.suspension) {
      const before = { x: this.velocityX, y: this.verticalSpeed, z: this.velocityZ };
      const { nativeVelocity } = jump.contact;
      const { velocity: assigned, cooldown } = directionJumpKernel?.assign(nativeVelocity, this.directionJumpScaleFlag) ?? {
        velocity: directionJumpVelocity(nativeVelocity, this.directionJumpScaleFlag),
        cooldown: DIRECTION_JUMP_COOLDOWN,
      };
      if (directionJumpKernel) this.directionJumpCounters.wasmAssignments++;
      else this.directionJumpCounters.tsAssignments++;
      this.velocityX = assigned.x;
      this.velocityZ = assigned.z;
      this.supportSpeed = 0;
      this.supportDisplacement = 0;
      this.suspension.launch(assigned.y, Math.hypot(assigned.x, assigned.z));
      this.directionJumpCooldown = cooldown;
      this.lastDirectionJump = {
        count: (this.lastDirectionJump?.count ?? 0) + 1,
        time: this.elapsedSeconds,
        position: { x: this.x, y: this.y, z: this.z },
        wheel: jump.wheel,
        mesh: jump.contact.mesh,
        first: jump.contact.first,
        surface: jump.contact.surface,
        before,
        assigned,
        after: assigned,
      };
    }
    const pose = nativePose ?? integratePose(
      { x: this.x, y: this.supportDisplacement, z: this.z },
      this.orientation,
      { x: this.velocityX, y: this.supportSpeed, z: this.velocityZ },
      this.angularVelocity,
      partialStep,
    );
    const previousX = this.x;
    const previousZ = this.z;
    this.x = pose.position.x;
    if (grounded || !nativePose) this.supportDisplacement = pose.position.y;
    if (grounded) {
      const minimum = -ORIGINAL_REST_COMPRESSION * 2;
      const maximum = ORIGINAL_REST_COMPRESSION;
      if (this.supportDisplacement <= minimum) {
        this.supportDisplacement = minimum;
        this.supportSpeed = Math.max(0, this.supportSpeed);
      } else if (this.supportDisplacement >= maximum) {
        this.supportDisplacement = maximum;
        this.supportSpeed = Math.min(0, this.supportSpeed);
      }
    }
    this.z = pose.position.z;
    this.orientation = pose.orientation;
    this.angularVelocity = pose.angularVelocity;
    this.syncBodyVelocity();

    // The WASM kernel already decremented the trigger/linger timers inside
    // the force step; only the TS path re-steps them here.
    if (!useWasmKernel) {
      if (lateralMode === "trigger") {
        stepOriginalDriftTrigger(
          this.driftState,
          spec.driftTrigTime,
          partialStep,
        );
      } else if (lateralMode === "drift") {
        stepOriginalDriftLinger(this.driftState, partialStep);
      }
    }

    if (
      !finishCoast &&
      previousPhase !== "none" &&
      this.driftPhaseValue === "none" &&
      grounded
    ) {
      this.completeDrift();
    }

    speed = this.planarSpeedValue;
    if (grounded && speed < 0.15 && throttle === 0 && brake === 0) {
      this.velocityX = 0;
      this.velocityZ = 0;
      this.forwardSpeed = 0;
      this.lateralVelocity = 0;
      this.planarSpeedValue = 0;
      this.angularVelocity = { x: 0, y: 0, z: 0 };
      this.yawRate = 0;
    }

    let shadowGauge: Gf3044CoreShadowGaugeReference | null = null;
    if (!finishCoast && grounded && this.driftPhaseValue !== "none") {
      shadowGauge = this.fillDriftGauge(
        driftGaugeMultiplier * tireContact,
        partialStep,
        shadow !== null,
      );
      this.updateGaugeInventory();
    }
    if (shadow && shadowStart && shadowLateral) {
      shadow.step({
        ...shadowStart,
        step: this.gf3044CoreShadowStep,
        drivetrainEligible,
        gauge: {
          ...shadowStart.gauge,
          latch188: shadowGauge ? 1 : 0,
        },
        gaugeForwardVelocity: this.forwardSpeed,
        gaugeLateralVelocity: this.lateralVelocity,
        reference: {
          lateral: shadowLateral,
          drivetrain: shadowDrivetrain,
          gauge: shadowGauge,
        },
      });
      this.gf3044CoreShadowStep += 1;
    }

    this.updateRoute(
      steerTarget,
      previousX,
      previousZ,
      !finishCoast,
      partialStep,
      nativePose && !grounded ? { y: nativePose.position.y, velocity: nativePose.velocity.y } : undefined,
    );
    if (shadow && shadowStart && shadowLateral) {
      shadow.observeEvents(
        this.gf3044CoreShadowStep - 1,
        this.collisionCount > collisionCountBefore,
        this.suspension?.grounded ?? true,
        boostActive,
      );
    }
    if (jump && this.lastDirectionJump) {
      this.lastDirectionJump.after = { x: this.velocityX, y: this.verticalSpeed, z: this.velocityZ };
    }
    // KartSuspension supplies the ballistic height and speed during flight.
    if (this.suspension && !this.suspension.grounded) {
      this.supportDisplacement = 0;
      this.supportSpeed = 0;
    }
    this.syncBodyVelocity();

    if (this.boostRemainingValue > 0) {
      this.boostRemainingValue = Math.max(
        0,
        this.boostRemainingValue - partialStep,
      );
      if (this.boostRemainingValue === 0) {
        this.endBoost();
      }
    }

    if (!finishCoast) {
      this.elapsedSeconds += partialStep;
    }
    this.previousThrottleDown = throttleDown;
    this.previousDriftHeld = driftHeld;
    this.previousBoostDown = boostHeld;
  }

  /** GF3044 A38CB1–A39034 ordinary-road brake and reverse branch. */
  private gf3044BrakeForce(
    throttle: number,
    brake: number,
    velocity: Vec3,
    up: Vec3,
    traction: Vec3,
    accelerationMultiplier: number,
    deltaSeconds: number,
  ): Vec3 {
    if (throttle > 0) {
      this.reverseReadySeconds = 0;
      return NO_FORCE;
    }
    const nearStop = this.forwardSpeed >= -GF3044_REVERSE_SPEED &&
      (brake === 0
        ? this.forwardSpeed <= GF3044_REVERSE_SPEED
        : this.forwardSpeed < GF3044_REVERSE_SPEED);
    if (nearStop) {
      this.reverseReadySeconds = Math.fround(this.reverseReadySeconds + Math.fround(deltaSeconds));
    }
    if (brake === 0) return NO_FORCE;

    if (this.forwardSpeed < GF3044_REVERSE_SPEED) {
      if (this.forwardSpeed < -GF3044_REVERSE_SPEED) {
        this.reverseReadySeconds = 1;
      }
      if (this.reverseReadySeconds > GF3044_REVERSE_DELAY_SECONDS) {
        return scaleVec3(traction, -this.configuration.backwardAccel * accelerationMultiplier * brake);
      }
      if (Math.abs(this.lateralVelocity) < GF3044_STOP_LATERAL_SPEED) {
        this.velocityX = 0;
        this.velocityZ = 0;
        velocity.x = 0;
        velocity.z = 0;
        return NO_FORCE;
      }
    }

    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    if (speed === 0) return NO_FORCE;
    // Normalize before projecting. The projected vector retains its shorter
    // length on a rolled chassis or grade.
    const upShare = dotVec3(velocity, up);
    const direction = {
      x: (velocity.x - upShare * up.x) / speed,
      y: (velocity.y - upShare * up.y) / speed,
      z: (velocity.z - upShare * up.z) / speed,
    };
    const magnitude = dotVec3(direction, traction) > GF3044_BRAKE_ALIGNMENT
      ? this.configuration.gripBrake
      : this.configuration.slipBrake;
    return scaleVec3(direction, -magnitude * brake);
  }

  /**
   * Sample the four P3563 suspension supports. The spring force is applied
   * along the chassis up axis, not straight up; on a rolled chassis that
   * horizontal component is part of the original cornering response.
   */
  private computeSupport(
    axes: ReturnType<typeof bodyAxes>,
    normal: Vec3,
    stepSeconds: number,
    directionJumpAt: DirectionJumpProbe | null,
  ) {
    const samples: WheelSupportSample[] = [];
    const probes: SupportProbeSample[] = [];
    const points: (Vec3 | null)[] | null = this.nativeSupport?.ready ? [] : null;
    let jump: { contact: DirectionJumpContact; wheel: number } | null = null;
    let firstWheel = true;
    const normalProjection = dotVec3(axes.up, normal);
    const bodyY = this.y + this.supportDisplacement;
    const dimensions = this.configuration.supportDimensions ?? ORIGINAL_SUPPORT_DIMENSIONS;
    for (const [side, end] of ORIGINAL_WHEEL_SIGNS) {
      const right = side * dimensions.halfWidth * ORIGINAL_SUPPORT_PROBE_INSET;
      const forward = end * dimensions.halfLength * ORIGINAL_SUPPORT_PROBE_INSET;
      const wheelX = this.x + axes.right.x * right + axes.forward.x * forward;
      const wheelZ = this.z + axes.right.z * right + axes.forward.z * forward;
      const wheelY = bodyY + axes.right.y * right + axes.forward.y * forward;
      // The ray must reach from full droop to the bump stop. Using only the
      // rest compression here makes the road disappear as soon as the chassis
      // sags past 0.5 m, which then removes all support force.
      const ceiling = wheelY +
        ORIGINAL_REST_COMPRESSION * 2 * Math.max(0, axes.up.y);
      const groundY = this.probeGround
        ? this.probeGround(wheelX, wheelZ, wheelY, ceiling)
        : this.y;
      points?.push(groundY === null ? null : { x: wheelX, y: groundY, z: wheelZ });
      // Intersect the contact plane with the finite ray along body up. The
      // track height query chooses the deck and supplies a point on that plane.
      const distance = groundY === null || normalProjection <= 0
        ? -Infinity
        : (groundY - wheelY) * normal.y / normalProjection;
      // A wheel below the road is compressed, not inactive. Clamping at the
      // bump stop keeps a hard landing or a steep downhill from dropping the
      // support ray below the deck, where it can no longer see the road and
      // the chassis free-falls through the track.
      const active = distance >= -ORIGINAL_REST_COMPRESSION;
      if (directionJumpAt && firstWheel && active && groundY !== null) {
        firstWheel = false;
        const contact = directionJumpAt(wheelX, groundY, wheelZ, ceiling);
        if (contact) jump = { contact, wheel: samples.length };
      }
      const compression = active
        ? Math.max(
          0,
          Math.min(
            ORIGINAL_REST_COMPRESSION * 2,
            ORIGINAL_REST_COMPRESSION + distance,
          ),
        )
        : 0;
      probes.push({
        index: samples.length,
        side,
        end,
        active,
        compression,
        right,
        forward,
        position: { x: wheelX, y: wheelY, z: wheelZ },
      });
      samples.push({ active, compression, normal });
    }
    const support = computeOriginalSupportForces(
      axes,
      samples,
      this.supportCompressions,
      stepSeconds,
      dimensions,
    );
    this.nativeSupport?.observe({
      position: { x: this.x, y: bodyY, z: this.z }, up: axes.up, normal, points,
      dt: stepSeconds, mass: this.configuration.mass, dimensions, previous: this.supportCompressions,
      wasGrounded: this.supportProbesValue.some(wheel => wheel.active), samples, ts: support,
    });
    this.supportCompressions = samples.map(sample => sample.compression);
    this.supportProbesValue = probes;
    return { support, jump };
  }

  /**
   * Re-project the world velocity onto the physical body axes. The caches are
   * what the tire model, telemetry, and remaining gameplay systems consume.
   */
  private syncBodyVelocity(): void {
    const axes = bodyAxes(this.orientation);
    const verticalSpeed = this.verticalSpeed;
    this.forwardSpeed =
      this.velocityX * axes.forward.x + verticalSpeed * axes.forward.y + this.velocityZ * axes.forward.z;
    this.lateralVelocity =
      this.velocityX * axes.right.x + verticalSpeed * axes.right.y + this.velocityZ * axes.right.z;
    this.planarSpeedValue = Math.hypot(this.velocityX, this.velocityZ);
    this.yawValue = Math.atan2(axes.forward.x, axes.forward.z);
    this.yawRate = this.angularVelocity.y;
  }

  private horizontalTravel(vx = this.velocityX, vz = this.velocityZ) {
    const sin = Math.sin(this.yawValue);
    const cos = Math.cos(this.yawValue);
    return {
      forward: vx * sin + vz * cos,
      lateral: vx * cos - vz * sin,
    };
  }

  private updateFlightDrift(
    grounded: boolean, landed: boolean, driftHeld: boolean, finishCoast: boolean, dt: number,
  ): void {
    if (!grounded) {
      if (this.airborneSeconds === 0) {
        // Retain a manual drift through the first loss of support, including
        // its normal linger after releasing Shift on the approach.
        this.driftFlight = this.landingGrip || this.driftState.inputActive ||
          (this.driftState.entryWasForward && this.driftPhaseValue !== "none");
      }
      this.airborneSeconds += dt;
      return;
    }

    if (landed && this.driftFlight && !driftHeld && !finishCoast) {
      const releasedManualDrift = this.driftReleasedInAir || this.driftState.inputActive;
      setOriginalDriftInput(this.driftState, false, this.forwardSpeed);
      this.driftState.slipDetected = false;
      this.armGf3044MiniBoost(releasedManualDrift);
      this.completeDrift();
      this.landingGrip = true;
      this.landingNeedsDriftInput = true;
    } else if (this.landingGrip) {
      const { forward, lateral } = this.horizontalTravel();
      if (driftHeld || this.planarSpeedValue <= ORIGINAL_LOW_SPEED ||
        (forward > 0 && Math.abs(lateral) <= 0.12 * forward && Math.abs(this.yawRate) < 0.5)) {
        this.landingGrip = false;
      }
    }
    if (driftHeld) this.landingNeedsDriftInput = false;
    this.driftFlight = false;
    this.airborneSeconds = 0;
    this.driftReleasedInAir = false;
  }

  private beginBoost(kind: Exclude<BoostKind, "none">, duration: number): void {
    this.lastBoostKind = kind;
    this.boostStartedAt = this.elapsedSeconds;
    this.boostRemainingValue = Math.max(0, duration);
    this.boostKind = this.boostRemainingValue > 0 ? kind : "none";
    this.boostActivations++;
  }

  private endBoost(): void {
    this.boostKind = "none";
    this.boostRemainingValue = 0;
  }

  private completeDrift(): void {
    const gf3044RoadForces = this.configuration.gf3044RoadForces === true;
    if (!gf3044RoadForces && this.driftState.entryWasForward) {
      this.miniBoostWindowUntil =
        this.elapsedSeconds + this.configuration.miniBoostWindow;
    }
    const nextEntryWasForward = gf3044RoadForces && this.driftState.entryWasForward;
    const catchSteering = this.driftExitSteering?.catchWeight ? this.driftExitSteering : null;
    this.finishDrift();
    this.driftState.entryWasForward = nextEntryWasForward;
    this.driftExitSteering = catchSteering;
  }

  private finishDrift(): void {
    this.driftPhaseValue = "none";
    this.driftExitSteering = null;
    this.driftState = createOriginalDriftState();
    this.gf3044Kernel?.reset();
    this.driftGaugeElapsed = 0;
    this.driftStartSeconds = -Infinity;
    this.committedGauge = Math.min(
      this.configuration.driftMaxGauge,
      this.committedGauge + this.pendingGauge,
    );
    this.pendingGauge = 0;
    this.updateGaugeInventory();
  }

  private fillDriftGauge(
    surfaceMultiplier: number,
    deltaSeconds: number,
    shadow: boolean,
  ): Gf3044CoreShadowGaugeReference | null {
    const beforeGauge = this.pendingGauge;
    const beforeElapsed = this.driftGaugeElapsed;
    if (this.configuration.gf3044WasmGauge === true) {
      const kernel = this.gf3044GaugeForSubstep();
      if (kernel) {
        const result = kernel.step({
          dt: deltaSeconds,
          forwardVelocity: this.forwardSpeed,
          lateralVelocity: this.lateralVelocity,
          maxGauge: this.configuration.driftMaxGauge,
          elapsed: this.driftGaugeElapsed,
          gauge: this.pendingGauge,
          driftEvent: 1,
          /* +0x1cc state machine has no TS equivalent: neutral 0. */
          mode1cc: 0,
          /* Fill is only called inside an active drift session. */
          driftLatch188: 1,
          /* getter(+0xe00) gate: no TS equivalent, neutral 0. */
          stateE00: 0,
          /* Evidence-only native fields; the kernel never reads them. */
          perDriftCap6bc: 6000,
          driftCapB44: 1,
        });
        this.pendingGauge = result.gauge;
        this.driftGaugeElapsed = result.elapsed;
        if (!shadow) return null;
        return {
          path: "wasm",
          beforeGauge,
          beforeElapsed,
          afterGauge: this.pendingGauge,
          afterElapsed: this.driftGaugeElapsed,
          charge: result.charge,
          branch: result.branch,
          status: result.status,
          gated: result.gated,
        };
      }
      recordGaugeUnavailable();
      /* Missing WASM: use the TS formula for this substep, then retry. */
    }
    this.fillDriftGaugeTs(surfaceMultiplier, deltaSeconds);
    if (!shadow) return null;
    return {
      path: "ts",
      beforeGauge,
      beforeElapsed,
      afterGauge: this.pendingGauge,
      afterElapsed: this.driftGaugeElapsed,
      charge: this.pendingGauge - beforeGauge,
      branch: null,
      status: null,
      gated: null,
    };
  }

  /** Pre-WASM calibration path; unchanged when the switch is off. */
  private fillDriftGaugeTs(
    surfaceMultiplier: number,
    deltaSeconds: number,
  ): void {
    if (this.forwardSpeed < 0) return;

    this.driftGaugeElapsed += deltaSeconds;
    const elapsed = this.driftGaugeElapsed;
    const weight = elapsed < 0.2 ? 3 : elapsed < 0.5 ? 1.5 : 1 / (2 * elapsed);
    const charge =
      this.lateralVelocity *
      this.lateralVelocity *
      deltaSeconds *
      this.configuration.driftGaugeScale *
      weight *
      surfaceMultiplier;
    this.pendingGauge = Math.min(
      this.configuration.driftMaxGauge - this.committedGauge,
      this.pendingGauge + charge,
    );
  }

  private updateGaugeInventory(): void {
    if (
      this.n2oChargesValue >= this.configuration.n2oCapacity ||
      this.committedGauge + this.pendingGauge <
        this.configuration.driftMaxGauge
    ) {
      return;
    }
    this.n2oChargesValue++;
    this.committedGauge = 0;
    this.pendingGauge = 0;
    /* Native 0xA41C50 clears +0xaa0 when it banks +0xaac. */
    if (this.configuration.gf3044WasmGauge === true) {
      this.driftGaugeElapsed = 0;
    }
  }

  private updateRoute(
    steer: number,
    previousX: number,
    previousZ: number,
    recordStats = true,
    stepSeconds = FIXED_STEP_SECONDS,
    flight?: FlightProjection,
  ): void {
    if (this.wallContactAt) {
      const { vehicleHalfWidth, vehicleHalfLength, collisionCenterForward } = this.configuration;
      const offsetX = Math.sin(this.yawValue) * collisionCenterForward;
      const offsetZ = Math.cos(this.yawValue) * collisionCenterForward;
      // A second face can still overlap after clearing the first at a corner.
      for (let pass = 0; pass < 3; pass++) {
        const contact = this.wallContactAt(
          this.x + offsetX, this.y, this.z + offsetZ, this.yawValue, vehicleHalfWidth, vehicleHalfLength,
        );
        if (!contact || !(contact.depth > 0)) break;
        this.resolveWallContact(contact, steer, recordStats, stepSeconds);
      }
    }

    // Stop at the first top-side contact. Keep planar momentum for the next
    // substep, and measure route progress at the corrected position.
    const { suspension, probeGround, sweepGround } = this;
    let sweptFlight = false;
    if (suspension && probeGround && sweepGround && !suspension.grounded) {
      sweptFlight = true;
      this.y = suspension.step(this.x, this.y, this.z, this.yawValue,
        this.forwardSpeed, this.lateralVelocity, probeGround, stepSeconds, (nextY) => {
          const hit = sweepGround(previousX, this.y, previousZ, this.x, nextY, this.z);
          if (hit) {
            this.x = hit.x;
            this.z = hit.z;
          }
          return hit;
        }, flight);
    }

    if (this.routeValue !== null) {
      const sample = this.routeValue.nearest(
        this.x,
        this.z,
        this.routeSample?.segment,
        this.y,
      );
      this.routeSample = sample;
      this.routeProgress = sample.progress;
      this.lapProgressValue =
        this.routeValue.length > 1e-9
          ? clamp(sample.progress / this.routeValue.length, 0, 1)
          : 0;
      this.lateralOffsetValue = sample.lateral;

      if (
        recordStats &&
        this.previousRouteProgress !== null &&
        this.routeValue.length > 1e-9
      ) {
        const progressDelta = sample.progress - this.previousRouteProgress;
        const halfLength = this.routeValue.length * 0.5;
        if (progressDelta < -halfLength) {
          this.lapValue += 1;
        } else if (progressDelta > halfLength) {
          this.lapValue = Math.max(0, this.lapValue - 1);
        }
      }
      this.previousRouteProgress = sample.progress;

      if (this.wallContactAt === null && this.halfWidthSampler !== null) {
        const halfWidth = this.halfWidthSampler(
          sample.progress,
          this.x,
          this.z,
          sample,
        );
        const limit = Math.max(0, halfWidth - this.configuration.vehicleHalfWidth);
        const depth = Math.abs(sample.lateral) - limit;
        if (Number.isFinite(depth) && depth > 0) {
          const side = Math.sign(sample.lateral);
          this.resolveWallContact({
            normalX: -side * sample.rightX,
            normalZ: -side * sample.rightZ,
            depth,
          }, steer, recordStats);
          this.lateralOffsetValue = side * limit;
        }
      }
    }
    if (suspension && probeGround) {
      if (!sweptFlight) {
        this.y = suspension.step(this.x, this.y, this.z, this.yawValue,
          this.forwardSpeed, this.lateralVelocity, probeGround, stepSeconds, undefined, flight);
      }
    } else if (this.routeSample && this.followRouteHeightValue) {
      this.y = this.routeSample.y;
    }
  }

  private resolveWallContact(
    { normalX, normalZ, depth }: TrackWallContact,
    steer: number,
    recordStats = true,
    meshStepSeconds?: number,
  ): void {
    this.x += normalX * depth;
    this.z += normalZ * depth;

    const forwardX = Math.sin(this.yawValue);
    const forwardZ = Math.cos(this.yawValue);
    const normalForward = normalX * forwardX + normalZ * forwardZ;
    const normalRight = normalX * forwardZ - normalZ * forwardX;
    const closingSpeed = -(
      this.velocityX * normalX +
      this.velocityZ * normalZ
    );
    if (closingSpeed <= 0) return;

    if (recordStats && closingSpeed > 2.5 && this.elapsedSeconds - this.lastImpact > 0.45) {
      this.collisionCount++;
      this.impactSpeed = closingSpeed;
      this.lastImpact = this.elapsedSeconds;
      this.pendingGauge *= this.configuration.driftGaugePreserveOnImpact;
      if (
        this.configuration.gf3044RoadForces === true &&
        this.configuration.driftGaugePreserveOnImpact === 0
      ) {
        this.driftState.entryWasForward = false;
      }
    }
    let response = null;
    if (meshStepSeconds !== undefined && this.configuration.gf3044WasmCollision === true) {
      const module = getSharedGf3044Collision();
      if (module) {
        const axes = bodyAxes(this.orientation);
        response = stepGf3044StaticWall(module, {
          velocity: { x: this.velocityX, y: this.verticalSpeed, z: this.velocityZ },
          normal: { x: normalX, y: 0, z: normalZ },
          up: axes.up,
          right: axes.right,
          forward: axes.forward,
          dt: meshStepSeconds,
        });
      } else {
        this.ensureGf3044CollisionInstall();
      }
    }
    const countersteerTrial = this.wallCountersteerTrial && !response?.collision;
    if (response?.collision) {
      this.velocityX = response.velocity.x;
      this.velocityZ = response.velocity.z;
    } else {
      const reboundScale = countersteerTrial ? clamp(-normalForward, 0, 1) : 1;
      const restitution = closingSpeed > 1 ? this.configuration.wallRestitution * reboundScale : 0;
      const impulse = closingSpeed * (1 + restitution);
      this.velocityX += impulse * normalX;
      this.velocityZ += impulse * normalZ;
    }
    this.syncBodyVelocity();

    if (normalForward < 0) {
      const pinningNose = normalForward < -0.45 && this.planarSpeedValue < 3;
      if (steer !== 0 && (pinningNose || countersteerTrial)) {
        const direction = Math.sign(steer);
        const turnRate = Math.abs(steer) *
          (pinningNose ? 1.8 - 0.7 * normalForward : 1.35 - 0.55 * normalForward);
        const retainedTurn = countersteerTrial ? Math.abs(this.yawRate) * 0.5 : this.yawRate * direction;
        this.yawRate = direction * Math.max(retainedTurn, turnRate);
        this.angularVelocity.y = this.yawRate;
        return;
      }
      const turn = Math.abs(normalRight) < 0.02 || (-normalForward > 0.8 && steer !== 0)
        ? steer
        : Math.sign(normalRight);
      const yawImpulse = Math.min(1, closingSpeed) * -normalForward;
      this.yawRate = countersteerTrial
        ? this.yawRate * 0.72 + turn * yawImpulse * 0.18
        : this.yawRate + turn * yawImpulse * 0.45;
      this.angularVelocity.y = this.yawRate;
    }
  }
}
