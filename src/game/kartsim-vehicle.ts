import {
  AL,
  DrivingAction,
  DrivingInputAccumulator,
  createBodyParamSpec,
  quaternionFromMatrix,
  vehiclePhysicsParameters,
  vehicleVisualParameters,
  type DrivingTrack,
  type Vector3,
} from "@kartsim/physics";
import type { KartCatalogEntry, KartMeta, RouteSample } from "../types";
import { ORIGINAL_SUPPORT_DIMENSIONS } from "./contact-force";
import { GF3044_SUPPORT_GEOMETRY } from "./gf3044-support-geometry";
import { readKartSimCheckpoint, writeKartSimCheckpoint } from "./kartsim-checkpoint";
import type { SpeedChannelId } from "./kart-tuning";
import type { BoostKind, PhysicsSnapshot, VehicleInput, VehicleState } from "./vehicle";
import { FINISH_STOP_SPEED, START_BOOST_WINDOW } from "./vehicle-timing";

// KartSim numbers the two retro tables separately from the CN speed levels.
const speedLevels = {
  "cn-s7": ["国服", 7],
  "cn-s0": ["国服", 3],
  "cn-s1": ["国服", 0],
  "cn-s2": ["国服", 1],
  "cn-s3": ["国服", 2],
  "cn-s4": ["国服", 4],
  "cn-retro-rookie": ["国服复古", 1],
  "cn-retro-l3": ["国服复古", 2],
  "cn-retro-l2": ["国服复古", 3],
  "cn-retro-l1": ["国服复古", 4],
  "cn-retro-pro": ["国服复古", 5],
  "kr-retro-l3": ["韩服复古", 2],
} as const satisfies Record<SpeedChannelId, readonly [string, number]>;

type Kart = Pick<KartCatalogEntry, "id" | "engineGrade">;
type Meta = Pick<KartMeta, "parameters"> | null;

function createVehicle(kart: Kart, meta: Meta, channel: SpeedChannelId) {
  const [version, speed] = speedLevels[channel];
  const attributes = Object.entries(meta?.parameters ?? {}).map(([name, value]) => ({ name, value: String(value) }));
  const document = { body: { attributes } };
  const spec = createBodyParamSpec(document, speed, version);
  const visual = vehicleVisualParameters(document);
  const tuning = vehiclePhysicsParameters(spec, visual, kart.engineGrade ?? 0);
  const dimensions = GF3044_SUPPORT_GEOMETRY[kart.id] ?? ORIGINAL_SUPPORT_DIMENSIONS;
  const vehicle = new AL(tuning, {
    rawHalfWidth: dimensions.halfWidth,
    rawHalfLength: dimensions.halfLength,
    scaleX: 1,
    scaleY: 1,
    rawHeight: 1,
  });
  return { vehicle, dimensions };
}

function boostKind(code: number): BoostKind {
  switch (code) {
    case 1: return "start";
    case 2: return "drift";
    case 3:
    case 4:
    case 10: return "nitro";
    default: return "none";
  }
}

// AL uses zero as the uninitialized clock sentinel. Race time starts at zero.
const clockOriginMs = 10_000;

export class KartSimVehicle {
  readonly raceCoreActive = false;
  readonly lastCommittedRace = null;
  readonly source = "kartsim-body-param";
  readonly tuning;
  readonly physics: AL;
  private readonly input = new DrivingInputAccumulator();
  private startBoostConsumed = false;
  private boostHeld = false;
  private clockMs = clockOriginMs;
  private elapsedMs = 0;
  private currentBoost: BoostKind = "none";
  private lastBoost: BoostKind = "none";
  private boostStartedMs = 0;
  private boosts = 0;
  private miniBoosts = 0;
  private impactSpeed = 0;
  private progress = 0;
  private lapProgress = 0;
  private lap = 0;
  private lateralOffset = 0;

  constructor(
    readonly track: DrivingTrack,
    kart: Kart,
    meta: Meta,
    readonly channelId: SpeedChannelId,
    position: Vector3,
    yaw: number,
  ) {
    const { vehicle, dimensions } = createVehicle(kart, meta, channelId);
    this.physics = vehicle;
    this.tuning = {
      ...this.physics.tuning,
      supportDimensions: dimensions,
      vehicleHalfWidth: dimensions.halfWidth,
      vehicleHalfLength: dimensions.halfLength,
      startBoostWindow: START_BOOST_WINDOW,
      n2oCapacity: this.physics.tuning.speedSlotCapacity,
    };
    this.physics.reset(position.x, position.y, position.z, yaw);
    this.physics.settle(0.002, track);
    this.physics.synchronizeClock(this.clockMs);
  }

