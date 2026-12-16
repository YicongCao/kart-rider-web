import {
  bindGf3044RaceCore, validateGf3044RaceFrame,
  type Gf3044OnlineExports, type Gf3044RaceCoreExports, type Gf3044RaceCoreRuntime, type Gf3044RaceFrame,
} from "../../game/gf3044-race-core";
import type { decodeScene } from "./scene";
import { CP3_BYTES, CP4_BYTES, type TrackScene } from "./contracts";
import type { KartSimVehicle } from "../../game/kartsim-vehicle";

type CarScene = ReturnType<typeof decodeScene> | (TrackScene & { config: Uint8Array });

const sessionV1 = {
  substeps: 8,
  vehicle: 140,
  camera: 352,
  race: 416,
  eventHead: 668,
  lastCollisionStep: 696,
  events: 712,
};
const mutableBytes = sessionV1.eventHead - sessionV1.vehicle;
const checkpointBytes = 12 + mutableBytes;

export class RaceCar {
  readonly core: Gf3044RaceCoreExports;
  private readonly laps: number;
  private readonly version: number;
  private readonly runtime: Gf3044RaceCoreRuntime;
  private readonly session: Uint8Array;
  private resetHeld = false;

  constructor(module: WebAssembly.Module, private readonly scene: CarScene,
    private readonly seat: number, private readonly grid = seat, readonly kartSim?: KartSimVehicle) {
    const online = "mechanics" in scene;
    this.version = kartSim ? 4 : online ? 3 : 2;
    this.laps = online ? scene.laps : 3;
    if (!Number.isInteger(seat) || seat < 0 || seat >= scene.starts.length || !scene.starts[grid]) {
      throw new RangeError("Invalid duel seat");
    }
    const core = new WebAssembly.Instance(module).exports as Gf3044RaceCoreExports;
    this.core = core;
    this.runtime = bindGf3044RaceCore(core);
    const base = core.gf3044RaceSessionOffset();
    if (core.gf3044RaceStateOffset() !== base + sessionV1.vehicle ||
        core.gf3044RaceCameraOffset() !== base + sessionV1.camera ||
        core.gf3044RaceRaceStateOffset() !== base + sessionV1.race ||
        core.gf3044RaceEventOffset() !== base + sessionV1.events) {
      throw new Error("Incompatible RaceCore session layout");
    }
    this.session = new Uint8Array(core.memory.buffer, base, sessionV1.events);
    if (scene.triangles > core.gf3044RaceTrackCapacity() || scene.points > core.gf3044RaceRouteCapacity()) {
      throw new Error("Duel scene exceeds RaceCore capacity");
    }
    const memory = new Uint8Array(core.memory.buffer);
    memory.set(scene.config, core.gf3044RaceConfigOffset());
    memory.set(scene.track, core.gf3044RaceTrackOffset());
    memory.set(scene.route, core.gf3044RaceRouteOffset());
    if (online) {
      new DataView(memory.buffer).setUint32(core.gf3044RaceConfigOffset() + 4, this.laps, true);
      memory.set(scene.mechanics, core.gf3044RaceMechanicOffset());
      const count = scene.mechanics.length / 64;
      if (core.gf3044RaceMechanicCommit(count) !== count) throw Error("Invalid mechanic data");
    }
    const extension = core as Gf3044OnlineExports;
    const commitTrack = online ? extension.gf3044RaceOnlineTrackCommit : core.gf3044RaceTrackCommit;
    if (core.gf3044RaceConfigCommit() !== 0 ||
        commitTrack(scene.triangles) !== scene.triangles ||
        core.gf3044RaceRouteCommit(scene.points, scene.length, scene.halfWidth) !== scene.points ||
        (online && core.gf3044RaceTrackGridEntries() !== scene.gridEntries) ||
        core.gf3044RaceSetPose(...scene.starts[grid]) !== 0) {
      throw new Error("RaceCore scene initialization failed");
    }
    if (online) {
      const start = extension.gf3044RaceOnlineResetOffset(scene.points);
      if (start < 0 || scene.resets.length !== scene.points) throw Error("Invalid online reset table");
      const table = new Float32Array(memory.buffer, start, scene.points * 4);
      scene.resets.forEach((pose, index) => table.set(pose, index * 4));
    }
    this.frame();
  }

