/**
 * Host binding for the single-owner GF3044 race core.
 *
 * When attached to a `KartVehicle`, this module becomes the only writer of
 * the simulation: frame stepping, vehicle pose, support, forces, collision,
 * camera, route progress, lap gates and finish. The TypeScript vehicle
 * kernel is bypassed and remains only as the fallback when the module is
 * unavailable or the explicit flag is off.
 */
import type { RoutePoint } from "../types";
import { ORIGINAL_SUPPORT_DIMENSIONS, type SupportDimensions } from "./contact-force";
import type { CoreTrackGeometry } from "./track-collision";
import type { CoreMechanicGeometry } from "./gf3044-track-mechanics-geometry";
import type { VehicleInput } from "./vehicle";

export interface Gf3044RaceCoreExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  gf3044RaceAbiVersion(): number;
  gf3044RaceConfigSize(): number;
  gf3044RaceStateSize(): number;
  gf3044RaceCameraSize(): number;
  gf3044RaceRaceSize(): number;
  gf3044RaceSessionOffset(): number;
  gf3044RaceStateOffset(): number;
  gf3044RaceCameraOffset(): number;
  gf3044RaceRaceStateOffset(): number;
  gf3044RaceConfigOffset(): number;
  gf3044RaceTrackOffset(): number;
  gf3044RaceTrackCapacity(): number;
  gf3044RaceRouteOffset(): number;
  gf3044RaceRouteCapacity(): number;
  gf3044RaceMechanicOffset(): number;
  gf3044RaceMechanicCapacity(): number;
  gf3044RaceMechanicCommit(count: number): number;
  gf3044RaceMechanicCount(): number;
  gf3044RaceMechanicStatus(): number;
  gf3044RaceMechanicBoostCount(): number;
  gf3044RaceMechanicDirectionJumpCount(): number;
  gf3044RaceMechanicDirectionJumpCooldown(): number;
  gf3044RaceEventOffset(): number;
  gf3044RaceEventCount(): number;
  gf3044RaceEventHead(): number;
  gf3044RaceReset(): number;
  gf3044RaceConfigCommit(): number;
  gf3044RaceTrackCommit(count: number): number;
  gf3044RaceRouteCommit(count: number, length: number, halfWidth: number): number;
  gf3044RaceSetPose(x: number, y: number, z: number, yaw: number): number;
  gf3044RaceSetPoseWithSpeed(
    x: number, y: number, z: number, yaw: number, speed: number,
  ): number;
  gf3044RacePrimeStartBoost(): number;
  gf3044RaceCancelStartBoost(): number;
  gf3044RacePrimeThrottleHeld(held: number): number;
  gf3044RaceSetRouteHint(index: number): number;
  gf3044RaceBeginFinishCoast(): number;
  gf3044RacePark(): number;
  gf3044RaceResetFrameAccumulator(): number;
  gf3044RaceQueueInput(
    atStep: number, throttle: number, brake: number, steer: number, drift: number, boost: number,
  ): number;
  gf3044RaceAdvanceReplay(elapsedMs: number): number;
  gf3044RaceReplayOffset(): number;
  gf3044RaceReplayStride(): number;
  gf3044RaceStepSubstep(
    throttle: number, brake: number, steer: number, drift: number, boost: number,
  ): number;
  gf3044RaceStepFrame(
    elapsedMs: number, throttle: number, brake: number, steer: number,
    drift: number, boost: number,
  ): number;
  gf3044RaceHash(): number;
  gf3044RaceTrackGridEntries(): number;
}

export interface Gf3044RaceTuning {
  mass: number;
  forwardAccel: number;
  backwardAccel: number;
  gripBrake: number;
  slipBrake: number;
  dragFactor: number;
  airFriction: number;
  boostAccelFactor: number;
  maxSteerDeg: number;
  steerConstraint: number;
  frontGripFactor: number;
  rearGripFactor: number;
  cornerDrawFactor: number;
  driftTriggerFactor: number;
  driftSlipFactor: number;
  driftEscapeForce: number;
  driftLeanFactor: number;
  steerLeanFactor: number;
  supportDimensions?: SupportDimensions;
  driftMaxGauge: number;
  driftGaugeScale: number;
  driftStopSpeed: number;
  driftTrigTime: number;
  miniBoostDuration: number;
  miniBoostWindow: number;
  boostDuration: number;
  startBoostDuration: number;
  startBoostWindow: number;
  wallRestitution: number;
  vehicleHalfWidth: number;
  vehicleHalfLength: number;
}

export interface Gf3044RaceRoute {
  points: readonly RoutePoint[];
  length: number;
  halfWidth: number;
}

