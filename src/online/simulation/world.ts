import type { Gf3044OnlineExports, Gf3044RaceFrame } from "../../game/gf3044-race-core";
import { FINISH_GRACE_STEPS, MAX_LEAD, MAX_STEPS, STEP_MS } from "../protocol";
import { RaceCar } from "./car";
import { createOnlineVehicle, KartSimMotion } from "./kartsim-motion";
import {
  checkEntries, MAX_SEATS, PROTECTION_STEPS, validMask,
  type AppliedStep, type ConfirmedClock, type DriverState, type Entry, type Predictor,
  type RemoteBody, type SeatSnapshot, type SimulationOptions, type World, type WorldCheckpoint,
} from "./contracts";
import { packSeatSnapshot } from "./wire";

const BODY_WORDS = 16;
const GHOST = 13, CONTACTS = 14, OVERLAP = 15;

function requireValid(value: boolean, field: string) {
  if (!value) throw Error("Invalid multiplayer " + field);
}

function terminal(d: DriverState) {
  return d.finishStep !== null || d.dnfStep !== null;
}

function copyDriver(d: DriverState): DriverState {
  return { ...d, lapSteps: d.lapSteps.slice() };
}

function participants({ spec, scene, configs }: SimulationOptions) {
  checkEntries(spec.entries);
  requireValid(spec.channel === "cn-s7" && spec.sceneHash === scene.hash && spec.laps === scene.laps &&
    scene.laps >= 1 && scene.laps <= 3 && scene.starts.length === MAX_SEATS, "scene");
  return [...spec.entries].sort((a, b) => a.grid - b.grid).map(entry => {
    const config = configs.get(entry.kartId);
    if (!config || config.hash !== entry.kartHash || config.bytes.length !== 112) throw Error("Missing kart config");
    const data = new DataView(config.bytes.buffer, config.bytes.byteOffset, config.bytes.length);
    const mass = data.getFloat32(8, true);
    const width = data.getFloat32(84, true);
    const length = data.getFloat32(88, true);
    requireValid([mass, width, length].every(n => Number.isFinite(n) && n > 0), "body");
    return { ...entry, mass, width, length, config: config.bytes };
  });
}

type Participant = ReturnType<typeof participants>[number];

class Driver {
  readonly car: RaceCar;
  readonly core: Gf3044OnlineExports;
  readonly body: Float32Array;
  readonly scratch: Float32Array;
  private readonly motion?: KartSimMotion;
  frame: Gf3044RaceFrame;
  state: DriverState;

  constructor(options: SimulationOptions, readonly entry: Participant) {
    const { seat, grid, config } = entry;
    const vehicle = options.engine === "race-core" ? undefined : createOnlineVehicle(options, entry);
    this.car = new RaceCar(options.module, { ...options.scene, config }, seat, grid, vehicle);
    this.core = this.car.core as Gf3044OnlineExports;
    this.scratch = new Float32Array(this.core.memory.buffer, this.core.gf3044RaceOnlineOffset(), MAX_SEATS * BODY_WORDS);
    this.body = this.scratch.subarray(0, BODY_WORDS);
    if (vehicle) this.motion = new KartSimMotion(vehicle, this.core, this.body, entry);
    this.frame = this.car.frame();
    this.state = {
      seat, rank: grid + 1, mask: 0, lapSteps: [], finishStep: null, dnfStep: null,
      disconnected: false, protected: false, protectedUntil: 0, crossedStart: false,
      resetSeq: 0, contactSeq: 0, contacts: 0,
    };
  }

  restore(d: DriverState, bytes: Uint8Array, step: number) {
    this.car.restore(bytes);
    const frame = this.car.frame();
    const expected = d.finishStep ?? step;
    requireValid(d.seat === this.entry.seat && validMask(d.mask) &&
      frame.race.lap === d.lapSteps.length && frame.race.finished === (d.finishStep !== null) &&
      !(d.finishStep && d.dnfStep) && expected <= step &&
      (d.dnfStep === null ? frame.state.step === expected :
        d.dnfStep <= step && (frame.state.step === d.dnfStep || frame.state.step === d.dnfStep - 1)) &&
      d.lapSteps.every((s, i) => Number.isInteger(s) && s > (d.lapSteps[i - 1] ?? 0) && s <= expected) &&
      (!d.finishStep || d.finishStep === d.lapSteps.at(-1)), "driver checkpoint");
    this.state = copyDriver(d);
    this.frame = frame;
  }