  applyReset(mask: number): boolean {
    if (!Number.isInteger(mask) || mask < 0 || mask > 127) throw new RangeError("Invalid duel input");
    const reset = (mask & 64) !== 0;
    const pressed = reset && !this.resetHeld;
    if (pressed) {
      const race = this.runtime.readRace();
      const pose = race.routeIndex === 0 && race.lap === 0
        ? this.scene.starts[this.grid]
        : this.scene.resets[race.routeIndex];
      if (!race.finished && this.core.gf3044RaceSetPose(...pose) !== 0) throw new Error("RaceCore reset failed");
      if (!race.finished) this.kartSim?.resetPose(...pose);
    }
    this.resetHeld = reset;
    return pressed;
  }

  step(mask: number): void {
    this.applyReset(mask);
    const steer = ((mask >> 2) & 1) - ((mask >> 3) & 1);
    if (this.core.gf3044RaceStepSubstep(
      mask & 1, (mask >> 1) & 1, steer, (mask >> 4) & 1, (mask >> 5) & 1,
    ) !== 0) throw new Error("RaceCore step failed");
    this.frame();
  }

  frame(): Gf3044RaceFrame {
    const frame = this.runtime.readFrame();
    const fault = validateGf3044RaceFrame(frame);
    if (fault) throw new Error(`Invalid duel frame: ${fault}`);
    const { race } = frame;
    if (race.lapsTarget !== this.laps || race.lap < 0 || race.lap > race.lapsTarget ||
        race.finished !== (race.lap === race.lapsTarget) ||
        race.routeIndex < 0 || race.routeIndex >= this.scene.points ||
        race.progress < 0 || race.progress >= this.scene.length) {
      throw new Error("Invalid duel race state");
    }
    return frame;
  }

  private get checkpointSize() {
    return this.kartSim ? CP4_BYTES : this.version === 3 ? CP3_BYTES : checkpointBytes;
  }

  checkpoint(): Uint8Array {
    const bytes = new Uint8Array(this.checkpointSize);
    bytes.set([0x44, this.version, this.seat, Number(this.resetHeld)]);
    bytes.set(this.session.subarray(sessionV1.substeps, sessionV1.substeps + 4), 4);
    bytes.set(this.session.subarray(sessionV1.lastCollisionStep, sessionV1.lastCollisionStep + 4), 8);
    bytes.set(this.session.subarray(sessionV1.vehicle, sessionV1.eventHead), 12);
    if (this.version >= 3) bytes.set(this.session.subarray(680, 692), checkpointBytes);
    if (this.kartSim) bytes.set(this.kartSim.checkpoint(), CP3_BYTES);
    return bytes;
  }

  restore(bytes: Uint8Array): void {
    if (bytes.length !== this.checkpointSize ||
        bytes[0] !== 0x44 || bytes[1] !== this.version ||
        bytes[2] !== this.seat || bytes[3] > 1) throw new Error("Invalid duel checkpoint");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(4, true) !== view.getUint32(16, true)) throw new Error("Invalid checkpoint step");
    if (this.version >= 3) {
      const cooldown = view.getFloat32(548, true);
      if (!(cooldown >= 0 && cooldown <= Math.fround(0.3))) throw Error("Invalid mechanic cooldown");
      this.kartSim?.restore(bytes.subarray(CP3_BYTES));
      this.session.set(bytes.subarray(checkpointBytes, CP3_BYTES), 680);
      this.session.fill(0, sessionV1.eventHead, 676);
    }
    this.resetHeld = bytes[3] === 1;
    this.session.set(bytes.subarray(4, 8), sessionV1.substeps);
    this.session.set(bytes.subarray(8, 12), sessionV1.lastCollisionStep);
    this.session.set(bytes.subarray(12, checkpointBytes), sessionV1.vehicle);
    this.frame();
  }
}
