// Compiled in KartSim's client/src so the bindings use the upstream types.
import { AL as Vehicle } from "./generated/driving.js";
import { cv } from "./generated/vehicle.js";
import { staticRoadIssue as validateRoad } from "./resources/track-road-descriptor";
import { queryTrackRay as raycast } from "./world/collision-routing";
import type { createVehicleBody, createVehicleState, createVehicleWheelRuntime, VehicleRuntime } from "./driving/initial-state";
import type { VehicleCollisionDimensions } from "./driving/construct-vehicle";
import type { VehiclePhysicsParameters, PhysicsParameterVisual } from "./driving/physics-parameters";
import type { DrivingInputEffect, DrivingInputSnapshot } from "./input/driving-input";
import type { BodyParamDocument } from "./physics/body-param";
import type { ClockSlices } from "./driving/frame-update";
import type { RoutePose } from "./driving/reset-runtime";
import type { CollisionTrack } from "./driving/track-collision";
import type { StaticTrackHit, StaticTrackSurface } from "./world/static-track-surface";
import type { Vector3 } from "./driving/continuous-motion";

export { DrivingAction, DrivingInputAccumulator, type DrivingInputSnapshot } from "./input/driving-input";
export { vehiclePhysicsParameters, type VehiclePhysicsParameters } from "./driving/physics-parameters";
export { createBodyParamSpec } from "./physics/body-param";
export { StaticTrackSurface, type StaticTrackHit, type StaticTrackTriangle } from "./world/static-track-surface";
export { triangleIntersectsOrientedBox, orientedBoxBounds, type OrientedBox } from "./driving/collision-geometry";
export { quaternionFromMatrix } from "./driving/orientation-math";
export type { CollisionBox } from "./driving/track-collision";
export type { Vector3 } from "./driving/continuous-motion";

export const staticRoadIssue: (descriptor: unknown) => string | undefined = validateRoad;
export const queryTrackRay: (world: { surface: StaticTrackSurface }, origin: Vector3,
  movement: Vector3, includeWalls: boolean) => StaticTrackHit | undefined = raycast;

export interface DrivingTrack extends CollisionTrack {
  rayQuery(origin: Vector3, movement: Vector3, includeWalls: boolean): StaticTrackHit | undefined;
}

// Only the generated JS class needs a typed boundary.
export interface AL {
  body: ReturnType<typeof createVehicleBody>;
  state: ReturnType<typeof createVehicleState>;
  wheels: ReturnType<typeof createVehicleWheelRuntime>;
  runtime: VehicleRuntime;
  tuning: VehiclePhysicsParameters;
  reset(x: number, y: number, z: number, heading: number): void;
  settle(seconds: number, track: DrivingTrack): void;
  synchronizeClock(nowMs: number): void;
  handleDrivingCommand(command: DrivingInputEffect, snapshot: DrivingInputSnapshot): void;
  update(nowMs: number, input: DrivingInputSnapshot, track: DrivingTrack): ClockSlices;
  updateModeInventory(): boolean;
  startRaceBooster(): void;
  cancelControls(): void;
  beginResetInitiation(immediate: boolean): boolean;
  completeCheckpointPose(frame: RoutePose, clearMotion: boolean): void;
  restoreResetInteraction(): void;
  setFullPhysicsBypass(value: boolean): void;
  syncPresentationFields(): void;
  consumeRailResetRequest(): boolean;
  consumeAutomaticResetRequest(): boolean;
  consumeCollisionAudioStrength(): number;
  timeAttackResultCounts(): { crashCount: number; boosterCount: number };
  mainGaugeRatio(): number;
  displaySpeedKmh(): number;
}

export const AL: new (tuning: VehiclePhysicsParameters, dimensions: VehicleCollisionDimensions) => AL = Vehicle;
export const vehicleVisualParameters: (document: BodyParamDocument) => PhysicsParameterVisual = cv;