export interface Gf3044RaceState {
  version: number;
  step: number;
  time: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  forwardSpeed: number;
  lateralSpeed: number;
  planarSpeed: number;
  worldSpeed: number;
  yaw: number;
  yawRate: number;
  roll: number;
  pitch: number;
  quatX: number;
  quatY: number;
  quatZ: number;
  quatW: number;
  angvelX: number;
  angvelY: number;
  angvelZ: number;
  gauge: number;
  gauge01: number;
  n2o: number;
  grounded: boolean;
  supportHeight: number;
  verticalSpeed: number;
  frontContact: number;
  rearContact: number;
  drifting: boolean;
  driftPhase: number;
  driftTime: number;
  driftSteer: number;
  boostRemaining: number;
  boostKind: number;
  boostCount: number;
  miniBoostCount: number;
  nitroCount: number;
  collisionCount: number;
  impactSpeed: number;
  resetCount: number;
  wheelTravel: readonly [number, number, number, number];
  steer: number;
  throttle: number;
  brake: number;
  driftPose: boolean;
  boostElapsed: number;
}

export interface Gf3044RaceCameraState {
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  upX: number;
  upY: number;
  upZ: number;
  fov: number;
  initialized: boolean;
  owner: number;
  yaw: number;
  distance: number;
}

export interface Gf3044RaceFrame {
  state: Gf3044RaceState;
  race: Gf3044RaceRaceState;
  camera: Gf3044RaceCameraState;
}

export type Gf3044RaceOutputFault =
  | "state-version"
  | "state-step"
  | "state-time"
  | "state-finite"
  | "state-quaternion"
  | "state-speed"
  | "race-finite"
  | "camera-uninitialized"
  | "camera-owner"
  | "camera-finite"
  | "camera-fov"
  | "camera-basis";

export interface Gf3044RaceRaceState {
  lap: number;
  lapsTarget: number;
  lapArmed: boolean;
  wrongWay: boolean;
  finished: boolean;
  finishCount: number;
  progress: number;
  lapProgress: number;
  lateralOffset: number;
  bestLap: number;
  lastLap: number;
  lapStart: number;
  finishTime: number;
  forward: readonly [number, number, number];
  up: readonly [number, number, number];
  right: readonly [number, number, number];
  routeX: number;
  routeY: number;
  routeZ: number;
  routeWidth: number;
  routeIndex: number;
  onRoad: boolean;
  routeHint: number;
  respawnCount: number;
  respawnX: number;
  respawnY: number;
  respawnZ: number;
  respawnYaw: number;
  offCourse: number;
}

export interface Gf3044RaceEvent {
  type: number;
  step: number;
  value: number;
  param: number;
}

export interface Gf3044RaceMechanicState {
  status: number;
  triangles: number;
  boostTriggers: number;
  directionJumpTriggers: number;
  directionJumpCooldown: number;
}

export interface Gf3044RaceCoreStats {
  abiVersion: number;
  frames: number;
  substeps: number;
  lastSteps: number;
  hash: number;
  trackTriangles: number;
  gridEntries: number;
  routePoints: number;
  trackLength: number;
  events: number;
  mechanicTriangles: number;
  mechanicStatus: number;
  mechanicBoostTriggers: number;
  mechanicDirectionJumpTriggers: number;
  mechanicDirectionJumpCooldown: number;
}

const V = {
  version: 0, step: 4, time: 8,
  x: 12, y: 16, z: 20,
  vx: 24, vy: 28, vz: 32,
  forwardSpeed: 36, lateralSpeed: 40, planarSpeed: 44, worldSpeed: 48,
  yaw: 52, yawRate: 56, roll: 60, pitch: 64,
  quatX: 68, quatY: 72, quatZ: 76, quatW: 80,
  angvelX: 84, angvelY: 88, angvelZ: 92,
  gauge: 96, gauge01: 100, n2o: 104, grounded: 108,
  supportHeight: 112, verticalSpeed: 116, frontContact: 120, rearContact: 124,
  drifting: 128, driftPhase: 132, driftTime: 136, driftSteer: 140,
  boostRemaining: 144, boostKind: 148, boostCount: 152, miniBoostCount: 156,
  nitroCount: 160, collisionCount: 164, impactSpeed: 168, resetCount: 172,
  wheelTravel: 176, steer: 192, throttle: 196, brake: 200, driftPose: 204,
  boostElapsed: 208,
} as const;

const C = {
  x: 0, y: 4, z: 8,
  targetX: 12, targetY: 16, targetZ: 20,
  upX: 24, upY: 28, upZ: 32,
  fov: 36, initialized: 40, owner: 44, yaw: 48, distance: 52,
} as const;

