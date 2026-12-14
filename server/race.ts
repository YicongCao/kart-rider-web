import { randomUUID } from "node:crypto";
import type { DuelSimulation } from "../src/online/simulation";
import {
  FINISH_GRACE_STEPS, MAX_LEAD, MAX_STEPS, SNAPSHOT_STEPS, STEP_MS, packSnapshot,
  type Driver, type Edge, type Result,
} from "../src/online/protocol";

export type Simulation = Pick<DuelSimulation, "frame" | "step" | "checkpoint">;
export type SimulationFactory = (seat: number) => Simulation;
type Transition = [step: number, mask: number];

class Racer {
  readonly status: Driver = { ack: 0, mask: 0, rank: 1, laps: [], dnf: false };
  readonly inputs: Transition[] = [];
  private readonly pending: Edge[] = [];
  private lastSeq = 0;
  private lastInput = 0;
  private lastMask = 0;
  progress = 0;
  timeMs: number | null = null;

  constructor(readonly simulation: Simulation) {}

  get done() {
    return this.timeMs !== null || this.status.dnf;
  }

  enqueue(edge: Edge, current: number, grid: boolean) {
    if (this.done || !Number.isSafeInteger(edge.seq) || edge.seq <= this.lastSeq ||
        !Number.isSafeInteger(edge.step) || edge.step < 1 || edge.step < current - MAX_LEAD ||
        edge.step > current + MAX_LEAD || !Number.isInteger(edge.mask) || edge.mask < 0 ||
        edge.mask > 127 || (edge.mask & 12) === 12 || this.pending.length >= 64) return false;
    if (grid) this.pending.length = 0;
    const previous = this.pending.at(-1);
    const step = Math.max(edge.step, current + 1, previous ? previous.step + 1 : 1);
    if (step > current + MAX_LEAD) return false;
    this.pending.push({ step, mask: edge.mask, seq: edge.seq });
    this.lastSeq = edge.seq;
    return true;
  }

  release(dnf: boolean) {
    this.pending.length = 0;
    this.status.mask = 0;
    this.status.ack = this.lastSeq;
    if (dnf && !this.done) this.status.dnf = true;
  }

  advance(step: number) {
    if (this.done) return;
    const edge = this.pending[0];
    if (edge && edge.step <= step) {
      this.pending.shift();
      this.status.mask = edge.mask;
      this.status.ack = edge.seq;
      this.lastInput = step;
    } else if (step - this.lastInput >= 500 / STEP_MS) {
      this.status.mask = 0;
    }
    if (this.lastMask !== this.status.mask) {
      this.lastMask = this.status.mask;
      this.inputs.push([step, this.lastMask]);
    }
    this.simulation.step(this.status.mask);
    const { state, race } = this.simulation.frame();
    const laps = this.status.laps;
    if (state.step !== step || race.lap < laps.length || race.lap > laps.length + 1 ||
        race.lap > 3 || race.finished !== (race.lap === 3)) throw Error("计圈状态不一致");
    if (race.lap > laps.length) laps.push(step * STEP_MS - laps.reduce((sum, lap) => sum + lap, 0));
    this.progress = race.lap + race.lapProgress;
    if (race.finished) this.timeMs = step * STEP_MS;
  }
}

export class Race {
  readonly id = randomUUID();
  readonly drivers: Racer[];
  readonly startsAt: number;
  step = 0;
  deadline = MAX_STEPS;
  maxBacklog = 0;
  invalid = false;

  constructor(create: SimulationFactory, now: number) {
    this.drivers = [new Racer(create(0)), new Racer(create(1))];
    this.startsAt = now + 3200;
  }

  get done() {
    return this.invalid || this.drivers.every(driver => driver.done);
  }

  input(seat: number, raceId: string, edge: Edge, now: number) {
    return this.id === raceId && this.drivers[seat].enqueue(edge, this.step, now < this.startsAt);
  }

  tick(now: number, send: (bytes: Uint8Array) => void) {
    const target = Math.min(this.deadline, Math.floor((now - this.startsAt) / STEP_MS));
    this.maxBacklog = Math.max(this.maxBacklog, target - this.step);
    if (target - this.step > 1000) throw Error("模拟时钟超时");
    while (this.step < target && !this.done) {
      this.step++;
      for (const driver of this.drivers) {
        driver.advance(this.step);
        if (driver.timeMs !== null) this.deadline = Math.min(this.deadline, this.step + FINISH_GRACE_STEPS);
        if (this.step === this.deadline) driver.release(true);
      }
      if (this.step % SNAPSHOT_STEPS === 0 || this.done) send(this.snapshot(now));
    }
  }

  snapshot(now: number) {
    for (const [seat, driver] of this.drivers.entries()) {
      const other = this.drivers[1 - seat];
      const behind = driver.timeMs !== null
        ? other.timeMs !== null && other.timeMs < driver.timeMs
        : other.timeMs !== null || (!other.status.dnf && (driver.status.dnf || driver.progress < other.progress));
      driver.status.rank = behind ? 2 : 1;
    }
    return packSnapshot({
      raceId: this.id, now, step: this.step, deadline: this.deadline,
      drivers: this.drivers.map(driver => driver.status),
    }, this.drivers[0].simulation.checkpoint(), this.drivers[1].simulation.checkpoint());
  }

  results(): Result[] {
    if (this.invalid) return [];
    const times = this.drivers.flatMap(driver => driver.timeMs === null ? [] : [driver.timeMs]);
    return this.drivers.map(({ timeMs, status }, seat) => ({
      seat, timeMs,
      gapMs: timeMs === null ? null : timeMs - Math.min(...times),
      bestMs: status.laps.length ? Math.min(...status.laps) : null,
      rank: timeMs === null ? null : 1 + times.filter(time => time < timeMs).length,
    })).sort((first, second) => (first.rank ?? 3) - (second.rank ?? 3));
  }
}
