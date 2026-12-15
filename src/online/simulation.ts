import {
  bindGf3044RaceCore, validateGf3044RaceFrame,
  type Gf3044RaceCoreExports, type Gf3044RaceCoreRuntime, type Gf3044RaceFrame,
} from "../game/gf3044-race-core";
import { decodeScene } from "./simulation/scene";

export { decodeScene };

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
const checkpointVersion = 2;

export class DuelSimulation {
  private readonly core: Gf3044RaceCoreExports;
  private readonly runtime: Gf3044RaceCoreRuntime;
  private readonly session: Uint8Array;
  private resetHeld = false;

  constructor(module: WebAssembly.Module, private readonly scene: ReturnType<typeof decodeScene>,
    private readonly seat: number) {
    if (seat !== 0 && seat !== 1) throw new RangeError("Invalid duel seat");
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
    if (core.gf3044RaceConfigCommit() !== 0 ||
        core.gf3044RaceTrackCommit(scene.triangles) !== scene.triangles ||
        core.gf3044RaceRouteCommit(scene.points, scene.length, scene.halfWidth) !== scene.points ||
        core.gf3044RaceSetPose(...scene.starts[seat]) !== 0) {
      throw new Error("RaceCore scene initialization failed");
    }
    this.frame();
  }

  step(mask: number): void {
    if (!Number.isInteger(mask) || mask < 0 || mask > 127) throw new RangeError("Invalid duel input");
    const reset = (mask & 64) !== 0;
    if (reset && !this.resetHeld) {
      const race = this.runtime.readRace();
      const pose = race.routeIndex === 0 && race.lap === 0
        ? this.scene.starts[this.seat]
        : this.scene.resets[race.routeIndex];
      if (!race.finished && this.core.gf3044RaceSetPose(...pose) !== 0) throw new Error("RaceCore reset failed");
    }
    this.resetHeld = reset;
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
    if (race.lapsTarget !== 3 || race.lap < 0 || race.lap > race.lapsTarget ||
        race.finished !== (race.lap === race.lapsTarget) ||
        race.routeIndex < 0 || race.routeIndex >= this.scene.points ||
        race.progress < 0 || race.progress >= this.scene.length) {
      throw new Error("Invalid duel race state");
    }
    return frame;
  }

  checkpoint(): Uint8Array {
    const bytes = new Uint8Array(checkpointBytes);
    bytes.set([0x44, checkpointVersion, this.seat, Number(this.resetHeld)]);
    bytes.set(this.session.subarray(sessionV1.substeps, sessionV1.substeps + 4), 4);
    bytes.set(this.session.subarray(sessionV1.lastCollisionStep, sessionV1.lastCollisionStep + 4), 8);
    bytes.set(this.session.subarray(sessionV1.vehicle, sessionV1.eventHead), 12);
    return bytes;
  }

  restore(bytes: Uint8Array): void {
    if (bytes.length !== checkpointBytes || bytes[0] !== 0x44 || bytes[1] !== checkpointVersion ||
        bytes[2] !== this.seat || bytes[3] > 1) throw new Error("Invalid duel checkpoint");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(4, true) !== view.getUint32(16, true)) throw new Error("Invalid checkpoint step");
    this.resetHeld = bytes[3] === 1;
    this.session.set(bytes.subarray(4, 8), sessionV1.substeps);
    this.session.set(bytes.subarray(8, 12), sessionV1.lastCollisionStep);
    this.session.set(bytes.subarray(12), sessionV1.vehicle);
    this.frame();
  }
}

export * from "./simulation/contracts";
export * from "./simulation/pack";