const R = {
  lap: 0, lapsTarget: 4, lapArmed: 8, wrongWay: 12, finished: 16, finishCount: 20,
  progress: 24, lapProgress: 28, lateralOffset: 32,
  bestLap: 36, lastLap: 40, lapStart: 44, finishTime: 48,
  forward: 52, up: 64, right: 76,
  routeX: 88, routeY: 92, routeZ: 96, routeWidth: 100,
  routeIndex: 104, onRoad: 108, routeHint: 112, respawnCount: 116,
  respawnX: 120, respawnY: 124, respawnZ: 128, respawnYaw: 132, offCourse: 136,
} as const;

const CONFIG = {
  version: 0, laps: 4, mass: 8, forwardAccel: 12, backwardAccel: 16,
  gripBrake: 20, slipBrake: 24, dragFactor: 28, airFriction: 32,
  boostAccelFactor: 36, maxSteerDeg: 40, driftMaxGauge: 44,
  driftGaugeScale: 48, driftStopSpeed: 52, driftTriggerTime: 56,
  miniBoostDuration: 60, miniBoostWindow: 64, boostDuration: 68,
  startBoostDuration: 72, startBoostWindow: 76, wallRestitution: 80,
  halfWidth: 84, halfLength: 88, gravity: 92, cameraDistance: 96,
  cameraHeight: 100, cameraFov: 104,
  steerConstraint: 108, frontGrip: 112, rearGrip: 116, cornerDrawFactor: 120,
  driftTriggerFactor: 124, driftSlipFactor: 128, driftEscapeForce: 132,
  driftLeanFactor: 136, steerLeanFactor: 140,
  supportHalfWidth: 144, supportHalfLength: 148,
} as const;

export const GF3044_RACE_CORE_ABI_VERSION = 2;
export const GF3044_RACE_REPLAY_STRIDE = 212 + 64 + 152;
export const GF3044_RACE_CAMERA_OWNER = 1;
export const GF3044_RACE_EVENT_TYPE = {
  collision: 1,
  landing: 2,
  boostStart: 3,
  boostDrift: 4,
  boostNitro: 5,
  lap: 6,
  wrongWayEnter: 7,
  wrongWayExit: 8,
  finish: 9,
  reset: 10,
  driftStart: 11,
  driftEnd: 12,
  gaugeFull: 13,
  boostPad: 14,
  directionJump: 15,
} as const;

export const GF3044_RACE_MECHANIC_STATUS = {
  boostPadLoaded: 0x1,
  directionJumpLoaded: 0x2,
  boostPadPlayerChainUnverified: 0x4,
  directionJumpVerticalUnverified: 0x8,
  railUnsupported: 0x10,
  movingUnsupported: 0x20,
  bchargeMappingUnverified: 0x40,
} as const;

function finite(values: readonly number[]) {
  return values.every(Number.isFinite);
}

/**
 * Host-side commit gate for the single-owner race core.
 *
 * Faults must be rejected before the host copies vehicle or camera state into
 * Three.js. This deliberately checks the complete public output, not only the
 * camera initialization bit: a single bad owner or non-finite field is enough
 * to make the TypeScript kernel the writer for the current frame.
 */
export function validateGf3044RaceFrame(
  frame: Gf3044RaceFrame,
  options: { camera?: boolean } = {},
): Gf3044RaceOutputFault | null {
  const { state, race } = frame;
  if (state.version !== GF3044_RACE_CORE_ABI_VERSION) return "state-version";
  if (!Number.isSafeInteger(state.step) || state.step < 0) return "state-step";
  if (!Number.isFinite(state.time) || state.time < 0) return "state-time";
  if (!finite([
    state.x, state.y, state.z,
    state.vx, state.vy, state.vz,
    state.forwardSpeed, state.lateralSpeed, state.planarSpeed, state.worldSpeed,
    state.yaw, state.yawRate, state.roll, state.pitch,
    state.quatX, state.quatY, state.quatZ, state.quatW,
    state.angvelX, state.angvelY, state.angvelZ,
    state.gauge, state.gauge01,
    state.supportHeight, state.verticalSpeed, state.frontContact, state.rearContact,
    state.driftTime, state.driftSteer, state.boostRemaining, state.impactSpeed,
    state.steer, state.throttle, state.brake, state.boostElapsed,
    ...state.wheelTravel,
  ])) return "state-finite";
  const quaternionLength = Math.hypot(
    state.quatX, state.quatY, state.quatZ, state.quatW,
  );
  if (!(quaternionLength > 0.5 && quaternionLength < 1.5)) {
    return "state-quaternion";
  }
  if (state.planarSpeed < 0 || state.worldSpeed < 0) return "state-speed";
  if (!finite([
    race.progress, race.lapProgress, race.lateralOffset,
    race.bestLap, race.lastLap, race.lapStart, race.finishTime,
    ...race.forward, ...race.up, ...race.right,
    race.routeX, race.routeY, race.routeZ, race.routeWidth,
    race.respawnX, race.respawnY, race.respawnZ, race.respawnYaw, race.offCourse,
  ])) return "race-finite";
  if (options.camera === false) return null;
  const { camera } = frame;
  if (!camera.initialized) return "camera-uninitialized";
  if (camera.owner !== GF3044_RACE_CAMERA_OWNER) return "camera-owner";
  if (!finite([
    camera.x, camera.y, camera.z,
    camera.targetX, camera.targetY, camera.targetZ,
    camera.upX, camera.upY, camera.upZ,
    camera.fov, camera.yaw, camera.distance,
  ])) return "camera-finite";
  if (!(camera.fov > 1 && camera.fov < 179)) return "camera-fov";
  const forwardX = camera.targetX - camera.x;
  const forwardY = camera.targetY - camera.y;
  const forwardZ = camera.targetZ - camera.z;
  const forwardLength = Math.hypot(forwardX, forwardY, forwardZ);
  const upLength = Math.hypot(camera.upX, camera.upY, camera.upZ);
  const crossX = forwardY * camera.upZ - forwardZ * camera.upY;
  const crossY = forwardZ * camera.upX - forwardX * camera.upZ;
  const crossZ = forwardX * camera.upY - forwardY * camera.upX;
  if (!(forwardLength > 0.01) || !(upLength > 0.5 && upLength < 2) ||
      !(Math.hypot(crossX, crossY, crossZ) > 0.001)) {
    return "camera-basis";
  }
  return null;
}

