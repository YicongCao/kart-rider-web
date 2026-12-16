import { MAX_LEAD, STEP_MS, type Edge } from "../protocol";
import { checkpointSize, validMask, type AppliedStep, type WorldCheckpoint } from "./contracts";

// One queue per occupied seat, bound to a race by the calling session. Persist
// AppliedStep (effective input), not these network arrival timestamps.
export class SeatInputs {
  private pending: Edge[] = [];
  private lastSeq = 0;
  ack = 0;
  mask = 0;
  lastInputStep = 0;

  enqueue(edge: Edge, current: number, countdown = false) {
    if (!Number.isInteger(edge.seq) || edge.seq <= this.lastSeq || edge.seq > 0xffffffff ||
        !Number.isSafeInteger(edge.step) || edge.step < 1 || edge.step < current - MAX_LEAD ||
        edge.step > current + MAX_LEAD || !validMask(edge.mask)) return false;
    if (countdown) this.pending.length = 0;
    if (this.pending.length >= 64) return false;
    const previous = this.pending.at(-1);
    const step = Math.max(current + 1, edge.step, previous ? previous.step + 1 : 1);
    if (step > current + MAX_LEAD) return false;
    this.pending.push({ seq: edge.seq, step, mask: edge.mask });
    this.lastSeq = edge.seq;
    return true;
  }

  release() {
    this.pending.length = 0;
    this.mask = 0;
    this.ack = this.lastSeq;
  }

  advance(step: number) {
    const edge = this.pending[0];
    if (edge && edge.step <= step) {
      this.pending.shift();
      this.ack = edge.seq;
      this.lastInputStep = step;
      this.mask = edge.mask;
    } else if (step - this.lastInputStep >= 500 / STEP_MS) {
      this.mask = 0;
    }
    return this.mask;
  }
}

// Fixed 16-byte records can be streamed independently of network snapshots.
export function encodeAppliedStep(input: AppliedStep) {
  const bytes = new Uint8Array(16);
  new DataView(bytes.buffer).setUint32(0, input.step, true);
  const meta = [input.dnfBefore ?? 0, input.dnfAfter ?? 0, input.disconnected ?? 0];
  if (input.step < 1 || !Number.isInteger(input.step) || input.step > 300000 ||
      input.masks.length !== 8 || !input.masks.every(validMask) ||
      !meta.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) throw Error("Invalid applied step");
  bytes.set(meta, 4);
  bytes.set(input.masks, 8);
  return bytes;
}

export function decodeAppliedStep(bytes: Uint8Array): AppliedStep {
  if (bytes.length !== 16 || bytes[7]) throw Error("Invalid applied record");
  const step = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const masks = new Uint8Array(bytes.subarray(8));
  if (!step || step > 300000 || !masks.every(validMask)) throw Error("Invalid replay input");
  return { step, masks, dnfBefore: bytes[4], dnfAfter: bytes[5], disconnected: bytes[6] };
}

export function encodeWorldCheckpoint(cp: WorldCheckpoint) {
  const version = cp.cars[0]?.checkpoint[1];
  const size = checkpointSize(version);
  const header = new TextEncoder().encode(JSON.stringify({
    version, buildId: cp.buildId, specId: cp.specId, raceId: cp.raceId,
    step: cp.step, deadline: cp.deadline,
    cars: cp.cars.map(d => ({
      seat: d.seat, mask: d.mask, rank: d.rank, lapSteps: d.lapSteps, finishStep: d.finishStep,
      dnfStep: d.dnfStep, disconnected: d.disconnected, protected: d.protected,
      protectedUntil: d.protectedUntil, crossedStart: d.crossedStart, resetSeq: d.resetSeq,
      contactSeq: d.contactSeq, contacts: d.contacts,
    })),
  }));
  if (header.length > 65535 || cp.cars.length < 2 || cp.cars.length > 8) throw Error("Invalid checkpoint header");
  const bytes = new Uint8Array(2 + header.length + cp.cars.length * size);
  new DataView(bytes.buffer).setUint16(0, header.length, true);
  bytes.set(header, 2);
  cp.cars.forEach(({ checkpoint }, grid) => {
    if (checkpoint.length !== size || checkpoint[1] !== version) throw Error("Invalid checkpoint layout");
    bytes.set(checkpoint, 2 + header.length + grid * size);
  });
  return bytes;
}

export function decodeWorldCheckpoint(bytes: Uint8Array): WorldCheckpoint {
  const offset = 2 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(0, true);
  const { version, buildId, specId, raceId, step, deadline, cars } =
    JSON.parse(new TextDecoder().decode(bytes.subarray(2, offset)));
  const size = checkpointSize(version);
  if (!Array.isArray(cars) || cars.length < 2 || cars.length > 8 ||
      offset + size * cars.length !== bytes.length) throw Error("Invalid checkpoint layout");
  for (const [i, car] of cars.entries()) {
    const begin = offset + i * size;
    if (bytes[begin + 1] !== version) throw Error("Invalid checkpoint version");
    car.checkpoint = new Uint8Array(bytes.subarray(begin, begin + size));
  }
  return { buildId, specId, raceId, step, deadline, cars };
}
