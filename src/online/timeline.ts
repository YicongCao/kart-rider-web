import type { Gf3044RaceFrame } from "../game/gf3044-race-core";
import type { KartInput } from "../types";
import {
  MAX_LEAD, SNAPSHOT_STEPS, STEP_MS,
  type Edge, type FollowFrame, type Predictor, type RemoteBody, type SeatSnapshot,
} from "./protocol";

const MAX_INPUT_LEAD_MS = 100;
const RACE_CORE_BOOST_FOV_DEGREES = 6;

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

function chaseCamera(camera: FollowFrame["camera"], state: Pick<RemoteBody, "boostKind" | "boostRemaining">) {
  if (state.boostKind !== 2 || state.boostRemaining <= 0) return camera;
  return { ...camera, fov: camera.fov - RACE_CORE_BOOST_FOV_DEGREES };
}

function presentationSample(snapshot: SeatSnapshot) {
  const { follow, remotes } = snapshot;
  if (!follow) return snapshot;
  const target = remotes.find(body => body.seat === follow.seat)!;
  return { ...snapshot, follow: { ...follow, camera: chaseCamera(follow.camera, target) } };
}

function interpolate(from: RemoteBody, to: RemoteBody, amount: number) {
  if (from.seat !== to.seat || from.resetSeq !== to.resetSeq || to.finished || to.dnf ||
      Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z) > 12) return to;
  const body = { ...to };
  for (const key of ["x", "y", "z", "pitch", "roll", "steer", "vx", "vz", "verticalSpeed"] as const) {
    body[key] = from[key] + (to[key] - from[key]) * amount;
  }
  const delta = to.yaw - from.yaw;
  body.yaw = from.yaw + Math.atan2(Math.sin(delta), Math.cos(delta)) * amount;
  return body;
}

function smooth(first: SeatSnapshot, second: SeatSnapshot, step: number) {
  const amount = (step - first.step) / (second.step - first.step);
  const remotes = second.remotes.map((body, i) => interpolate(first.remotes[i], body, amount));
  const from = first.follow;
  const to = second.follow;
  if (!from || !to || from.seat !== to.seat) return { remotes, follow: to };
  const index = second.remotes.findIndex(body => body.seat === to.seat);
  if (remotes[index] === second.remotes[index]) return { remotes, follow: to };
  const camera = { ...to.camera };
  for (const key of Object.keys(camera) as (keyof typeof camera)[]) {
    camera[key] = from.camera[key] + (camera[key] - from.camera[key]) * amount;
  }
  return { remotes, follow: { ...to, camera } };
}

export class Timeline {
  private readonly pending: Edge[] = [];
  private readonly samples: SeatSnapshot[] = [];
  private seq = 0;
  private applied = 0;
  private mask = 0;
  snapshot?: SeatSnapshot;
  private confirmed?: Gf3044RaceFrame;

  constructor(
    private readonly predictor: Predictor,
    readonly seat: number,
    readonly raceId: string,
    public startsAt: number,
    private readonly clock: Clock,
  ) {}

  get watching() {
    const local = this.snapshot?.local;
    return !!local && (local.dnfStep !== null || local.finishStep !== null);
  }

  private estimate(at: number) {
    return Math.floor((this.clock.now(at) - this.startsAt) / STEP_MS);
  }

  private target(at: number) {
    const lead = Math.min(MAX_INPUT_LEAD_MS, Math.ceil(this.clock.rtt / 2) + 5);
    return Math.max(0, this.estimate(at) + Math.ceil(lead / STEP_MS));
  }

  edge(mask: number, at: number): Edge | undefined {
    const current = this.snapshot;
    if (!current || this.startsAt === Infinity || this.watching) return;
    if (!current.step && this.clock.now(at) < this.startsAt) this.pending.length = 0;
    const last = this.pending.at(-1);
    const step = Math.max(1, current.step + 1, this.target(at), last ? last.step + 1 : 0);
    if (this.pending.length >= 64 || step > Math.max(current.step, this.estimate(at)) + MAX_LEAD) return;
    const edge = { seq: ++this.seq, step, mask };
    this.pending.push(edge);
    return edge;
  }

  accept(snapshot: SeatSnapshot) {
    if (snapshot.raceId !== this.raceId || snapshot.local.seat !== this.seat || !this.predictor.restore(snapshot)) return;
    if (snapshot.follow?.seat !== this.snapshot?.follow?.seat) this.samples.length = 0;
    this.snapshot = snapshot;
    this.seq = Math.max(this.seq, snapshot.ack);
    this.applied = snapshot.ack;
    this.mask = snapshot.local.mask;
    while (this.pending.length && this.pending[0].seq <= snapshot.ack) this.pending.shift();
    this.confirmed = this.predictor.frame();
    this.samples.push(presentationSample(snapshot));
    if (this.samples.length > 6) this.samples.shift();
  }

  sample(at: number) {
    const snapshot = this.snapshot;
    const confirmed = this.confirmed;
    if (!snapshot || !confirmed) return;
    const elapsed = this.clock.now(at) - this.startsAt;
    // The last confirmed frame is already roughly half an RTT old. Allow for
    // that transit time, the input lead and two snapshot intervals (one for jitter).
    const transit = Math.ceil(this.clock.rtt / (2 * STEP_MS));
    const limit = Math.min(this.predictor.maxPredictionSteps ?? MAX_LEAD,
      Math.max(MAX_LEAD, transit + Math.ceil(MAX_INPUT_LEAD_MS / STEP_MS) + 2 * SNAPSHOT_STEPS));
    const end = elapsed <= 0 ? 0 : Math.min(this.target(at), snapshot.step + limit, snapshot.deadline);
    const local = this.predictor;
    let index = this.pending.findIndex(edge => edge.seq > this.applied);
    while (!this.watching && local.stepNumber < end && !local.frame().race.finished) {
      const step = local.stepNumber;
      const edge = this.pending[index];
      if (edge && edge.step <= step + 1) {
        this.mask = edge.mask;
        this.applied = edge.seq;
        index++;
      }
      local.step(this.mask);
      if (local.stepNumber === step) break;
    }
    const delayed = this.estimate(at) - Math.ceil((75 + this.clock.rtt * .5) / STEP_MS);
    const upper = this.samples.findIndex(sample => sample.step >= delayed);
    const latest = this.samples.at(-1)!;
    const sample = upper < 0 ? latest : upper === 0 ? this.samples[0]
      : smooth(this.samples[upper - 1], this.samples[upper], delayed);
    // Transitions must take effect immediately, even when rendering delayed poses.
    const remotes = snapshot.remotes.map((body, i) => {
      const old = sample.remotes[i];
      return body.resetSeq !== old.resetSeq || body.finished || body.dnf ||
        body.disconnected !== old.disconnected || body.protected !== old.protected ? body : old;
    });
    const target = remotes.findIndex(body => body.seat === snapshot.follow?.seat);
    const canSmooth = target >= 0 && sample.follow?.seat === snapshot.follow?.seat &&
      remotes[target] === sample.remotes[target];
    const follow = canSmooth ? sample.follow : latest.follow;
    const predicted = local.frame();
    const camera = follow?.camera ?? chaseCamera(predicted.camera, predicted.state);
    return { local: predicted, camera, remotes, follow, elapsed, snapshot, confirmed, seat: this.seat, watching: this.watching };
  }
}

export type RenderFrame = NonNullable<ReturnType<Timeline["sample"]>>;