export class Gf3044RaceCoreRuntime {
  private view: DataView;
  private readonly stateOffset: number;
  private readonly cameraOffset: number;
  private readonly raceOffset: number;
  private readonly configOffset: number;
  private readonly trackOffset: number;
  private readonly routeOffset: number;
  private readonly mechanicOffset: number;
  private readonly eventOffset: number;
  private readonly trackCapacity: number;
  private readonly routeCapacity: number;
  private readonly mechanicCapacity: number;
  private lastEventStep = -1;
  private frames = 0;
  private substeps = 0;
  private lastSteps = 0;
  private trackTriangles = 0;
  private routePoints = 0;
  private trackLength = 0;
  private mechanicTriangles = 0;

  constructor(private readonly core: Gf3044RaceCoreExports) {
    const abi = core.gf3044RaceAbiVersion();
    if (abi !== GF3044_RACE_CORE_ABI_VERSION) {
      throw new Error(`GF3044 竞赛内核 ABI ${abi} 不受支持`);
    }
    if (core.gf3044RaceConfigSize?.() !== CONFIG.supportHalfLength + 4 ||
        core.gf3044RaceStateSize() !== 212 ||
        core.gf3044RaceCameraSize() !== 64 ||
        core.gf3044RaceRaceSize() !== 152) {
      throw new Error("GF3044 竞赛内核状态布局不匹配");
    }
    if (typeof core.gf3044RaceQueueInput !== "function" ||
        typeof core.gf3044RaceAdvanceReplay !== "function" ||
        typeof core.gf3044RaceReplayOffset !== "function" ||
        core.gf3044RaceReplayStride?.() !== GF3044_RACE_REPLAY_STRIDE) {
      throw new Error("GF3044 竞赛内核回放 ABI 不匹配");
    }
    if (typeof core.gf3044RaceMechanicOffset !== "function" ||
        typeof core.gf3044RaceMechanicCapacity !== "function" ||
        typeof core.gf3044RaceMechanicCommit !== "function" ||
        typeof core.gf3044RaceMechanicCount !== "function" ||
        typeof core.gf3044RaceMechanicStatus !== "function" ||
        typeof core.gf3044RaceMechanicBoostCount !== "function" ||
        typeof core.gf3044RaceMechanicDirectionJumpCount !== "function" ||
        typeof core.gf3044RaceMechanicDirectionJumpCooldown !== "function") {
      throw new Error("GF3044 竞赛内核缺少赛道机制 ABI");
    }
    this.view = new DataView(core.memory.buffer);
    this.stateOffset = core.gf3044RaceStateOffset();
    this.cameraOffset = core.gf3044RaceCameraOffset();
    this.raceOffset = core.gf3044RaceRaceStateOffset();
    this.configOffset = core.gf3044RaceConfigOffset();
    this.trackOffset = core.gf3044RaceTrackOffset();
    this.routeOffset = core.gf3044RaceRouteOffset();
    this.mechanicOffset = core.gf3044RaceMechanicOffset();
    this.eventOffset = core.gf3044RaceEventOffset();
    this.trackCapacity = core.gf3044RaceTrackCapacity();
    this.routeCapacity = core.gf3044RaceRouteCapacity();
    this.mechanicCapacity = core.gf3044RaceMechanicCapacity();
    core.gf3044RaceReset();
  }

