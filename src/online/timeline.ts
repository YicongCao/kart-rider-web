import type { Gf3044RaceFrame } from "../game/gf3044-race-core";
import type { KartInput } from "../types";
import { MAX_LEAD, STEP_MS, type Edge, type Snapshot } from "./protocol";
import { DuelSimulation } from "./simulation";

export function maskFor(keys: KartInput) {
  return Number(keys.throttle) | (Number(keys.brake) << 1) |
    (keys.steer === -1 ? 4 : keys.steer === 1 ? 8 : 0) |
    (Number(keys.drift) << 4) | (Number(keys.boost) << 5);
}

export class Clock {
  private offset = 0;
  private synced = false;
  private samples: { rtt: number; offset: number }[] = [];
  rtt = 0;

  seed(server: number) {
    if (!this.synced) this.offset = server - performance.now();
  }

  pong(sent: number, server: number) {
    const rtt = performance.now() - sent;
    if (rtt < 0 || rtt > 1500) return;
    this.samples.push({ rtt, offset: server - sent - rtt / 2 });
    if (this.samples.length > 8) this.samples.shift();
    const best = this.samples.reduce((first, next) => next.rtt < first.rtt ? next : first);
    this.offset = best.offset;
    this.rtt = best.rtt;
    this.synced = true;
  }

  now(at = performance.now()) { return at + this.offset; }
}

interface Sample {
  step: number;
  frame: Gf3044RaceFrame;
}

function interpolate(first: Sample, second: Sample, step: number): Gf3044RaceFrame {
  if (step >= second.step) return second.frame;
  if (step <= first.step) return first.frame;
  const amount = (step - first.step) / (second.step - first.step);
  const from = first.frame.state;
  const to = second.frame.state;
  if (Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z) > 12) return second.frame;
  const state = { ...to };
  for (const key of ["x", "y", "z", "roll", "pitch", "worldSpeed", "supportHeight"] as const) {
    state[key] = from[key] + (to[key] - from[key]) * amount;
  }
  const delta = to.yaw - from.yaw;
  state.yaw = from.yaw + Math.atan2(Math.sin(delta), Math.cos(delta)) * amount;
  const camera = { ...second.frame.camera };
  for (const key of ["x", "y", "z", "targetX", "targetY", "targetZ", "fov"] as const) {
    const start = first.frame.camera[key];
    camera[key] = start + (camera[key] - start) * amount;
  }
  return { state, camera, race: second.frame.race };
}

export class Timeline {
  private readonly pending: Edge[] = [];
  private readonly remote: Sample[] = [];
  private seq = 0;
  private applied = 0;
  private mask = 0;
  private predicted = 0;
  snapshot: Snapshot | null = null;
  confirmed: Gf3044RaceFrame | null = null;

  constructor(
    private readonly cars: DuelSimulation[],
    readonly seat: number,
    readonly raceId: string,
    readonly startsAt: number,
    private readonly clock: Clock,
  ) {}

  private estimate(at: number) {
    return Math.floor((this.clock.now(at) - this.startsAt) / STEP_MS);
  }

  private target(at: number) {
    const lead = Math.min(100, Math.ceil(this.clock.rtt / 2) + 5);
    return Math.max(0, this.estimate(at) + Math.ceil(lead / STEP_MS));
  }

  edge(mask: number, at: number): Edge | undefined {
    const current = this.snapshot;
    if (!current || current.drivers[this.seat].dnf || current.drivers[this.seat].laps.length === 3) return;
    if (!current.step && this.clock.now(at) < this.startsAt) this.pending.length = 0;
    const last = this.pending.at(-1);
    const step = Math.max(1, current.step + 1, this.target(at), last ? last.step + 1 : 0);
    if (this.pending.length >= 64 || step > Math.max(current.step, this.estimate(at)) + MAX_LEAD) return;
    const edge = { seq: ++this.seq, step, mask };
    this.pending.push(edge);
    return edge;
  }

  accept(snapshot: Snapshot, states: Uint8Array[]) {
    if (snapshot.raceId !== this.raceId || snapshot.step < (this.snapshot?.step ?? 0)) return;
    this.snapshot = snapshot;
    const local = snapshot.drivers[this.seat];
    this.seq = Math.max(this.seq, local.ack);
    this.applied = local.ack;
    this.mask = local.mask;
    while (this.pending.length && this.pending[0].seq <= local.ack) this.pending.shift();
    this.cars.forEach((car, seat) => car.restore(states[seat]));
    this.confirmed = this.cars[this.seat].frame();
    this.predicted = snapshot.step;
    this.remote.push({ step: snapshot.step, frame: this.cars[1 - this.seat].frame() });
    if (this.remote.length > 6) this.remote.shift();
  }

  sample(at: number) {
    const snapshot = this.snapshot;
    if (!snapshot || !this.confirmed) return;
    const local = this.cars[this.seat];
    const elapsed = this.clock.now(at) - this.startsAt;
    const end = elapsed <= 0 ? 0 : Math.min(this.target(at), snapshot.step + MAX_LEAD);
    let index = this.pending.findIndex(edge => edge.seq > this.applied);
    if (!snapshot.drivers[this.seat].dnf && !this.confirmed.race.finished) {
      while (this.predicted < end) {
        const edge = this.pending[index];
        if (edge && edge.step <= this.predicted + 1) {
          this.mask = edge.mask;
          this.applied = edge.seq;
          index++;
        }
        local.step(this.mask);
        this.predicted++;
        if (local.frame().race.finished) break;
      }
    }
    const delayed = this.estimate(at) - Math.ceil((75 + this.clock.rtt * 0.5) / STEP_MS);
    const upper = this.remote.findIndex(sample => sample.step >= delayed);
    const opponent = upper < 0 ? this.remote.at(-1)!.frame : upper === 0 ? this.remote[0].frame
      : interpolate(this.remote[upper - 1], this.remote[upper], delayed);
    const frames = [local.frame(), opponent];
    if (this.seat === 1) frames.reverse();
    return { frames, elapsed, snapshot, confirmed: this.confirmed, seat: this.seat };
  }
}

export type RenderFrame = NonNullable<ReturnType<Timeline["sample"]>>;
