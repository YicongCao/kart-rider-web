const capacity = 250;
const frameBytes = 16 + capacity * 8;
const secondsWord = new DataView(new ArrayBuffer(4));
secondsWord.setFloat32(0, 2 * Math.fround(0.001), true);
const twoMsWord = secondsWord.getUint32(0, true);

interface Observation {
  previousMs: number;
  nowMs: number;
  startMs: number;
  clock: boolean;
  segments: number;
  seconds: number;
  before: number;
  after: number;
}

function unsupportedReason(frame: Observation) {
  if (frame.clock) return "frame-clock";
  const { previousMs, nowMs } = frame;
  if (!Number.isInteger(previousMs) || !Number.isInteger(nowMs)) return "fractional-time";
  if (previousMs <= 0 || nowMs <= previousMs || nowMs > 0xffffffff) return "timestamp-range";
  const elapsed = nowMs - previousMs;
  if (elapsed > 100) return "host-clamp";
  if (frame.segments !== 1) return "input-segments";
  if (frame.startMs !== previousMs || frame.seconds !== elapsed / 1000) return "host-interval";
  if (frame.before !== 0) return "incoming-remainder";
  if (elapsed % 2) return "odd-tail";
  if (frame.after !== 0) return "outgoing-remainder";
  return null;
}

function bind(api: WebAssembly.Exports) {
  const { memory, version, size, capacity: getCapacity, offset, replay } = api;
  if (!(memory instanceof WebAssembly.Memory) || typeof version !== "function" ||
      typeof size !== "function" || typeof getCapacity !== "function" ||
      typeof offset !== "function" || typeof replay !== "function" ||
      version() !== 1 || size() !== frameBytes || getCapacity() !== capacity) {
    throw new Error("Invalid vehicle step ABI");
  }
  const address = offset();
  if (!Number.isInteger(address) || address < 0 || address % 4 || address + frameBytes > memory.buffer.byteLength) {
    throw new Error("Invalid vehicle step buffer");
  }
  const view = new DataView(memory.buffer, address, frameBytes);
  const bytes = new Uint8Array(memory.buffer, address, frameBytes);
  return (previousMs: number, nowMs: number) => {
    bytes.fill(0xff);
    view.setUint32(0, previousMs, true);
    view.setUint32(4, nowMs, true);
    const result = replay();
    if (result !== 1) return { field: "replay", step: null, expected: 1, actual: Number(result) };
    const elapsed = nowMs - previousMs;
    const count = elapsed / 2;
    const header = [previousMs, nowMs, elapsed, count];
    for (let index = 0; index < header.length; index++) {
      const actual = view.getUint32(index * 4, true);
      if (actual !== header[index]) {
        const field = ["previousMs", "nowMs", "elapsedMs", "count"][index];
        return { field, step: null, expected: header[index], actual };
      }
    }
    for (let step = 0; step < count; step++) {
      const milliseconds = view.getUint32(16 + step * 8, true);
      const seconds = view.getUint32(20 + step * 8, true);
      if (milliseconds !== 2) return { field: "dtMs", step, expected: 2, actual: milliseconds };
      if (seconds !== twoMsWord) return { field: "dtSeconds", step, expected: twoMsWord, actual: seconds };
    }
    return null;
  };
}

type Difference = NonNullable<ReturnType<ReturnType<typeof bind>>>;

export class Gf3044VehicleStep {
  private replay: ReturnType<typeof bind> | null = null;
  private status: "loading" | "ready" | "module-error" | "abi-error" = "loading";
  private frames = 0;
  private attempts = 0;
  private accepted = 0;
  private steps = 0;
  private rejected = 0;
  private unsupported = 0;
  private reasons: Record<string, number> = {};
  private last: (Observation & { outcome: string }) | null = null;
  private firstDifference: (Difference & { frame: number }) | null = null;

  constructor() {
    void this.load();
  }

  private async load() {
    try {
      const { default: url } = await import("../../experiments/gf3044-vehicle-step/gf3044-vehicle-step.wasm?url&no-inline");
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Vehicle step fetch failed (${response.status})`);
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
      this.status = "abi-error";
      this.replay = bind(instance.exports);
      this.status = "ready";
    } catch {
      if (this.status === "loading") this.status = "module-error";
    }
  }

  observe(frame: Observation) {
    this.frames++;
    const reason = unsupportedReason(frame);
    if (reason) {
      this.unsupported++;
      this.reasons[reason] = (this.reasons[reason] ?? 0) + 1;
      this.last = { ...frame, outcome: "unsupported" };
      return;
    }
    if (!this.replay) {
      this.last = { ...frame, outcome: this.status };
      return;
    }
    this.attempts++;
    try {
      const difference = this.replay(frame.previousMs, frame.nowMs);
      if (difference) {
        this.firstDifference ??= { ...difference, frame: this.frames };
        this.rejected++;
        this.last = { ...frame, outcome: "invalid-output" };
        return;
      }
      this.accepted++;
      this.steps += (frame.nowMs - frame.previousMs) / 2;
      this.last = { ...frame, outcome: "exact" };
    } catch {
      this.rejected++;
      this.last = { ...frame, outcome: "trap" };
    }
  }

  stats() {
    return {
      status: this.status, frames: this.frames, attempts: this.attempts, accepted: this.accepted,
      steps: this.steps, rejected: this.rejected, unsupported: this.unsupported, reasons: { ...this.reasons },
      last: this.last && { ...this.last }, firstDifference: this.firstDifference && { ...this.firstDifference },
    };
  }
}