  private protect(step: number, reset: boolean) {
    this.state.protected = true;
    this.state.protectedUntil = step + PROTECTION_STEPS;
    this.state.contacts = 0;
    if (reset) this.state.resetSeq = (this.state.resetSeq + 1) & 65535;
  }

  begin(step: number, mask: number, disconnected: boolean, gridOrder: readonly Entry[]) {
    const d = this.state;
    if (terminal(d)) return;
    d.mask = disconnected ? 0 : mask;
    if (!d.disconnected && disconnected) this.car.kartSim?.resetFrameAccumulator();
    if (d.disconnected && !disconnected) this.protect(step, false);
    d.disconnected = disconnected;
    if (disconnected) {
      d.contacts = 0;
      d.protected = true;
      this.car.applyReset(0);
      requireValid(this.core.gf3044RaceOnlineHold() === 0, "hold");
      this.frame = this.car.frame();
      return;
    }
    if (this.car.applyReset(mask)) this.protect(step, true);
    if (this.motion) this.motion.begin(step, mask);
    else requireValid(this.core.gf3044RaceOnlineBegin(mask) === 0, "begin");
    this.body[GHOST] = Number(d.protected || this.frame.race.wrongWay);
    for (const e of gridOrder) if (d.contacts & (1 << e.seat)) this.body[CONTACTS] |= 1 << e.grid;
  }

  end(step: number, gridOrder: readonly Entry[]) {
    const d = this.state;
    if (terminal(d) || d.disconnected) return;
    const previous = this.frame;
    if (this.motion) this.motion.end(d.mask);
    else requireValid(this.core.gf3044RaceOnlineEnd() === 0, "commit");
    this.frame = this.car.frame();
    const { state, race } = this.frame;
    requireValid(state.step === step && (race.lap === d.lapSteps.length || race.lap === d.lapSteps.length + 1), "clock");
    if (race.lap > d.lapSteps.length) d.lapSteps.push(step);
    if (race.finished) d.finishStep = step;
    if (race.lapProgress < 0.5 || race.lap > 0) d.crossedStart = true;
    let touching = 0;
    for (const e of gridOrder) if (this.body[CONTACTS] & (1 << e.grid)) touching |= 1 << e.seat;
    if (touching & ~d.contacts) d.contactSeq++;
    d.contacts = touching;
    if (state.resetCount !== previous.state.resetCount) this.protect(step, true);
    d.protected = terminal(d) || race.wrongWay || step < d.protectedUntil ||
      (!!this.body[GHOST] && !!this.body[OVERLAP]);
  }

  dnf(step: number) {
    if (terminal(this.state)) return;
    this.state.dnfStep = step;
    this.state.mask = 0;
    this.state.rank = null;
    this.state.protected = true;
    this.state.contacts = 0;
  }

  remote(): RemoteBody {
    const d = this.state;
    const { state: s, race } = this.frame;
    return {
      seat: d.seat, rank: d.rank, lap: race.lap, finished: race.finished,
      dnf: d.dnfStep !== null, terminalStep: d.finishStep ?? d.dnfStep ?? 0,
      protected: d.protected, disconnected: d.disconnected, grounded: s.grounded,
      drifting: s.drifting, driftPose: s.driftPose, wrongWay: race.wrongWay, throttle: !!s.throttle,
      x: s.x, y: s.y, z: s.z, vx: s.vx, verticalSpeed: s.verticalSpeed, vz: s.vz,
      yaw: s.yaw, pitch: s.pitch, roll: s.roll, yawRate: s.yawRate, steer: s.steer,
      routeIndex: race.routeIndex, gauge01: s.gauge01, n2o: s.n2o, boostKind: s.boostKind,
      driftPhase: s.driftPhase, boostElapsed: s.boostElapsed, boostRemaining: s.boostRemaining,
      resetSeq: d.resetSeq, contactSeq: d.contactSeq,
    };
  }
}

function progress(car: Driver) {
  const { race, state } = car.frame;
  if (!state.step) return -car.entry.grid;
  return race.lap + race.lapProgress - (car.state.crossedStart ? 0 : 1);
}

function compare(a: Driver, b: Driver) {
  if (a.state.dnfStep || b.state.dnfStep) return Number(!!a.state.dnfStep) - Number(!!b.state.dnfStep);
  if (a.state.finishStep || b.state.finishStep) {
    return (a.state.finishStep ?? Infinity) - (b.state.finishStep ?? Infinity);
  }
  return progress(b) - progress(a) || a.entry.seat - b.entry.seat;
}

