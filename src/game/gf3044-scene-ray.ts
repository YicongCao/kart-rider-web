import { gf3044Export } from "./gf3044-core-io";

export type RayVector = readonly [number, number, number];
export interface SceneRayCandidate {
  group: number;
  a: RayVector;
  b: RayVector;
  c: RayVector;
  normal: RayVector;
  material: number;
  surface: RayVector;
  motion: RayVector;
}

const CAPACITY = 256;
const HEADER_SIZE = 92;
const CANDIDATE_SIZE = 80;
const SLOT_SIZE = HEADER_SIZE + CANDIDATE_SIZE * CAPACITY;

export function bindGf3044SceneRay(exports: WebAssembly.Exports) {
  const memory = exports.memory;
  const version = gf3044Export(exports, "gf3044SceneRayVersion")();
  const size = gf3044Export(exports, "gf3044SceneRaySize")();
  const offset = gf3044Export(exports, "gf3044SceneRayOffset")();
  const step = gf3044Export(exports, "gf3044SceneRayStep");
  if (!(memory instanceof WebAssembly.Memory) || version !== 1 || size !== SLOT_SIZE ||
      !Number.isInteger(offset) || offset <= 0 || offset % 4 !== 0 || offset > memory.buffer.byteLength - size) {
    throw new Error("Invalid GF3044 scene ray ABI");
  }
  return (origin: RayVector, direction: RayVector, flags: 0 | 1, candidates: readonly SceneRayCandidate[]) => {
    if ((flags !== 0 && flags !== 1) || candidates.length > CAPACITY) return null;
    const input = new DataView(memory.buffer, offset, size);
    const writeVector = (position: number, vector: RayVector) => {
      if (vector.length !== 3 || !vector.every(value => Number.isFinite(Math.fround(value)))) return false;
      for (let axis = 0; axis < 3; axis++) input.setFloat32(position + axis * 4, vector[axis], true);
      return true;
    };
    if (!writeVector(0, origin) || !writeVector(12, direction)) return null;
    input.setUint32(24, flags, true);
    input.setUint32(28, candidates.length, true);
    let previousGroup = 0;
    for (const [index, candidate] of candidates.entries()) {
      const start = HEADER_SIZE + index * CANDIDATE_SIZE;
      if (!Number.isInteger(candidate.group) || candidate.group < previousGroup || candidate.group > 9 ||
          !Number.isInteger(candidate.material) || candidate.material < 0 || candidate.material > 0xffffffff ||
          !writeVector(start + 4, candidate.a) || !writeVector(start + 16, candidate.b) ||
          !writeVector(start + 28, candidate.c) || !writeVector(start + 40, candidate.normal) ||
          !writeVector(start + 56, candidate.surface) || !writeVector(start + 68, candidate.motion)) return null;
      input.setUint32(start, candidate.group, true);
      input.setUint32(start + 52, candidate.material, true);
      previousGroup = candidate.group;
    }
    if (step() !== 0) return null;
    const output = new DataView(memory.buffer, offset + 32, 60);
    const kind = output.getUint32(0, true);
    const readVector = (start: number): RayVector => [
      output.getFloat32(start, true), output.getFloat32(start + 4, true), output.getFloat32(start + 8, true),
    ];
    const point = readVector(4), normal = readVector(16), surface = readVector(36), motion = readVector(48);
    const t = output.getFloat32(28, true), material = output.getUint32(32, true);
    if (kind > 2 || (!candidates.length && kind !== 0) || !Number.isFinite(t) || t < 0 || t > 1 ||
        ![point, normal, surface, motion].every(vector => vector.every(Number.isFinite))) return null;
    return { kind, point, normal, t, material, surface, motion };
  };
}

type SceneRayStep = ReturnType<typeof bindGf3044SceneRay>;

export class Gf3044SceneRayRuntime {
  private kernel: SceneRayStep | null = null;
  private load: "idle" | "loading" | "ready" | "failed" = "idle";
  private requested = 0;
  private unavailable = 0;
  private rejected = 0;
  private executed = 0;
  private last: {
    native: NonNullable<ReturnType<SceneRayStep>>;
    tsHeight: number | null;
    candidates: number;
  } | null = null;

  prepare() {
    if (this.load !== "idle") return;
    this.load = "loading";
    void import("./gf3044-scene-ray-browser").then(({ loadGf3044SceneRay }) => loadGf3044SceneRay()).then(
      kernel => { this.kernel = kernel; this.load = "ready"; },
      () => { this.load = "failed"; },
    );
  }

  observe(origin: RayVector, direction: RayVector, collect: () => readonly SceneRayCandidate[], tsHeight: number | null) {
    this.requested++;
    if (!this.kernel) {
      this.unavailable++;
      return;
    }
    try {
      const candidates = collect();
      const native = this.kernel(origin, direction, 0, candidates);
      if (!native) {
        this.rejected++;
        return;
      }
      this.executed++;
      this.last = { native, tsHeight, candidates: candidates.length };
    } catch {
      this.rejected++;
      this.load = "failed";
      this.kernel = null;
    }
  }

  stats() {
    return {
      mode: "compute-only" as const, load: this.load, requested: this.requested, unavailable: this.unavailable,
      rejected: this.rejected, executed: this.executed, last: this.last,
    };
  }
}