  get stepRemainderSeconds() {
    return (this.clockMs - Math.trunc(this.clockMs)) / 1000;
  }

  private checkpointState() {
    return {
      startBoostConsumed: this.startBoostConsumed, boostHeld: this.boostHeld,
      clockMs: this.clockMs, elapsedMs: this.elapsedMs,
      currentBoost: this.currentBoost, lastBoost: this.lastBoost,
      boostStartedMs: this.boostStartedMs, boosts: this.boosts, miniBoosts: this.miniBoosts,
      impactSpeed: this.impactSpeed, progress: this.progress, lapProgress: this.lapProgress,
      lap: this.lap, lateralOffset: this.lateralOffset,
    };
  }

  checkpoint(): Uint8Array {
    return writeKartSimCheckpoint(this.physics, this.input, this.checkpointState());
  }

  restore(bytes: Uint8Array): void {
    const host = this.checkpointState();
    readKartSimCheckpoint(bytes, this.physics, this.input, host);
    Object.assign(this, host);
  }

  primeStartBoost() {
    // A second in-window press can arrive after AL has finished the first boost.
    if (this.startBoostConsumed) return;
    this.physics.startRaceBooster();
    this.startBoostConsumed = true;
  }

  resetFrameAccumulator() {
    this.clockMs = Math.trunc(this.clockMs);
    this.physics.synchronizeClock(this.clockMs);
    this.releaseControls();
  }

  private releaseControls() {
    this.applyInput({});
    this.input.cancel();
    this.physics.cancelControls();
    this.boostHeld = false;
  }

  private dispatch(action: number, down: boolean) {
    this.input.dispatchOne({ action, down }, command => {
      this.physics.handleDrivingCommand(command, this.input.snapshot());
    });
  }

  private applyInput(keys: VehicleInput) {
    const { Forward, Reverse, SteerLeft, SteerRight, Drift, UseItemOrBooster } = DrivingAction;
    const input = this.input;
    const forward = !!keys.throttle;
    const reverse = !!keys.brake;
    if (forward !== !!input.forwardSource) this.dispatch(Forward, forward);
    if (reverse !== !!input.reverseSource) this.dispatch(Reverse, reverse);
    const steer = keys.steer ?? 0;
    if (input.leftHeld && steer <= 0) this.dispatch(SteerLeft, false);
    if (input.rightHeld && steer >= 0) this.dispatch(SteerRight, false);
    if (steer > 0 && !input.leftHeld) this.dispatch(SteerLeft, true);
    if (steer < 0 && !input.rightHeld) this.dispatch(SteerRight, true);
    if (!!keys.drift !== input.rawDriftHeld) this.dispatch(Drift, !!keys.drift);
    if (keys.boost && !this.boostHeld) this.dispatch(UseItemOrBooster, true);
    this.boostHeld = !!keys.boost;
  }

  step(seconds: number, keys: VehicleInput) {
    this.applyInput(keys);
    this.clockMs += seconds * 1000;
    const frame = this.physics.update(this.clockMs, this.input.snapshot(), this.track);
    this.elapsedMs += frame.elapsedMs;
    this.physics.updateModeInventory();
    this.impactSpeed = this.physics.consumeCollisionAudioStrength();
    const kind = boostKind(this.physics.runtime.physicsState);
    if (kind !== "none" && kind !== this.currentBoost) {
      this.lastBoost = kind;
      this.boostStartedMs = this.elapsedMs;
      this.boosts++;
      if (kind === "drift") this.miniBoosts++;
    }
    this.currentBoost = kind;
  }

  consumeResetRequest() {
    const surface = this.physics.consumeRailResetRequest();
    const collision = this.physics.consumeAutomaticResetRequest();
    return surface || collision;
  }

  resetPose(x: number, y: number, z: number, yaw: number, speed = 0) {
    const forward = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
    this.releaseControls();
    this.physics.beginResetInitiation(true);
    this.physics.completeCheckpointPose({ position: { x, y, z }, forward, up: { x: 0, y: 1, z: 0 } }, true);
    if (speed) {
      this.physics.body.linearVelocity = { x: forward.x * speed, y: 0, z: forward.z * speed };
    }
    this.physics.setFullPhysicsBypass(false);
    this.physics.restoreResetInteraction();
    this.physics.settle(0.002, this.track);
    this.currentBoost = boostKind(this.physics.runtime.physicsState);
  }

