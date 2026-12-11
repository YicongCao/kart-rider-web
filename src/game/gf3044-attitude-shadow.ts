import {
  ATTITUDE_BASE,
  ATTITUDE_F32_START,
  ATTITUDE_OFFSETS,
  ATTITUDE_SIZE,
  ATTITUDE_VERSION,
} from "../../experiments/gf3044-shared-state/layout.mjs";
import { gf3044Export } from "./gf3044-core-io";
import type { Quat, Vec3 } from "./original-kinematics";

const TRACE_CAPACITY = 4096;
const COMPARED_FIELDS = ["px", "py", "pz", "qx", "qy", "qz", "qw", "wx", "wy", "wz"] as const;

type ComparedField = typeof COMPARED_FIELDS[number];
interface AttitudePose {
  position: Vec3;
  orientation: Quat;
  angularVelocity: Vec3;
}

export interface Gf3044AttitudeExports {
  version: () => number;
  size: () => number;
  offset: (ptr: number) => number;
  reset: (ptr: number) => number;
  step: (ptr: number) => number;
}

export function bindGf3044AttitudeExports(exports: WebAssembly.Exports): Gf3044AttitudeExports | null {
  try {
    const fn = (name: string) => gf3044Export(exports, `gf3044CoreAttitude${name}`);
    return {
      version: fn("Version"), size: fn("Size"),
      offset: fn("Offset"), reset: fn("ResetAt"), step: fn("StepAt"),
    };
  } catch {
    return null;
  }
}

function orderF32(bits: number): number {
  const magnitude = bits & 0x7fffffff;
  return (bits >>> 31) === 0 ? magnitude : -magnitude;
}

interface AttitudeSample {
  step: number;
  time: number;
  controls: { throttle: number; brake: number; steer: number; drift: boolean; boost: boolean };
  input: Record<string, number>;
  ts: AttitudePose;
  wasm: AttitudePose & { velocity: Vec3; landing: boolean };
  maxUlp: number;
  maxUlpField: ComparedField;
  angleDegrees: number;
  positionError: number;
  signedZeros: number;
}

export class Gf3044AttitudeShadow {
  private readonly rows: AttitudeSample[] = [];
  private readonly bits = new DataView(new ArrayBuffer(4));
  private steps = 0;
  private unavailableSteps = 0;
  private failedSteps = 0;
  private failure: string | null = null;
  private maxUlp = 0;
  private maxUlpByField = Object.fromEntries(COMPARED_FIELDS.map((field) => [field, 0])) as Record<ComparedField, number>;
  private maxAngleDegrees = 0;
  private maxPositionError = 0;
  private signedZeros = 0;
  private firstDivergence: AttitudeSample | null = null;

  private constructor(
    private readonly exports: Gf3044AttitudeExports,
    private readonly memory: DataView,
    private readonly ptr: number,
    private readonly base: number,
  ) {}

  static create(exports: Gf3044AttitudeExports, memory: DataView, ptr: number, slot: number) {
    if (exports.version() !== ATTITUDE_VERSION || exports.size() !== ATTITUDE_SIZE) {
      throw new Error("Unsupported GF3044 attitude ABI");
    }
    const base = exports.offset(ptr);
    if (base !== ATTITUDE_BASE + slot * ATTITUDE_SIZE || base + ATTITUDE_SIZE > memory.byteLength ||
        exports.reset(ptr) !== 0) {
      throw new Error("Invalid GF3044 attitude slot");
    }
    return new Gf3044AttitudeShadow(exports, memory, ptr, base);
  }

  stats() {
    return structuredClone({
      steps: this.steps,
      unavailableSteps: this.unavailableSteps,
      failedSteps: this.failedSteps,
      failure: this.failure,
      maxUlp: this.maxUlp,
      maxUlpByField: this.maxUlpByField,
      maxAngleDegrees: this.maxAngleDegrees,
      maxPositionError: this.maxPositionError,
      signedZeros: this.signedZeros,
      firstDivergence: this.firstDivergence,
      retainedSteps: this.rows.length,
    });
  }

  trace(): AttitudeSample[] {
    const start = this.steps % TRACE_CAPACITY;
    return structuredClone(this.steps <= TRACE_CAPACITY
      ? this.rows : [...this.rows.slice(start), ...this.rows.slice(0, start)]);
  }