  reset() {
    this.core.gf3044RaceReset();
    this.lastEventStep = -1;
    this.frames = 0;
    this.substeps = 0;
    this.lastSteps = 0;
    this.trackTriangles = 0;
    this.routePoints = 0;
    this.trackLength = 0;
    this.mechanicTriangles = 0;
  }

  configure(tuning: Gf3044RaceTuning, laps: number) {
    const v = this.view;
    const c = this.configOffset;
    v.setUint32(c + CONFIG.version, GF3044_RACE_CORE_ABI_VERSION, true);
    v.setUint32(c + CONFIG.laps, Math.max(1, Math.floor(laps)), true);
    v.setFloat32(c + CONFIG.mass, tuning.mass, true);
    v.setFloat32(c + CONFIG.forwardAccel, tuning.forwardAccel, true);
    v.setFloat32(c + CONFIG.backwardAccel, tuning.backwardAccel, true);
    v.setFloat32(c + CONFIG.gripBrake, tuning.gripBrake, true);
    v.setFloat32(c + CONFIG.slipBrake, tuning.slipBrake, true);
    v.setFloat32(c + CONFIG.dragFactor, tuning.dragFactor, true);
    v.setFloat32(c + CONFIG.airFriction, tuning.airFriction, true);
    v.setFloat32(c + CONFIG.boostAccelFactor, tuning.boostAccelFactor, true);
    v.setFloat32(c + CONFIG.maxSteerDeg, tuning.maxSteerDeg, true);
    v.setFloat32(c + CONFIG.steerConstraint, tuning.steerConstraint, true);
    v.setFloat32(c + CONFIG.frontGrip, tuning.frontGripFactor * 9.8, true);
    v.setFloat32(c + CONFIG.rearGrip, tuning.rearGripFactor * 9.8, true);
    v.setFloat32(c + CONFIG.cornerDrawFactor, tuning.cornerDrawFactor, true);
    v.setFloat32(c + CONFIG.driftTriggerFactor, tuning.driftTriggerFactor, true);
    v.setFloat32(c + CONFIG.driftSlipFactor, tuning.driftSlipFactor, true);
    v.setFloat32(c + CONFIG.driftEscapeForce, tuning.driftEscapeForce, true);
    v.setFloat32(c + CONFIG.driftLeanFactor, tuning.driftLeanFactor, true);
    v.setFloat32(c + CONFIG.steerLeanFactor, tuning.steerLeanFactor, true);
    const dimensions = tuning.supportDimensions ?? ORIGINAL_SUPPORT_DIMENSIONS;
    v.setFloat32(c + CONFIG.supportHalfWidth, dimensions.halfWidth, true);
    v.setFloat32(c + CONFIG.supportHalfLength, dimensions.halfLength, true);
    v.setFloat32(c + CONFIG.driftMaxGauge, tuning.driftMaxGauge, true);
    v.setFloat32(c + CONFIG.driftGaugeScale, tuning.driftGaugeScale, true);
    v.setFloat32(c + CONFIG.driftStopSpeed, tuning.driftStopSpeed, true);
    v.setFloat32(c + CONFIG.driftTriggerTime, tuning.driftTrigTime, true);
    v.setFloat32(c + CONFIG.miniBoostDuration, tuning.miniBoostDuration, true);
    v.setFloat32(c + CONFIG.miniBoostWindow, tuning.miniBoostWindow, true);
    v.setFloat32(c + CONFIG.boostDuration, tuning.boostDuration, true);
    v.setFloat32(c + CONFIG.startBoostDuration, tuning.startBoostDuration, true);
    v.setFloat32(c + CONFIG.startBoostWindow, tuning.startBoostWindow, true);
    v.setFloat32(c + CONFIG.wallRestitution, tuning.wallRestitution, true);
    v.setFloat32(c + CONFIG.halfWidth, tuning.vehicleHalfWidth, true);
    v.setFloat32(c + CONFIG.halfLength, tuning.vehicleHalfLength, true);
    v.setFloat32(c + CONFIG.gravity, 58.8, true);
    v.setFloat32(c + CONFIG.cameraDistance, 5.4, true);
    v.setFloat32(c + CONFIG.cameraHeight, 2.15, true);
    v.setFloat32(c + CONFIG.cameraFov, 62, true);
    if (this.core.gf3044RaceConfigCommit() !== 0) throw new Error("GF3044 竞赛内核车辆配置无效");
    this.refreshView();
  }

