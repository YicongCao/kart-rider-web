import type { Gf3044RaceFrame } from "../../game/gf3044-race-core";
import { KARTSIM_CHECKPOINT_BYTES } from "../../game/kartsim-checkpoint";
import type { KartSimRoad } from "../../game/kartsim-track";
import type { KartCatalogEntry, KartMeta } from "../../types";
import type { Pose } from "./scene";

export const MAX_SEATS = 8;
export const COUNTDOWN_MS = 3200;
export const PROTECTION_STEPS = 500;
export const CP3_BYTES = 552;
export const CP4_BYTES = CP3_BYTES + KARTSIM_CHECKPOINT_BYTES;
export const MP_RULES = "mp-v2/kartsim/cn-s7/2ms/trk2/cp4/wire4";

export function checkpointSize(version: number) {
  if (version === 4) return CP4_BYTES;
  if (version === 3) return CP3_BYTES;
  throw Error("Invalid multiplayer checkpoint version");
}

export type Seat = number;

export interface Entry {
  seat: Seat;
  grid: number;
  kartId: string;
  kartHash: string;
}

export interface RaceSpec {
  buildId: string;
  specId: string;
  raceId: string;
  trackId: string;
  sceneHash: string;
  channel: "cn-s7";
  laps: number;
  entries: readonly Entry[];
}

export interface PackManifest {
  version: 2;
  buildId: string;
  wasm: string;
  scene: string;
  karts: string;
  simulation: string;
  rules: string;
  tracks: { id: string; name: string; hash: string; laps: number; bytes: number; url: string }[];
  vehicles: { id: string; name: string; hash: string; modelUrl: string }[];
  configUrl: string;
  wasmUrl: string;
}

export interface TrackScene {
  hash: string;
  laps: number;
  points: number;
  triangles: number;
  length: number;
  halfWidth: number;
  gridEntries: number;
  route: Uint8Array;
  track: Uint8Array;
  mechanics: Uint8Array;
  kartSimRoads: KartSimRoad[];
  starts: Pose[];
  resets: Pose[];
}

export interface KartConfig {
  hash: string;
  bytes: Uint8Array;
  kart: Pick<KartCatalogEntry, "id" | "engineGrade">;
  meta: Pick<KartMeta, "parameters"> | null;
}

export interface SimulationOptions {
  engine?: "kartsim" | "race-core";
  module: WebAssembly.Module;
  spec: RaceSpec;
  scene: TrackScene;
  configs: ReadonlyMap<string, KartConfig>;
}

// Absolute seat indexes, never compacted after departures. Record effective masks,
// including release/timeout. disconnected is the complete bitset for this step.
export interface AppliedStep {
  step: number;
  masks: Uint8Array;
  dnfBefore?: number;
  dnfAfter?: number;
  disconnected?: number;
}

export interface DriverState {
  seat: Seat;
  mask: number;
  rank: number | null;
  lapSteps: number[];
  finishStep: number | null;
  dnfStep: number | null;
  disconnected: boolean;
  protected: boolean;
  protectedUntil: number;
  crossedStart: boolean;
  resetSeq: number;
  contactSeq: number;
  contacts: number;
}

export interface WorldCheckpoint {
  buildId: string;
  specId: string;
  raceId: string;
  step: number;
  deadline: number;
  cars: (DriverState & { checkpoint: Uint8Array })[];
}

export interface ConfirmedClock {
  now: number;
  ack: number;
  lastInputStep: number;
}

export interface RemoteBody {
  seat: Seat;
  rank: number | null;
  lap: number;
  finished: boolean;
  dnf: boolean;
  terminalStep: number;
  protected: boolean;
  disconnected: boolean;
  grounded: boolean;
  drifting: boolean;
  driftPose: boolean;
  wrongWay: boolean;
  throttle: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  verticalSpeed: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;
  steer: number;
  routeIndex: number;
  gauge01: number;
  n2o: number;
  boostKind: number;
  driftPhase: number;
  boostElapsed: number;
  boostRemaining: number;
  resetSeq: number;
  contactSeq: number;
}

export interface FollowFrame {
  seat: Seat;
  camera: Pick<Gf3044RaceFrame["camera"], "x" | "y" | "z" | "targetX" | "targetY" | "targetZ" |
    "upX" | "upY" | "upZ" | "fov">;
  lapSteps: number[];
  collisionCount: number;
  nitroCount: number;
  worldSpeed: number;
}

export interface SeatSnapshot extends ConfirmedClock {
  raceId: string;
  step: number;
  deadline: number;
  local: DriverState;
  checkpoint: Uint8Array;
  remotes: RemoteBody[];
  follow?: FollowFrame;
}

export interface World {
  readonly stepNumber: number;
  readonly deadline: number;
  readonly done: boolean;
  step(input: AppliedStep): void;
  frame(seat: Seat): Gf3044RaceFrame;
  driver(seat: Seat): DriverState;
  checkpoint(): WorldCheckpoint;
  restore(cp: WorldCheckpoint): void;
  snapshotFor(seat: Seat, clock: ConfirmedClock): Uint8Array;
}

export interface Predictor {
  readonly maxPredictionSteps?: number;
  readonly stepNumber: number;
  restore(snapshot: SeatSnapshot): boolean;
  step(mask: number): void;
  frame(): Gf3044RaceFrame;
}

export type SimulationFactoryV2 = {
  createWorld(options: SimulationOptions): World;
  createPredictor(options: SimulationOptions, seat: Seat): Predictor;
};

export function validMask(mask: number) {
  return Number.isInteger(mask) && mask >= 0 && mask <= 127 && (mask & 12) !== 12;
}

export function checkEntries(entries: readonly Entry[]) {
  const seats = new Set<number>();
  const grids = new Set<number>();
  if (entries.length < 2 || entries.length > MAX_SEATS) throw Error("Invalid race size");
  for (const { seat, grid } of entries) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_SEATS || seats.has(seat) ||
        !Number.isInteger(grid) || grid < 0 || grid >= entries.length || grids.has(grid)) {
      throw Error("Invalid seat or grid");
    }
    seats.add(seat);
    grids.add(grid);
  }
}