  reset(): void {
    try {
      this.exports.reset(this.ptr);
    } catch {
      // The JS vehicle has no dependency on the diagnostic memory.
    }
  }

  step(time: number, controls: AttitudeSample["controls"], input: Record<string, number>, ts: AttitudePose): void {
    if (this.failure) {
      this.unavailableSteps++;
      return;
    }
    try {
      for (const [field, offset] of Object.entries(ATTITUDE_OFFSETS)) {
        if (offset < ATTITUDE_F32_START) {
          this.memory.setUint32(this.base + offset, input[field] ?? 0, true);
        } else {
          this.memory.setFloat32(this.base + offset, input[field], true);
        }
      }
      const status = this.exports.step(this.ptr);
      const f = (field: string) => this.memory.getFloat32(this.base + ATTITUDE_OFFSETS[field], true);
      if (status !== 0 || this.memory.getUint32(this.base, true) !== 1) {
        throw new Error(`GF3044 attitude step rejected (${status})`);
      }
      const wasm = {
        position: { x: f("px"), y: f("py"), z: f("pz") },
        orientation: { x: f("qx"), y: f("qy"), z: f("qz"), w: f("qw") },
        angularVelocity: { x: f("wx"), y: f("wy"), z: f("wz") },
        velocity: { x: f("vx"), y: f("vy"), z: f("vz") },
        landing: this.memory.getUint32(this.base + ATTITUDE_OFFSETS.landing, true) === 1,
      };
      const values = [ts.position.x, ts.position.y, ts.position.z, ts.orientation.x, ts.orientation.y,
        ts.orientation.z, ts.orientation.w, ts.angularVelocity.x, ts.angularVelocity.y, ts.angularVelocity.z];
      const outputs = COMPARED_FIELDS.map(f);
      const qLength = Math.hypot(...outputs.slice(3, 7));
      if (values.some((value) => !Number.isFinite(Math.fround(value))) ||
          outputs.some((value) => !Number.isFinite(value)) || Math.abs(qLength - 1) > 1e-5 ||
          ![wasm.velocity.x, wasm.velocity.y, wasm.velocity.z].every(Number.isFinite)) {
        throw new Error("Invalid GF3044 attitude output");
      }
      let maxUlp = 0, signedZeros = 0;
      const ulps = COMPARED_FIELDS.map((field, index) => {
        const ref = Math.fround(values[index]);
        const out = outputs[index];
        if (ref === 0 && out === 0 && !Object.is(ref, out)) signedZeros++;
        this.bits.setFloat32(0, ref, true);
        const refOrder = orderF32(this.bits.getUint32(0, true));
        const outOrder = orderF32(this.memory.getUint32(this.base + ATTITUDE_OFFSETS[field], true));
        const distance = Math.abs(refOrder - outOrder);
        this.maxUlpByField[field] = Math.max(this.maxUlpByField[field], distance);
        maxUlp = Math.max(maxUlp, distance);
        return distance;
      });
      const { x, y, z, w } = ts.orientation;
      const q = wasm.orientation;
      const sign = x * q.x + y * q.y + z * q.z + w * q.w < 0 ? -1 : 1;
      const norm = Math.hypot(x, y, z, w);
      const angleDegrees = 4 * Math.asin(Math.min(1, 0.5 * Math.hypot(
        x / norm - sign * q.x / qLength, y / norm - sign * q.y / qLength,
        z / norm - sign * q.z / qLength, w / norm - sign * q.w / qLength,
      ))) * 180 / Math.PI;
      const positionError = Math.hypot(ts.position.x - wasm.position.x,
        ts.position.y - wasm.position.y, ts.position.z - wasm.position.z);
      const row = {
        step: this.steps + 1, time, controls, input, ts, wasm, maxUlp,
        maxUlpField: COMPARED_FIELDS[ulps.indexOf(maxUlp)], angleDegrees, positionError, signedZeros,
      };
      this.rows[this.steps % TRACE_CAPACITY] = row;
      this.steps++;
      this.maxUlp = Math.max(this.maxUlp, maxUlp);
      this.maxAngleDegrees = Math.max(this.maxAngleDegrees, angleDegrees);
      this.maxPositionError = Math.max(this.maxPositionError, positionError);
      this.signedZeros += signedZeros;
      if (maxUlp > 0) this.firstDivergence ??= row;
    } catch (error) {
      this.failedSteps++;
      this.failure = String(error);
      this.reset();
    }
  }
}