  loadTrack(geometry: CoreTrackGeometry) {
    if (geometry.count > this.trackCapacity) {
      throw new Error(`赛道碰撞三角形 ${geometry.count} 超出竞赛内核容量 ${this.trackCapacity}`);
    }
    this.refreshView();
    const v = this.view;
    for (let i = 0; i < geometry.count; i++) {
      const o = this.trackOffset + i * 64;
      for (let k = 0; k < 9; k++) {
        v.setFloat32(o + k * 4, geometry.vertices[i * 9 + k], true);
      }
      for (let k = 0; k < 3; k++) {
        v.setFloat32(o + 36 + k * 4, geometry.normals[i * 3 + k], true);
      }
      v.setInt32(o + 48, geometry.surfaces[i], true);
      v.setInt32(o + 52, geometry.kinds[i], true);
      v.setInt32(o + 56, 0, true);
      v.setInt32(o + 60, 0, true);
    }
    const committed = this.core.gf3044RaceTrackCommit(geometry.count);
    if (committed !== geometry.count) {
      throw new Error(`赛道碰撞提交失败 ${committed}`);
    }
    this.trackTriangles = geometry.count;
  }

  loadRoute(route: Gf3044RaceRoute) {
    if (route.points.length > this.routeCapacity) {
      throw new Error(`路线点 ${route.points.length} 超出竞赛内核容量 ${this.routeCapacity}`);
    }
    this.refreshView();
    const v = this.view;
    for (let i = 0; i < route.points.length; i++) {
      const point = route.points[i];
      const o = this.routeOffset + i * 32;
      v.setFloat32(o, point.p[0], true);
      v.setFloat32(o + 4, point.p[1], true);
      v.setFloat32(o + 8, point.p[2], true);
      v.setFloat32(o + 12, point.f[0], true);
      v.setFloat32(o + 16, point.f[1], true);
      v.setFloat32(o + 20, point.f[2], true);
      v.setFloat32(o + 24, point.s, true);
      v.setFloat32(o + 28, route.halfWidth, true);
    }
    const committed = this.core.gf3044RaceRouteCommit(
      route.points.length, route.length, route.halfWidth,
    );
    if (committed !== route.points.length) {
      throw new Error(`路线提交失败 ${committed}`);
    }
    this.routePoints = route.points.length;
    this.trackLength = route.length;
  }

  loadMechanics(geometry: CoreMechanicGeometry) {
    if (geometry.count > this.mechanicCapacity) {
      throw new Error(
        `赛道机关三角形 ${geometry.count} 超出竞赛内核容量 ${this.mechanicCapacity}`,
      );
    }
    if (geometry.vertices.length !== geometry.count * 9 ||
        geometry.normals.length !== geometry.count * 3 ||
        geometry.kinds.length !== geometry.count ||
        geometry.params.length !== geometry.count * 3) {
      throw new Error("赛道机关几何长度不匹配");
    }
    this.refreshView();
    const v = this.view;
    for (let i = 0; i < geometry.count; i++) {
      const o = this.mechanicOffset + i * 64;
      for (let k = 0; k < 9; k++) {
        v.setFloat32(o + k * 4, geometry.vertices[i * 9 + k], true);
      }
      for (let k = 0; k < 3; k++) {
        v.setFloat32(o + 36 + k * 4, geometry.normals[i * 3 + k], true);
      }
      v.setInt32(o + 48, geometry.kinds[i], true);
      for (let k = 0; k < 3; k++) {
        v.setFloat32(o + 52 + k * 4, geometry.params[i * 3 + k], true);
      }
    }
    const committed = this.core.gf3044RaceMechanicCommit(geometry.count);
    if (committed !== geometry.count) {
      throw new Error(`赛道机关提交失败 ${committed}`);
    }
    this.mechanicTriangles = geometry.count;
  }

  setPose(x: number, y: number, z: number, yaw: number, speed = 0) {
    if (speed !== 0) this.core.gf3044RaceSetPoseWithSpeed(x, y, z, yaw, speed);
    else this.core.gf3044RaceSetPose(x, y, z, yaw);
  }

  primeStartBoost() {
    this.core.gf3044RacePrimeStartBoost();
  }

  cancelStartBoost() {
    this.core.gf3044RaceCancelStartBoost();
  }

  primeThrottleHeld(held: boolean) {
    this.core.gf3044RacePrimeThrottleHeld(held ? 1 : 0);
  }

  beginFinishCoast() {
    this.core.gf3044RaceBeginFinishCoast();
  }

  park() {
    this.core.gf3044RacePark();
  }

  resetFrameAccumulator() {
    this.core.gf3044RaceResetFrameAccumulator();
  }

  setRouteHint(index: number) {
    this.core.gf3044RaceSetRouteHint(index);
  }