class RaceWorld implements World {
  private readonly entries: Participant[];
  private readonly bitmap: number;
  private cars: Driver[];
  private current = 0;
  private cutoff = MAX_STEPS;
  private failed = false;

  constructor(private readonly options: SimulationOptions) {
    this.entries = participants(options);
    this.bitmap = this.entries.reduce((bits, e) => bits | (1 << e.seat), 0);
    this.cars = this.entries.map(entry => new Driver(options, entry));
  }

  get stepNumber() { return this.current; }
  get deadline() { return this.cutoff; }
  get done() { return this.cars.every(car => terminal(car.state)); }

  private at(seat: number) {
    if (this.failed) throw Error("World requires restore");
    const car = this.cars.find(c => c.entry.seat === seat);
    if (!car) throw Error("Unoccupied seat");
    return car;
  }

  driver(seat: number) { return copyDriver(this.at(seat).state); }
  frame(seat: number) { return this.at(seat).frame; }

  step({ step, masks, dnfBefore = 0, dnfAfter = 0, disconnected = 0 }: AppliedStep) {
    requireValid(!this.failed && !this.done && step === this.current + 1 && step <= this.cutoff, "step");
    requireValid(masks instanceof Uint8Array && masks.length === MAX_SEATS &&
      [dnfBefore, dnfAfter, disconnected].every(bits =>
        Number.isInteger(bits) && bits >= 0 && bits <= 255 && !(bits & ~this.bitmap)), "seat bitmap");
    for (let i = 0; i < MAX_SEATS; i++) {
      requireValid(validMask(masks[i]) && (!masks[i] || !!(this.bitmap & (1 << i))), "input");
    }

    // The first physical grid slot owns the scratch area even after it finishes.
    // Mark partial steps unusable so they cannot be snapshotted or retried.
    this.failed = true;
    const host = this.cars[0];
    for (const car of this.cars) {
      const { seat, grid } = car.entry;
      if (dnfBefore & (1 << seat)) car.dnf(step);
      car.begin(step, masks[seat], !!(disconnected & (1 << seat)), this.entries);
      if (terminal(car.state) || car.state.disconnected) {
        host.scratch[grid * BODY_WORDS + GHOST] = 2;
      } else if (grid) {
        host.scratch.set(car.body, grid * BODY_WORDS);
      }
    }
    requireValid(host.core.gf3044RaceOnlineSolve(this.cars.length) === 0, "contact solve");
    for (const car of this.cars) {
      const { grid, seat } = car.entry;
      const base = grid * BODY_WORDS;
      if (grid) car.body.set(host.scratch.subarray(base, base + BODY_WORDS));
      car.end(step, this.entries);
      if (car.state.finishStep === step) this.cutoff = Math.min(this.cutoff, step + FINISH_GRACE_STEPS);
      if (step === this.cutoff || (dnfAfter & (1 << seat))) car.dnf(step);
    }
    for (const car of this.cars) {
      if (!car.state.dnfStep) car.state.rank = 1 + this.cars.filter(other => compare(other, car) < 0).length;
    }
    this.current = step;
    this.failed = false;
  }

  checkpoint(): WorldCheckpoint {
    if (this.failed) throw Error("World requires restore");
    const { buildId, specId, raceId } = this.options.spec;
    return { buildId, specId, raceId, step: this.current, deadline: this.cutoff,
      cars: this.cars.map(car => ({ ...copyDriver(car.state), checkpoint: car.car.checkpoint() })) };
  }

  restore(cp: WorldCheckpoint) {
    const spec = this.options.spec;
    requireValid(cp.raceId === spec.raceId && cp.specId === spec.specId && cp.buildId === spec.buildId &&
      Number.isInteger(cp.step) && cp.step >= 0 && cp.step <= cp.deadline &&
      cp.cars.length === this.entries.length, "world checkpoint");
    const cars = this.entries.map((entry, i) => {
      const car = new Driver(this.options, entry);
      const { checkpoint, ...state } = cp.cars[i];
      car.restore(state, checkpoint, cp.step);
      return car;
    });
    const deadline = Math.min(MAX_STEPS, ...cars.map(c => (c.state.finishStep ?? Infinity) + FINISH_GRACE_STEPS));
    requireValid(cp.deadline === deadline, "deadline");
    this.cars = cars;
    this.current = cp.step;
    this.cutoff = deadline;
    this.failed = false;
  }

