import { FINISH_GRACE_STEPS, MAX_LEAD, MAX_STEPS, SNAPSHOT_STEPS, STEP_MS, type Edge } from "../src/online/protocol";
import type { BattlePlayer } from "./accounts";
import { COUNTDOWN_MS, validMask, type RaceSpec, type World } from "../src/online/simulation";

type Reason = NonNullable<BattlePlayer["dnfReason"]>;
type Transition = [step: number, mask: number];

type RaceWorld = Pick<World, "step" | "driver" | "snapshotFor" | "stepNumber">;
export type WorldFactory = (spec: RaceSpec) => RaceWorld;

class Racer {
  readonly status = { ack: 0, mask: 0, lastInput: 0 };
  readonly inputs: Transition[] = [];
  private readonly pending: Edge[] = [];
  private lastSeq = 0;
  private lastMask = 0;
  laps: number[] = [];
  timeMs: number | null = null;
  reason: Reason | null = null;
  disconnected = false;
  steps = 0;

  constructor(readonly seat: number) {}

  get done() {
    return this.timeMs !== null || this.reason !== null;
  }

  enqueue(edge: Edge, current: number, grid: boolean) {
    if (this.done || this.disconnected || !Number.isSafeInteger(edge.seq) ||
        edge.seq <= this.lastSeq || edge.seq > 0xffffffff ||
        !Number.isSafeInteger(edge.step) || edge.step < 1 || edge.step < current - MAX_LEAD ||
        edge.step > current + MAX_LEAD || !validMask(edge.mask) || this.pending.length >= 64) return false;
    if (grid) this.pending.length = 0;
    const step = Math.max(edge.step, current + 1, (this.pending.at(-1)?.step ?? 0) + 1);
    if (step > current + MAX_LEAD) return false;
    this.pending.push({ ...edge, step });
    this.lastSeq = edge.seq;
    return true;
  }

  release(reason?: Reason) {
    this.pending.length = 0;
    this.status.mask = 0;
    this.status.ack = this.lastSeq;
    if (reason && !this.done) {
      this.reason = reason;
    }
  }

  input(step: number) {
    const { status } = this;
    if (this.pending[0]?.step === step) {
      const edge = this.pending.shift()!;
      status.mask = edge.mask;
      status.ack = edge.seq;
      status.lastInput = step;
    } else if (step - status.lastInput >= 500 / STEP_MS) {
      status.mask = 0;
    }
    if (this.lastMask !== status.mask) this.inputs.push([step, status.mask]);
    this.lastMask = status.mask;
    return status.mask;
  }

  observe(step: number, world: RaceWorld, lapsTarget: number) {
    const state = world.driver(this.seat);
    if (state.lapSteps.length > this.laps.length) {
      const last = state.lapSteps.at(-1);
      if (last !== step || state.lapSteps.length !== this.laps.length + 1 ||
          state.lapSteps.length > lapsTarget) throw Error("计圈状态不一致");
      this.laps.push((step - (state.lapSteps.at(-2) ?? 0)) * STEP_MS);
    }
    this.steps = step;
    if (state.finishStep !== null) {
      if (state.finishStep !== step || this.laps.length !== lapsTarget) throw Error("冲线状态不一致");
      this.timeMs = step * STEP_MS;
    }
    if (state.dnfStep !== null) this.release("timeout");
  }
}

export class Race {
  private startTime = Infinity;
  private readonly world: RaceWorld;
  private dnfBefore = 0;
  private readonly drivers: Racer[];
  private readonly masks = new Uint8Array(8);
  private readonly events: { step: number; seat: number; type: string }[] = [];
  private deadline = MAX_STEPS;
  private maxBacklog = 0;
  step = 0;

  constructor(readonly spec: RaceSpec, now: number | undefined, createWorld: WorldFactory) {
    if (now !== undefined) this.startCountdown(now);
    this.world = createWorld(spec);
    this.drivers = spec.entries.map(entry => new Racer(entry.seat));
  }

  get startsAt() { return this.startTime; }

  startCountdown(now: number) {
    if (this.startTime === Infinity) this.startTime = now + COUNTDOWN_MS;
  }

  get done() { return this.drivers.every(driver => driver.done); }

  input(seat: number, edge: Edge, now: number) {
    return this.drivers.find(driver => driver.seat === seat)?.enqueue(edge, this.step, now < this.startsAt) ?? false;
  }

  presence(seat: number, type: "offline" | "online" | "left" | "disconnect") {
    const driver = this.drivers.find(row => row.seat === seat);
    if (!driver || driver.done) return;
    this.events.push({ seat, step: this.step, type });
    if (type === "left" || type === "disconnect") this.dnfBefore |= 1 << seat;
    driver.disconnected = type === "offline";
    if (type !== "online") driver.release(type === "offline" ? undefined : type);
  }

  tick(now: number, send: (seat: number, bytes: Uint8Array) => void) {
    const target = Math.min(this.deadline, Math.floor((now - this.startsAt) / STEP_MS));
    this.maxBacklog = Math.max(this.maxBacklog, target - this.step);
    if (target - this.step > 1000) throw Error("模拟时钟超时");
    while (this.step < target && !this.done) {
      this.step++;
      let disconnected = 0;
      for (const driver of this.drivers) {
        if (driver.disconnected) disconnected |= 1 << driver.seat;
        this.masks[driver.seat] = driver.done ? 0 : driver.input(this.step);
      }
      this.world.step({ step: this.step, masks: this.masks, dnfBefore: this.dnfBefore, disconnected });
      this.dnfBefore = 0;
      if (this.world.stepNumber !== this.step) throw Error("世界步不一致");
      for (const driver of this.drivers) {
        if (driver.done) continue;
        driver.observe(this.step, this.world, this.spec.laps);
        if (driver.timeMs !== null) this.deadline = Math.min(this.deadline, this.step + FINISH_GRACE_STEPS);
      }
      // Credit every crossing at the deadline before timing out the remaining drivers.
      if (this.step === this.deadline) {
        for (const driver of this.drivers) if (!driver.done) driver.release("timeout");
      }
      if (this.step % SNAPSHOT_STEPS === 0 || this.done) {
        for (const driver of this.drivers) {
          if (!driver.disconnected && (!driver.reason || driver.reason === "timeout")) {
            send(driver.seat, this.snapshotFor(driver.seat, now));
          }
        }
      }
    }
  }

  snapshotFor(seat: number, now: number) {
    const { ack, lastInput } = this.drivers.find(driver => driver.seat === seat)!.status;
    return this.world.snapshotFor(seat, { now, ack, lastInputStep: lastInput });
  }

  results() {
    const times = this.drivers.flatMap(driver => driver.timeMs ?? []);
    return this.drivers.map(({ seat, timeMs, laps, reason }) => ({
      seat, timeMs, lapTimes: laps, dnfReason: reason,
      rank: timeMs === null ? null : 1 + times.filter(time => time < timeMs).length,
      gapMs: timeMs === null ? null : timeMs - Math.min(...times),
      bestLapMs: laps.length ? Math.min(...laps) : null,
    })).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9));
  }

  journal() {
    return {
      spec: this.spec, steps: this.step, maxBacklog: this.maxBacklog, events: this.events,
      cars: this.drivers.map(({ seat, laps, inputs, steps }) => ({
        seat, laps, inputs, steps,
      })),
    };
  }
}

export type RaceEngine = Pick<Race, "spec" | "startsAt" | "startCountdown" | "done" | "tick" | "presence" |
  "input" | "snapshotFor" | "results" | "journal">;
export type RaceFactory = (spec: RaceSpec, now?: number) => RaceEngine;