  queueReplayInput(atStep: number, input: VehicleInput) {
    if (!Number.isInteger(atStep) || atStep < 0 || atStep > 0x7fffffff) {
      throw new RangeError("回放子步超出范围");
    }
    const result = this.core.gf3044RaceQueueInput(
      atStep, input.throttle ?? 0, input.brake ?? 0, input.steer ?? 0,
      input.drift ? 1 : 0, input.boost ? 1 : 0,
    );
    if (result === -1) throw new RangeError("回放输入子步已过期或顺序错误");
    if (result === -2) throw new RangeError("回放输入包含非有限量");
    if (result !== 0) throw new RangeError("回放输入队列已满");
  }

  advanceReplay(deltaSeconds: number): Uint8Array {
    const steps = this.core.gf3044RaceAdvanceReplay(deltaSeconds * 1000);
    this.recordFrame(steps);
    return new Uint8Array(
      this.core.memory.buffer, this.core.gf3044RaceReplayOffset(), steps * GF3044_RACE_REPLAY_STRIDE,
    ).slice();
  }

  private recordFrame(steps: number) {
    this.frames += 1;
    this.substeps += steps;
    this.lastSteps = steps;
  }

  stepFrame(deltaSeconds: number, input: VehicleInput) {
    const steps = this.core.gf3044RaceStepFrame(
      deltaSeconds * 1000,
      input.throttle ?? 0,
      input.brake ?? 0,
      input.steer ?? 0,
      input.drift ? 1 : 0,
      input.boost ? 1 : 0,
    );
    this.recordFrame(steps);
    return steps;
  }

  stepSubstep(input: VehicleInput) {
    this.core.gf3044RaceStepSubstep(
      input.throttle ?? 0,
      input.brake ?? 0,
      input.steer ?? 0,
      input.drift ? 1 : 0,
      input.boost ? 1 : 0,
    );
    this.substeps += 1;
    this.lastSteps = 1;
  }

  readState(): Gf3044RaceState {
    this.refreshView();
    const v = this.view;
    const o = this.stateOffset;
    const f = (offset: number) => v.getFloat32(o + offset, true);
    const i = (offset: number) => v.getInt32(o + offset, true);
    return {
      version: i(V.version),
      step: i(V.step),
      time: f(V.time),
      x: f(V.x), y: f(V.y), z: f(V.z),
      vx: f(V.vx), vy: f(V.vy), vz: f(V.vz),
      forwardSpeed: f(V.forwardSpeed),
      lateralSpeed: f(V.lateralSpeed),
      planarSpeed: f(V.planarSpeed),
      worldSpeed: f(V.worldSpeed),
      yaw: f(V.yaw), yawRate: f(V.yawRate), roll: f(V.roll), pitch: f(V.pitch),
      quatX: f(V.quatX), quatY: f(V.quatY), quatZ: f(V.quatZ), quatW: f(V.quatW),
      angvelX: f(V.angvelX), angvelY: f(V.angvelY), angvelZ: f(V.angvelZ),
      gauge: f(V.gauge), gauge01: f(V.gauge01), n2o: i(V.n2o),
      grounded: i(V.grounded) !== 0,
      supportHeight: f(V.supportHeight),
      verticalSpeed: f(V.verticalSpeed),
      frontContact: f(V.frontContact),
      rearContact: f(V.rearContact),
      drifting: i(V.drifting) !== 0,
      driftPhase: i(V.driftPhase),
      driftTime: f(V.driftTime),
      driftSteer: f(V.driftSteer),
      boostRemaining: f(V.boostRemaining),
      boostKind: i(V.boostKind),
      boostCount: i(V.boostCount),
      miniBoostCount: i(V.miniBoostCount),
      nitroCount: i(V.nitroCount),
      collisionCount: i(V.collisionCount),
      impactSpeed: f(V.impactSpeed),
      resetCount: i(V.resetCount),
      wheelTravel: [
        f(V.wheelTravel), f(V.wheelTravel + 4),
        f(V.wheelTravel + 8), f(V.wheelTravel + 12),
      ],
      steer: f(V.steer), throttle: f(V.throttle), brake: f(V.brake),
      driftPose: i(V.driftPose) !== 0,
      boostElapsed: f(V.boostElapsed),
    };
  }

  readCamera(): Gf3044RaceCameraState {
    this.refreshView();
    const v = this.view;
    const o = this.cameraOffset;
    const f = (offset: number) => v.getFloat32(o + offset, true);
    const i = (offset: number) => v.getInt32(o + offset, true);
    return {
      x: f(C.x), y: f(C.y), z: f(C.z),
      targetX: f(C.targetX), targetY: f(C.targetY), targetZ: f(C.targetZ),
      upX: f(C.upX), upY: f(C.upY), upZ: f(C.upZ),
      fov: f(C.fov),
      initialized: i(C.initialized) !== 0,
      owner: i(C.owner),
      yaw: f(C.yaw),
      distance: f(C.distance),
    };
  }