  snapshotFor(seat: number, clock: ConfirmedClock) {
    const own = this.at(seat);
    const other = this.cars.filter(c => c !== own);
    const target = terminal(own.state) ? other.filter(c => !terminal(c.state) && !c.state.disconnected).sort(compare)[0] : undefined;
    const follow = target && {
      seat: target.entry.seat, camera: target.frame.camera, lapSteps: target.state.lapSteps,
      collisionCount: target.frame.state.collisionCount, nitroCount: target.frame.state.nitroCount,
      worldSpeed: target.frame.state.worldSpeed,
    };
    return packSeatSnapshot({ ...clock, raceId: this.options.spec.raceId, step: this.current,
      deadline: this.cutoff, local: own.state, checkpoint: own.car.checkpoint(),
      remotes: other.map(c => c.remote()), follow });
  }
}

export function createWorld(options: SimulationOptions): World {
  return new RaceWorld(options);
}

class LocalPrediction implements Predictor {
  private readonly entries: Participant[];
  private readonly local: Driver;
  private readonly proxies = new Map<number, RemoteBody>();
  private confirmed = -1;
  private current = 0;
  private deadline = MAX_STEPS;

  constructor(private readonly options: SimulationOptions, seat: number, readonly maxPredictionSteps: number) {
    this.entries = participants(options);
    const entry = this.entries.find(e => e.seat === seat);
    if (!entry) throw Error("Unoccupied prediction seat");
    this.local = new Driver(options, entry);
  }

  get stepNumber() { return this.current; }
  frame() { return this.local.frame; }

  restore(snapshot: SeatSnapshot) {
    if (snapshot.raceId !== this.options.spec.raceId || snapshot.step <= this.confirmed) return false;
    const proxies = new Map(snapshot.remotes.map(r => [r.seat, r]));
    requireValid(snapshot.local.seat === this.local.entry.seat && proxies.size === this.entries.length - 1 &&
      this.entries.every(e => e.seat === snapshot.local.seat || proxies.has(e.seat)), "snapshot roster");
    const old = this.local.car.checkpoint();
    try {
      this.local.restore(snapshot.local, snapshot.checkpoint, snapshot.step);
    } catch (error) {
      this.local.car.restore(old);
      throw error;
    }
    this.proxies.clear();
    for (const [seat, proxy] of proxies) this.proxies.set(seat, { ...proxy });
    this.confirmed = this.current = snapshot.step;
    this.deadline = snapshot.deadline;
    return true;
  }

  step(mask: number) {
    requireValid(validMask(mask), "prediction mask");
    const car = this.local;
    if (this.confirmed < 0 || this.current >= this.deadline || this.current - this.confirmed >= this.maxPredictionSteps ||
        terminal(car.state) || car.state.disconnected) return;
    const step = this.current + 1;
    car.begin(step, mask, false, this.entries);
    const offset = car.entry.grid * BODY_WORDS;
    if (offset) car.scratch.set(car.body, offset);
    for (const e of this.entries) {
      if (e.seat === car.entry.seat) continue;
      const proxy = this.proxies.get(e.seat)!;
      const i = e.grid * BODY_WORDS;
      if (step - this.confirmed > 25 || proxy.protected || proxy.disconnected ||
          proxy.finished || proxy.dnf || proxy.wrongWay) {
        car.scratch[i + GHOST] = 2;
        continue;
      }
      const elapsed = (step - this.confirmed - 1) * 0.002;
      const x = proxy.x + proxy.vx * elapsed;
      const y = proxy.y + proxy.verticalSpeed * elapsed;
      const z = proxy.z + proxy.vz * elapsed;
      const yaw = proxy.yaw + proxy.yawRate * elapsed;
      car.scratch.set([x, y, z, yaw, x + proxy.vx * 0.002, y + proxy.verticalSpeed * 0.002,
        z + proxy.vz * 0.002, yaw + proxy.yawRate * 0.002, proxy.vx, proxy.vz,
        e.width, e.length, e.mass, 0, 0], i);
    }
    requireValid(car.core.gf3044RaceOnlineSolve(this.entries.length) === 0, "prediction solve");
    if (offset) car.body.set(car.scratch.subarray(offset, offset + BODY_WORDS));
    car.end(step, this.entries);
    this.current = step;
  }
}

export function createPredictor(options: SimulationOptions, seat: number, mode?: "client"): Predictor {
  // Only the live client can replay up to 400 ms from a delayed checkpoint.
  return new LocalPrediction(options, seat, mode === "client" ? 400 / STEP_MS : MAX_LEAD);
}