  setRouteProgress(sample: RouteSample, length: number, lap: number) {
    this.progress = sample.s;
    this.lapProgress = sample.s / length;
    this.lap = lap;
    this.lateralOffset = sample.lateral;
  }

  beginFinishCoast() {
    this.releaseControls();
    this.currentBoost = "none";
  }

  stepFinishCoast(seconds: number, steer: number, stopSpeed = FINISH_STOP_SPEED) {
    const { body, wheels, state } = this.physics;
    const direction = Math.sign(state.forwardSpeed);
    const parked = () => wheels.grounded && Math.hypot(state.vx, state.vz) <= stopSpeed;
    if (!parked() && seconds > 0) {
      this.clockMs += seconds * 1000;
      this.physics.update(this.clockMs, {
        ...this.input.snapshot(), rawSteer: steer, steer,
        forward: Number(direction < 0), reverse: Number(direction > 0),
      }, this.track);
    }
    const stopped = parked() || (wheels.grounded && direction * state.forwardSpeed < 0);
    if (stopped) {
      this.physics.completeCheckpointPose(body, true);
      this.physics.update(this.clockMs, this.input.snapshot(), this.track);
    }
    return { state: this.state, parked: stopped };
  }

  get physicsSnapshot(): PhysicsSnapshot {
    const { body, state } = this.physics;
    const { right, up, forward } = body;
    return {
      position: { ...body.position },
      velocity: { ...body.linearVelocity },
      angularVelocity: { ...body.angularVelocity },
      orientation: quaternionFromMatrix([
        { x: right.x, y: up.x, z: forward.x },
        { x: right.y, y: up.y, z: forward.y },
        { x: right.z, y: up.z, z: forward.z },
      ]),
      forwardSpeed: state.forwardSpeed, lateralSpeed: state.lateralSpeed,
      yawRate: state.yawRate, roll: Math.atan2(right.y, up.y),
    };
  }

  get state(): VehicleState {
    const { state, runtime, body, wheels } = this.physics;
    const { crashCount, boosterCount } = this.physics.timeAttackResultCounts();
    const roll = Math.atan2(body.right.y, body.up.y);
    const { hit } = wheels;
    return {
      x: state.x, y: state.y, z: state.z, yaw: state.heading,
      speed: state.forwardSpeed, lateralSpeed: state.lateralSpeed,
      planarSpeed: Math.hypot(state.vx, state.vz),
      worldSpeed: this.physics.displaySpeedKmh() / 3.6,
      velocity: { ...body.linearVelocity },
      roll, yawRate: state.yawRate, rollRate: body.angularVelocity.z,
      suspension: {
        grounded: wheels.grounded,
        frontContact: (Number(hit[0]) + Number(hit[1])) / 2,
        rearContact: (Number(hit[2]) + Number(hit[3])) / 2,
        verticalSpeed: state.vy,
        surfaceHeight: wheels.grounded ? state.y : null,
        pitch: Math.atan2(body.forward.y, Math.hypot(body.forward.x, body.forward.z)),
        roll, heave: 0,
        travel: wheels.compression.map(value => value - 0.5),
      },
      gauge: this.physics.mainGaugeRatio(),
      n2oCharges: state.nitro,
      drifting: state.drifting,
      driftPhase: !state.drifting ? "none" : runtime.triggerPhase ? "trigger" : runtime.activeDrift ? "active" : "decay",
      boosting: this.currentBoost !== "none",
      boostKind: this.currentBoost,
      lastBoostKind: this.lastBoost,
      boostCount: this.boosts,
      miniBoostCount: this.miniBoosts,
      nitroCount: boosterCount,
      collisionCount: crashCount,
      impactSpeed: this.impactSpeed,
      progress: this.progress,
      lapProgress: this.lapProgress,
      lap: this.lap,
      lateralOffset: this.lateralOffset,
      boostRemaining: this.currentBoost === "drift" ? runtime.driftLifecycleB44 : state.boostTime,
      boostElapsed: this.currentBoost === "none" ? 0 : (this.elapsedMs - this.boostStartedMs) / 1000,
      time: this.elapsedMs / 1000,
    };
  }
}