  readFrame(): Gf3044RaceFrame {
    return {
      state: this.readState(),
      race: this.readRace(),
      camera: this.readCamera(),
    };
  }

  readRace(): Gf3044RaceRaceState {
    this.refreshView();
    const v = this.view;
    const o = this.raceOffset;
    const f = (offset: number) => v.getFloat32(o + offset, true);
    const i = (offset: number) => v.getInt32(o + offset, true);
    return {
      lap: i(R.lap),
      lapsTarget: i(R.lapsTarget),
      lapArmed: i(R.lapArmed) !== 0,
      wrongWay: i(R.wrongWay) !== 0,
      finished: i(R.finished) !== 0,
      finishCount: i(R.finishCount),
      progress: f(R.progress),
      lapProgress: f(R.lapProgress),
      lateralOffset: f(R.lateralOffset),
      bestLap: f(R.bestLap),
      lastLap: f(R.lastLap),
      lapStart: f(R.lapStart),
      finishTime: f(R.finishTime),
      forward: [f(R.forward), f(R.forward + 4), f(R.forward + 8)],
      up: [f(R.up), f(R.up + 4), f(R.up + 8)],
      right: [f(R.right), f(R.right + 4), f(R.right + 8)],
      routeX: f(R.routeX), routeY: f(R.routeY), routeZ: f(R.routeZ),
      routeWidth: f(R.routeWidth),
      routeIndex: i(R.routeIndex),
      onRoad: i(R.onRoad) !== 0,
      routeHint: i(R.routeHint),
      respawnCount: i(R.respawnCount),
      respawnX: f(R.respawnX), respawnY: f(R.respawnY),
      respawnZ: f(R.respawnZ), respawnYaw: f(R.respawnYaw),
      offCourse: f(R.offCourse),
    };
  }

  /**
   * New events since the previous call. The ring is capped at 128; callers
   * drain once per rendered frame.
   */
  drainEvents(): Gf3044RaceEvent[] {
    this.refreshView();
    const v = this.view;
    const count = this.core.gf3044RaceEventCount();
    const head = this.core.gf3044RaceEventHead();
    const events: Gf3044RaceEvent[] = [];
    const total = Math.min(count, 128);
    for (let i = 0; i < total; i++) {
      const index = (head - total + i + 128) % 128;
      const o = this.eventOffset + index * 16;
      const event = {
        type: v.getUint32(o, true),
        step: v.getUint32(o + 4, true),
        value: v.getFloat32(o + 8, true),
        param: v.getFloat32(o + 12, true),
      };
      if (event.step > this.lastEventStep) events.push(event);
    }
    if (events.length) this.lastEventStep = events[events.length - 1].step;
    return events;
  }

  hash() {
    return this.core.gf3044RaceHash() >>> 0;
  }

  mechanicState(): Gf3044RaceMechanicState {
    return {
      status: this.core.gf3044RaceMechanicStatus() >>> 0,
      triangles: this.core.gf3044RaceMechanicCount(),
      boostTriggers: this.core.gf3044RaceMechanicBoostCount(),
      directionJumpTriggers: this.core.gf3044RaceMechanicDirectionJumpCount(),
      directionJumpCooldown: this.core.gf3044RaceMechanicDirectionJumpCooldown(),
    };
  }

  stats(): Gf3044RaceCoreStats {
    const mechanics = this.mechanicState();
    return {
      abiVersion: GF3044_RACE_CORE_ABI_VERSION,
      frames: this.frames,
      substeps: this.substeps,
      lastSteps: this.lastSteps,
      hash: this.hash(),
      trackTriangles: this.trackTriangles,
      gridEntries: this.core.gf3044RaceTrackGridEntries(),
      routePoints: this.routePoints,
      trackLength: this.trackLength,
      events: this.core.gf3044RaceEventCount(),
      mechanicTriangles: this.mechanicTriangles,
      mechanicStatus: mechanics.status,
      mechanicBoostTriggers: mechanics.boostTriggers,
      mechanicDirectionJumpTriggers: mechanics.directionJumpTriggers,
      mechanicDirectionJumpCooldown: mechanics.directionJumpCooldown,
    };
  }

  private refreshView() {
    if (this.view.buffer !== this.core.memory.buffer) {
      this.view = new DataView(this.core.memory.buffer);
    }
  }
}

let shared: Gf3044RaceCoreRuntime | null = null;

export function bindGf3044RaceCore(exports: WebAssembly.Exports): Gf3044RaceCoreRuntime {
  return new Gf3044RaceCoreRuntime(exports as Gf3044RaceCoreExports);
}

export function setSharedGf3044RaceCore(core: Gf3044RaceCoreRuntime | null) {
  shared = core;
}

export function getSharedGf3044RaceCore(): Gf3044RaceCoreRuntime | null {
  return shared;
}
