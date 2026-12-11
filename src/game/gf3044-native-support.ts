import {
  ORIGINAL_COMPRESSION_DAMPING,
  ORIGINAL_REBOUND_DAMPING,
  ORIGINAL_REST_COMPRESSION,
  ORIGINAL_SPRING_STRENGTH,
  ORIGINAL_WHEEL_SIGNS,
  type SupportDimensions,
  type SupportForceOutput,
  type WheelSupportSample,
} from "./contact-force";
import { gf3044Export } from "./gf3044-core-io";
import type { Vec3 } from "./original-kinematics";

type Triple = readonly [number, number, number];
const ZERO: Triple = [0, 0, 0];
const SIZE = 324;
const INPUT_WORDS = 59;
const OUTPUT_WORD = 62;

export function bindNativeSupport(exports: WebAssembly.Exports) {
  const memory = exports.memory;
  const size = gf3044Export(exports, "gf3044SupportSize")();
  const version = gf3044Export(exports, "gf3044SupportVersion")();
  const offset = gf3044Export(exports, "gf3044SupportOffset")();
  const step = gf3044Export(exports, "gf3044SupportStep");
  if (!(memory instanceof WebAssembly.Memory) || size !== SIZE || version !== 1 ||
      offset <= 0 || offset % 4 !== 0 || offset > memory.buffer.byteLength - size) {
    throw new Error("Invalid GF3044 support ABI");
  }
  return (floats: readonly number[], hitMask: number, wasGrounded: boolean, raised: boolean) => {
    const input = Float32Array.from(floats);
    if (input.length !== INPUT_WORDS || !input.every(Number.isFinite) || input[6] <= 0 ||
        !Number.isInteger(hitMask) || hitMask < 0 || hitMask > 15) return null;
    const slot = new DataView(memory.buffer, offset, size);
    input.forEach((value, index) => slot.setFloat32(index * 4, value, true));
    [hitMask, Number(wasGrounded), Number(raised)].forEach((value, index) => {
      slot.setUint32((INPUT_WORDS + index) * 4, value, true);
    });
    if (step() !== 0) return null;
    const output = new DataView(memory.buffer, offset + OUTPUT_WORD * 4, 19 * 4);
    const values = Array.from({ length: 17 }, (_, index) => output.getFloat32(index * 4, true));
    const contactMask = output.getUint32(17 * 4, true);
    const landing = output.getUint32(18 * 4, true);
    if (!values.every(Number.isFinite) || contactMask !== hitMask ||
        landing !== Number(hitMask !== 0 && !wasGrounded)) return null;
    return {
      compression: values.slice(0, 4), delta: values.slice(4, 8), meanNormal: values.slice(8, 11),
      force: values.slice(11, 14), torque: values.slice(14, 17), contactMask, landing: Boolean(landing),
    };
  };
}

type SupportStep = ReturnType<typeof bindNativeSupport>;
const native = ({ x, y, z }: Vec3): Triple => [x, -z, y];

export class NativeSupportRuntime {
  private kernel: SupportStep | null = null;
  private load: "idle" | "loading" | "ready" | "failed" = "idle";
  private requested = 0;
  private unavailable = 0;
  private rejected = 0;
  private executed = 0;
  private differentContactMasks = 0;
  private last: {
    native: NonNullable<ReturnType<SupportStep>>;
    ts: SupportForceOutput & { contactMask: number; compression: number[] };
  } | null = null;

  get ready() { return this.kernel !== null; }

  prepare() {
    if (this.load !== "idle") return;
    this.load = "loading";
    void import("./gf3044-native-support-browser").then(({ loadNativeSupport }) => loadNativeSupport()).then(
      (kernel) => { this.kernel = kernel; this.load = "ready"; },
      () => { this.load = "failed"; },
    );
  }

  stats() {
    return {
      mode: "compute-only" as const, load: this.load, requested: this.requested, unavailable: this.unavailable,
      rejected: this.rejected, executed: this.executed, differentContactMasks: this.differentContactMasks, last: this.last,
    };
  }

  observe(input: {
    position: Vec3; up: Vec3; normal: Vec3; points: readonly (Vec3 | null)[] | null;
    dt: number; mass: number; dimensions: SupportDimensions; previous: readonly number[];
    wasGrounded: boolean; samples: readonly WheelSupportSample[]; ts: SupportForceOutput;
  }) {
    this.requested++;
    if (!this.kernel || !input.points) {
      this.unavailable++;
      return;
    }
    try {
      const mask = input.points.reduce((bits, point, index) => bits | (Number(point !== null) << index), 0);
      const observed = this.kernel([
        ...native(input.position), ...native(input.up), input.dt, ORIGINAL_REST_COMPRESSION,
        input.dimensions.halfWidth, input.dimensions.halfLength,
        ORIGINAL_SPRING_STRENGTH, ORIGINAL_COMPRESSION_DAMPING, ORIGINAL_REBOUND_DAMPING, input.mass,
        // Compare the support contribution. The vehicle adds gravity separately.
        ...ZERO, ...ZERO, ...ZERO,
        ...ORIGINAL_WHEEL_SIGNS.flat(), ...input.previous,
        ...input.points.flatMap(point => point ? native(point) : ZERO),
        ...input.points.flatMap(point => point ? native(input.normal) : ZERO),
      ], mask, input.wasGrounded, false);
      if (!observed) {
        this.rejected++;
        return;
      }
      this.executed++;
      const contactMask = input.samples.reduce((bits, sample, index) => bits | (Number(sample.active) << index), 0);
      this.differentContactMasks += Number(contactMask !== observed.contactMask);
      this.last = {
        native: observed,
        ts: { ...input.ts, contactMask, compression: input.samples.map(sample => sample.compression) },
      };
    } catch {
      this.rejected++;
      this.kernel = null;
      this.load = "failed";
    }
  }
}
